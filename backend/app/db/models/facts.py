"""Facts: every figure the documents state, as a typed number with its source location.

Values are stored as decimal strings (exact; never floats) plus a scale, so arithmetic in Verify and
Analyse is done with `decimal.Decimal` in Python and is reproducible.
"""

from __future__ import annotations

import uuid

from sqlalchemy import CheckConstraint, Float, ForeignKey, Integer, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

FACT_KINDS = ("amount", "percent", "count", "ratio", "per_share")
COMPARATORS = ("eq", "gt", "gte", "lt", "lte", "approx")


class Fact(Base):
    __tablename__ = "facts"
    __table_args__ = (
        CheckConstraint(f"kind IN {FACT_KINDS!r}", name="kind_valid"),
        CheckConstraint(f"comparator IN {COMPARATORS!r}", name="comparator_valid"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("documents.id", ondelete="CASCADE"), index=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("workspaces.id", ondelete="CASCADE"), index=True
    )
    element_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    metric_key: Mapped[str] = mapped_column(String(80), index=True)
    metric_label: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(16))
    comparator: Mapped[str] = mapped_column(String(8), default="eq")
    value: Mapped[str] = mapped_column(String(40))  # Decimal as text, in `unit` (e.g. "500.00" crore)
    unit: Mapped[str] = mapped_column(String(24), default="")  # crore | lakh | million | "" | % | people
    currency: Mapped[str | None] = mapped_column(String(8))
    period: Mapped[str | None] = mapped_column(String(16))  # FY2024-25
    is_part: Mapped[bool] = mapped_column(default=False)  # "of which ₹41 crore…": a component, not the total
    source: Mapped[str] = mapped_column(String(8))  # table | text
    page_no: Mapped[int] = mapped_column(Integer)
    x0: Mapped[float] = mapped_column(Float)
    y0: Mapped[float] = mapped_column(Float)
    x1: Mapped[float] = mapped_column(Float)
    y1: Mapped[float] = mapped_column(Float)
    raw: Mapped[str] = mapped_column(String(80))  # the figure exactly as printed
    context: Mapped[str] = mapped_column(Text)  # row label or sentence it came from
