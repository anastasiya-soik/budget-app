"""Tests for T-08: CSV import"""
import json
import uuid
from datetime import datetime, timezone
from io import BytesIO
from unittest.mock import AsyncMock, MagicMock

import pytest
from httpx import ASGITransport, AsyncClient

_USER_ID = uuid.uuid4()
_CAT_ID = uuid.uuid4()


def _make_user():
    u = MagicMock()
    u.id = _USER_ID
    u.email = "t08@example.com"
    u.telegram_id = None
    u.currency = "USD"
    u.created_at = datetime.now(timezone.utc)
    return u


def _override(app, user, db):
    from app.dependencies import get_current_user, get_db

    async def override_user():
        return user

    async def override_db():
        yield db

    app.dependency_overrides[get_current_user] = override_user
    app.dependency_overrides[get_db] = override_db


CSV_CONTENT = (
    b"Date,Amount,Category,Note\n"
    b"2026-01-01,50.00,Groceries,lunch\n"
    b"2026-01-02,bad,Groceries,\n"
)


@pytest.mark.asyncio
async def test_import_preview_happy():
    from app.main import app

    _override(app, _make_user(), AsyncMock())

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://localhost") as c:
        resp = await c.post(
            "/transactions/import/preview",
            files={"file": ("data.csv", BytesIO(CSV_CONTENT), "text/csv")},
        )

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    data = resp.json()
    assert data["headers"] == ["Date", "Amount", "Category", "Note"]
    assert data["total_rows"] == 2


@pytest.mark.asyncio
async def test_import_preview_unauthorized():
    from app.main import app

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://localhost") as c:
        resp = await c.post(
            "/transactions/import/preview",
            files={"file": ("data.csv", BytesIO(CSV_CONTENT), "text/csv")},
        )

    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_import_confirm_happy():
    from app.main import app

    cat = MagicMock()
    cat.id = _CAT_ID
    cat.name = "Groceries"
    cat.user_id = _USER_ID

    db = AsyncMock()
    scalars_mock = MagicMock()
    scalars_mock.all.return_value = [cat]
    execute_result = MagicMock()
    execute_result.scalars.return_value = scalars_mock
    db.execute = AsyncMock(return_value=execute_result)
    db.commit = AsyncMock()
    db.add_all = MagicMock()

    _override(app, _make_user(), db)

    mapping = json.dumps({"date_col": 0, "amount_col": 1, "category_col": 2, "note_col": 3})

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://localhost") as c:
        resp = await c.post(
            "/transactions/import/confirm",
            files={"file": ("data.csv", BytesIO(CSV_CONTENT), "text/csv")},
            data={"mapping": mapping},
        )

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    data = resp.json()
    assert "created" in data
    assert "skipped" in data


def test_parse_csv_rows_same_name_different_type_creates_two_categories():
    """A category name reused for both income and expense rows (e.g. a catch-all
    "Прочее" bucket) must not collapse into a single category, or the second type's
    transactions silently inherit the first category's type and corrupt totals."""
    from app.services.import_service import parse_csv_rows

    csv_content = (
        "Date,Amount,Category,Type,Note\n"
        "2026-08-01,10.00,Прочее,expense,Пополнение мобильного\n"
        "2026-09-01,25.00,Прочее,income,Найденный остаток\n"
    ).encode("utf-8")

    rows, skipped, new_categories = parse_csv_rows(
        csv_content,
        date_col=0,
        amount_col=1,
        category_col=2,
        type_col=3,
        note_col=4,
        categories=[],
    )

    assert skipped == 0
    assert len(rows) == 2
    assert {row["category_type"] for row in rows} == {"expense", "income"}

    # Two distinct (name, type) categories must be queued for creation, not one.
    assert set(new_categories.keys()) == {
        ("прочее", "expense"),
        ("прочее", "income"),
    }

    expense_cat_id = uuid.uuid4()
    income_cat_id = uuid.uuid4()
    cat_by_key = {
        ("прочее", "expense"): expense_cat_id,
        ("прочее", "income"): income_cat_id,
    }

    from app.services.import_service import resolve_category_ids

    resolved = resolve_category_ids(rows, cat_by_key)
    resolved_by_amount = {r["amount_cents"]: r["category_id"] for r in resolved}
    assert resolved_by_amount[1000] == expense_cat_id
    assert resolved_by_amount[2500] == income_cat_id


def test_suggest_mapping_detects_headers_by_name():
    from app.services.import_service import suggest_mapping

    headers = ["Date", "Amount", "Category", "Type", "Note", "Account", "Currency"]
    assert suggest_mapping(headers) == {
        "date_col": 0,
        "amount_col": 1,
        "category_col": 2,
        "type_col": 3,
        "note_col": 4,
    }
    # Russian headers, different order
    assert suggest_mapping(["Дата", "Категория", "Тип", "Сумма", "Примечание"]) == {
        "date_col": 0,
        "category_col": 1,
        "type_col": 2,
        "amount_col": 3,
        "note_col": 4,
    }


