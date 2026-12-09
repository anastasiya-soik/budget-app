import uuid
from datetime import date, datetime

from pydantic import BaseModel, Field


class TransactionCreate(BaseModel):
    amount_cents: int = Field(gt=0)
    category_id: uuid.UUID | None = None
    tx_date: date
    note: str | None = Field(None, max_length=500)


class TransactionUpdate(BaseModel):
    amount_cents: int | None = Field(None, gt=0)
    category_id: uuid.UUID | None = None
    tx_date: date | None = None
    note: str | None = Field(None, max_length=500)


class TransactionOut(BaseModel):
    model_config = {"from_attributes": True}

    id: uuid.UUID
    user_id: uuid.UUID
    category_id: uuid.UUID | None
    amount_cents: int
    note: str | None
    tx_date: date
    created_at: datetime
    updated_at: datetime


class TransactionList(BaseModel):
    items: list[TransactionOut]
    next_cursor: uuid.UUID | None


class ImportPreviewOut(BaseModel):
    headers: list[str]
    rows: list[list[str]]
    total_rows: int
    suggested_mapping: dict[str, int | None] = Field(default_factory=dict)


class ImportMapping(BaseModel):
    date_col: int = Field(ge=0)
    amount_col: int = Field(ge=0)
    category_col: int | None = None
    type_col: int | None = None
    note_col: int | None = None
    # Keys are "<lowercase category name>|<csv type>", values are the type to use
    # instead — lets the import review step redirect a detected category to a
    # different income/expense type than the CSV states.
    category_overrides: dict[str, str] | None = None


class ImportNewCategory(BaseModel):
    name: str
    type: str


class ImportConfirmOut(BaseModel):
    created: int
    skipped: int
    categories_created: int = 0
    categories_failed: int = 0
