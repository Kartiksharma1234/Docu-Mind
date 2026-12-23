from __future__ import annotations

from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.insights import FactRef


class DocRef(BaseModel):
    document_id: str
    filename: str


class UnitRef(BaseModel):
    text: str
    number: str | None
    page: int
    bbox: list[float] | None
    element_ids: list[str]


class DiffPart(BaseModel):
    op: Literal["equal", "delete", "insert"]
    text: str


class NumberChange(BaseModel):
    from_: str = Field(alias="from")
    to: str

    model_config = {"populate_by_name": True}


class ChangeOut(BaseModel):
    kind: Literal["modified", "added", "removed", "renumbered", "moved"]
    a: UnitRef | None
    b: UnitRef | None
    similarity: float
    diff: list[DiffPart]
    numbers: list[NumberChange]
    occurrences: int


class CompareOut(BaseModel):
    a: DocRef
    b: DocRef
    counts: dict[str, int]
    changes: list[ChangeOut]


class ComparePairs(BaseModel):
    suggested: list[tuple[DocRef, DocRef]]
    documents: list[DocRef]
    default: tuple[DocRef, DocRef] | None = Field(
        default=None,
        description="What to compare first: a version pair, else the two latest uploads (older first).",
    )


class WhatIfRequest(BaseModel):
    growth: Decimal = Field(
        ge=Decimal("-0.5"), le=Decimal("1"), description="Annual revenue growth, e.g. 0.12"
    )
    years: int = Field(default=3, ge=1, le=10)
    margin: Decimal | None = Field(
        default=None, ge=Decimal("-0.5"), le=Decimal("0.8"), description="Net margin override"
    )


class WhatIfPoint(BaseModel):
    period: str
    value: str
    display: str


class WhatIfRow(BaseModel):
    period: str
    revenue: str
    revenue_display: str
    revenue_formula: str
    profit: str | None
    profit_display: str | None
    profit_formula: str | None


class WhatIfBase(BaseModel):
    period: str
    value: str
    display: str
    sources: list[FactRef]


class WhatIfAssumptions(BaseModel):
    growth: str
    margin: str | None
    margin_source: str | None


class WhatIfOut(BaseModel):
    base: WhatIfBase
    assumptions: WhatIfAssumptions
    history: list[WhatIfPoint]
    projection: list[WhatIfRow]


class BriefRef(BaseModel):
    document_id: str
    filename: str
    page: int
    bbox: list[float] | None
    element_id: str | None
    value: str
    raw: str
    context: str
    source: str
    side: str | None = None
    fact_id: str | None = None
    comparator: str | None = None


class BriefItem(BaseModel):
    n: int
    section: str
    text: str
    refs: list[BriefRef]


class BriefChanges(BaseModel):
    a: DocRef
    b: DocRef
    counts: dict[str, int]
    items: list[int]


class BriefCaveat(BaseModel):
    filename: str
    document_id: str
    text: str


class BriefNarrative(BaseModel):
    status: Literal["complete", "insufficient", "not_requested"]
    text: str | None
    message: str | None


class BriefOut(BaseModel):
    workspace: str
    generated_at: str
    corpus: dict[str, int | dict[str, int]]
    items: list[BriefItem]
    sections: dict[str, list[int]]
    verification: dict[str, int]
    changes: list[BriefChanges]
    caveats: list[BriefCaveat]
    narrative: BriefNarrative