def test_suggest_mapping_unmatched_columns_stay_none():
    from app.services.import_service import suggest_mapping

    assert suggest_mapping(["Foo", "Bar"]) == {
        "date_col": None,
        "amount_col": None,
        "category_col": None,
        "type_col": None,
        "note_col": None,
    }


def test_collect_new_categories_previews_same_name_different_type_as_two():
    from app.services.import_service import collect_new_categories

    csv_content = (
        "Date,Amount,Category,Type,Note\n"
        "2026-08-01,10.00,Прочее,expense,Пополнение мобильного\n"
        "2026-09-01,25.00,Прочее,income,Найденный остаток\n"
        "2026-09-02,5.00,Прочее,transfer,Перевод между своими счетами\n"
    ).encode("utf-8")

    result = collect_new_categories(csv_content, category_col=2, type_col=3, existing=[])
    assert {(c["name"], c["type"]) for c in result} == {
        ("Прочее", "expense"),
        ("Прочее", "income"),
    }


def test_collect_new_categories_without_type_col_defaults_to_expense():
    from app.services.import_service import collect_new_categories

    csv_content = "Date,Amount,Category,Note\n2026-08-01,10.00,Groceries,lunch\n".encode()

    result = collect_new_categories(csv_content, category_col=2, type_col=None, existing=[])
    assert result == [{"name": "Groceries", "type": "expense"}]


def test_parse_csv_rows_category_override_redirects_type():
    """The import review step can force a detected category to a different type than
    the CSV states, e.g. to merge what would otherwise become two categories into one."""
    from app.services.import_service import parse_csv_rows

    csv_content = (
        "Date,Amount,Category,Type,Note\n"
        "2026-08-01,10.00,Прочее,expense,Пополнение мобильного\n"
        "2026-09-01,25.00,Прочее,income,Найденный остаток\n"
    ).encode("utf-8")

    rows, skipped, new_categories = parse_csv_rows(
        csv_content,
        date_col=0,
        amount_col=1,
        category_col=2,
        type_col=3,
        note_col=4,
        categories=[],
        category_overrides={("прочее", "income"): "expense"},
    )

    assert skipped == 0
    assert {row["category_type"] for row in rows} == {"expense"}
    assert set(new_categories.keys()) == {("прочее", "expense")}


@pytest.mark.asyncio
async def test_import_new_categories_endpoint():
    from app.main import app

    db = AsyncMock()
    scalars_mock = MagicMock()
    scalars_mock.all.return_value = []
    execute_result = MagicMock()
    execute_result.scalars.return_value = scalars_mock
    db.execute = AsyncMock(return_value=execute_result)

    _override(app, _make_user(), db)

    csv_content = (
        b"Date,Amount,Category,Type,Note\n"
        b"2026-08-01,10.00,\xd0\x9f\xd1\x80\xd0\xbe\xd1\x87\xd0\xb5\xd0\xb5,expense,x\n"
        b"2026-09-01,25.00,\xd0\x9f\xd1\x80\xd0\xbe\xd1\x87\xd0\xb5\xd0\xb5,income,y\n"
    )
    mapping = json.dumps(
        {"date_col": 0, "amount_col": 1, "category_col": 2, "type_col": 3, "note_col": 4}
    )

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://localhost") as c:
        resp = await c.post(
            "/transactions/import/new-categories",
            files={"file": ("data.csv", BytesIO(csv_content), "text/csv")},
            data={"mapping": mapping},
        )

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    data = resp.json()
    assert {(c["name"], c["type"]) for c in data} == {("Прочее", "expense"), ("Прочее", "income")}


@pytest.mark.asyncio
async def test_import_confirm_reports_category_counts():
    from app.main import app

    db = AsyncMock()
    scalars_mock = MagicMock()
    scalars_mock.all.return_value = []
    execute_result = MagicMock()
    execute_result.scalars.return_value = scalars_mock
    db.execute = AsyncMock(return_value=execute_result)
    db.commit = AsyncMock()
    db.add_all = MagicMock()
    db.refresh = AsyncMock()

    _override(app, _make_user(), db)

    mapping = json.dumps({"date_col": 0, "amount_col": 1, "category_col": 2, "note_col": 3})

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://localhost") as c:
        resp = await c.post(
            "/transactions/import/confirm",
            files={"file": ("data.csv", BytesIO(CSV_CONTENT), "text/csv")},
            data={"mapping": mapping},
        )

    app.dependency_overrides.clear()
    assert resp.status_code == 200
    data = resp.json()
    assert "categories_created" in data
    assert "categories_failed" in data


@pytest.mark.asyncio
async def test_import_confirm_unauthorized():
    from app.main import app

    mapping = json.dumps({"date_col": 0, "amount_col": 1})

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://localhost") as c:
        resp = await c.post(
            "/transactions/import/confirm",
            files={"file": ("data.csv", BytesIO(CSV_CONTENT), "text/csv")},
            data={"mapping": mapping},
        )

    assert resp.status_code == 401
