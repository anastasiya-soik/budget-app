import csv
import io
import uuid
from datetime import date

from app.models.category import Category

_SKIP_TYPES = {"transfer_out", "transfer_internal", "transfer"}
_VALID_TYPES = {"income", "expense"}
_IMPORT_COLORS = [
    "#E52B50", "#64A0FF", "#AA40FF", "#E8A020", "#10b981",
    "#2060D0", "#F59E0B", "#8B5CF6", "#EC4899", "#06B6D4",
]

_HEADER_HINTS: dict[str, tuple[str, ...]] = {
    "date_col": ("date", "дата"),
    "amount_col": ("amount", "sum", "сумма"),
    "category_col": ("category", "категория"),
    "type_col": ("type", "тип"),
    "note_col": ("note", "comment", "description", "заметка", "примечание", "описание"),
}


def suggest_mapping(headers: list[str]) -> dict[str, int | None]:
    """Guess column indices from header names so users don't have to hand-map every import.

    Users routinely left category/type unmapped by default, which silently skipped
    category creation and dropped every transaction (income included) out of the
    analytics totals, since totals are computed via an inner join on category.
    """
    suggestion: dict[str, int | None] = dict.fromkeys(_HEADER_HINTS)
    for idx, header in enumerate(headers):
        h = header.strip().lower()
        for key, hints in _HEADER_HINTS.items():
            if suggestion[key] is None and any(hint in h for hint in hints):
                suggestion[key] = idx
    return suggestion


def parse_csv_preview(content: bytes) -> dict:
    text = content.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text))
    rows = list(reader)
    if not rows:
        return {
            "headers": [],
            "rows": [],
            "total_rows": 0,
            "suggested_mapping": suggest_mapping([]),
        }
    headers = rows[0]
    data_rows = rows[1:]
    return {
        "headers": headers,
        "rows": [r for r in data_rows[:5]],
        "total_rows": len(data_rows),
        "suggested_mapping": suggest_mapping(headers),
    }


def collect_new_categories(
    content: bytes,
    category_col: int | None,
    type_col: int | None,
    existing: list[Category],
) -> list[dict]:
    """Return [{name, type}] for (name, type) pairs the import would create.

    Mirrors parse_csv_rows' category-key logic exactly (missing/invalid type defaults to
    "expense", transfer rows are skipped, matching is by (name, type)) so this preview
    reflects precisely what confirming the import will do — including a name reused across
    both income and expense rows previewing as two separate categories rather than one.
    """
    if category_col is None:
        return []
    existing_keys = {(c.name.lower(), c.type) for c in existing}
    text = content.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text))
    all_rows = list(reader)
    data_rows = all_rows[1:] if all_rows else []

    seen: dict[tuple[str, str], dict] = {}  # (lower_name, type) -> {name, type}
    for row in data_rows:
        try:
            if category_col >= len(row):
                continue
            name = row[category_col].strip()
            if not name:
                continue

            row_type: str | None = None
            if type_col is not None and type_col < len(row):
                row_type = row[type_col].strip().lower()
            if row_type in _SKIP_TYPES:
                continue

            type_ = row_type if row_type in _VALID_TYPES else "expense"
            key = (name.lower(), type_)
            if key not in existing_keys and key not in seen:
                seen[key] = {"name": name, "type": type_}
        except (IndexError, ValueError):
            continue

    return list(seen.values())


def parse_csv_rows(
    content: bytes,
    date_col: int,
    amount_col: int,
    category_col: int | None,
    type_col: int | None,
    note_col: int | None,
    categories: list[Category],
    category_overrides: dict[tuple[str, str], str] | None = None,
) -> tuple[list[dict], int, dict[tuple[str, str], dict]]:
    """Returns (valid_rows, skipped_count, new_categories).

    valid_rows have: tx_date, amount_cents, category_name (str|None), category_type (str|None), note
    new_categories: {(lower_name, type): {display_name, type}} for categories not yet in DB
    (caller should create them)

    Categories are looked up by (name, type) rather than name alone: a category's type is
    fixed once created, so the same name used for both income and expense rows (a common
    catch-all like "Прочее") must map to two separate categories. Otherwise a transaction
    would silently inherit whichever type the category happened to be created with first,
    corrupting income/expense totals.

    category_overrides lets the caller (the import review step) redirect a detected
    (lower_name, csv_type) pair to a different type than the CSV states, e.g. because the
    user decided a given category should always be treated as expense.
    """
    category_overrides = category_overrides or {}
    cat_by_key: dict[tuple[str, str], uuid.UUID] = {
        (c.name.lower(), c.type): c.id for c in categories
    }

    text = content.decode("utf-8-sig")
    reader = csv.reader(io.StringIO(text))
    all_rows = list(reader)
    data_rows = all_rows[1:] if all_rows else []

    valid: list[dict] = []
    skipped = 0
    new_categories: dict[tuple[str, str], dict] = {}  # (lower_name, type) -> {display_name, type}

    for row in data_rows:
        try:
            tx_date = date.fromisoformat(row[date_col].strip())
            amount_str = row[amount_col].strip().replace(",", ".").lstrip("+-")
            amount_cents = round(float(amount_str) * 100)
            if amount_cents <= 0:
                skipped += 1
                continue

            # Read type column if provided
            row_type: str | None = None
            if type_col is not None and type_col < len(row):
                row_type = row[type_col].strip().lower()

            # Skip transfer rows entirely
            if row_type in _SKIP_TYPES:
                skipped += 1
                continue

            # Normalise type: only income/expense are valid category types
            cat_type = row_type if row_type in _VALID_TYPES else None

            # Category lookup
            cat_name: str | None = None
            if category_col is not None and category_col < len(row):
                raw_name = row[category_col].strip()
                if raw_name:
                    cat_name = raw_name

            # Track new categories to create, keyed by (lowercase name, type) so that
            # reusing a name across both income and expense rows creates two categories
            # instead of colliding into one with the wrong type.
            effective_type = cat_type or "expense"
            if cat_name and (cat_name.lower(), effective_type) in category_overrides:
                effective_type = category_overrides[(cat_name.lower(), effective_type)]
            if cat_name:
                key = (cat_name.lower(), effective_type)
                if key not in cat_by_key and key not in new_categories:
                    new_categories[key] = {
                        "display_name": cat_name,
                        "type": effective_type,
                    }

            note: str | None = None
            if note_col is not None and note_col < len(row):
                raw = row[note_col].strip()
                if raw:
                    note = raw[:500]

            valid.append({
                "tx_date": tx_date,
                "amount_cents": amount_cents,
                "category_name": cat_name,
                "category_type": effective_type if cat_name else None,
                "note": note,
            })
        except (IndexError, ValueError, OverflowError):
            skipped += 1

    return valid, skipped, new_categories


def resolve_category_ids(
    rows: list[dict],
    cat_by_key: dict[tuple[str, str], uuid.UUID],
) -> list[dict]:
    """Replace category_name with category_id in each row, matching by (name, type)."""
    result = []
    for row in rows:
        cat_name = row.get("category_name")
        cat_type = row.get("category_type")
        category_id: uuid.UUID | None = None
        if cat_name and cat_type:
            category_id = cat_by_key.get((cat_name.lower(), cat_type))
        result.append({
            "tx_date": row["tx_date"],
            "amount_cents": row["amount_cents"],
            "category_id": category_id,
            "note": row["note"],
        })
    return result
