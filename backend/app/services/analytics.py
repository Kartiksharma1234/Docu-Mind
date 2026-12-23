"""Analyse: time series and derived metrics from extracted facts, computed in Python (Decimal).

For each metric reported in two or more periods, one value per period is chosen (audited table
figures first; a period whose sources disagree is flagged, not silently averaged). Derived values
(year-on-year growth, CAGR, margins, what-if projections) carry their formula and the facts they used.
"""

from __future__ import annotations

import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal, getcontext
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Document, Fact
from app.services.verify import display, fact_ref

getcontext().prec = 28
PCT = Decimal("0.1")


def pct(x: Decimal) -> str:
    return f"{(x * 100).quantize(PCT, rounding=ROUND_HALF_UP)}%"


def cagr(first: Decimal, last: Decimal, years: int) -> Decimal:
    """Compound annual growth rate: (last / first) ** (1 / years) - 1."""
    if first <= 0 or years <= 0:
        raise ValueError("CAGR needs a positive start value and at least one year")
    return (last / first) ** (Decimal(1) / Decimal(years)) - 1


@dataclass
class Point:
    period: str
    value: Decimal
    facts: list[Fact]
    disputed: bool = False


@dataclass
class Series:
    metric_key: str
    label: str
    kind: str
    unit: str
    currency: str | None
    points: list[Point] = field(default_factory=list)


def _period_start(p: str) -> int:
    return int(p[2:6])


def _choose(facts: list[Fact]) -> tuple[Decimal, list[Fact], bool]:
    """One value for a period: table figures win; ties go to the most-reported value."""
    pool = [f for f in facts if f.source == "table"] or facts
    votes = Counter(Decimal(f.value) for f in pool)
    value, _ = votes.most_common(1)[0]
    agreeing = [f for f in facts if Decimal(f.value) == value]
    disputed = len({Decimal(f.value) for f in facts}) > 1
    return value, agreeing, disputed


async def build_series(
    db: AsyncSession, workspace_id: uuid.UUID
) -> tuple[list[Series], dict[uuid.UUID, str]]:
    names = {
        d.id: d.filename
        for d in (await db.scalars(select(Document).where(Document.workspace_id == workspace_id))).all()
    }
    facts = (
        await db.scalars(
            select(Fact).where(
                Fact.workspace_id == workspace_id,
                Fact.comparator == "eq",
                Fact.is_part.is_(False),
                Fact.period.is_not(None),
            )
        )
    ).all()
    grouped: dict[tuple[str, str, str], dict[str, list[Fact]]] = defaultdict(lambda: defaultdict(list))
    for f in facts:
        grouped[(f.metric_key, f.kind, f.unit)][f.period].append(f)  # type: ignore[index]
    out: list[Series] = []
    for (key, kind, unit), by_period in grouped.items():
        if len(by_period) < 2:
            continue
        sample = next(iter(by_period.values()))[0]
        s = Series(key, sample.metric_label, kind, unit, sample.currency)
        for period in sorted(by_period, key=_period_start):
            value, agreeing, disputed = _choose(by_period[period])
            s.points.append(Point(period, value, agreeing, disputed))
        out.append(s)
    out.sort(key=lambda s: (-len(s.points), s.label))
    return out, names


def derive(s: Series) -> dict[str, Any]:
    """YoY growth for each step and CAGR over the whole span (amounts and counts only)."""
    if s.kind not in {"amount", "count"}:
        return {}
    yoy = []
    for prev, cur in zip(s.points, s.points[1:], strict=False):
        if prev.value and _period_start(cur.period) - _period_start(prev.period) == 1:
            yoy.append(
                {
                    "period": cur.period,
                    "value": pct(cur.value / prev.value - 1),
                    "formula": f"{cur.value} / {prev.value} − 1",
                }
            )
    result: dict[str, Any] = {"yoy": yoy}
    first, last = s.points[0], s.points[-1]
    years = _period_start(last.period) - _period_start(first.period)
    if years >= 2 and first.value > 0:
        result["cagr"] = {
            "value": pct(cagr(first.value, last.value, years)),
            "from": first.period,
            "to": last.period,
            "years": years,
            "formula": f"({last.value} / {first.value})^(1/{years}) − 1",
        }
    return result


def margins(series: list[Series]) -> list[dict[str, Any]]:
    """Profit ÷ revenue for every period where both are reported (net margin)."""
    by_key = {s.metric_key: s for s in series if s.kind == "amount"}
    rev, prof = by_key.get("revenue"), by_key.get("profit_for_year")
    if not rev or not prof or rev.unit != prof.unit:
        return []
    revs = {p.period: p for p in rev.points}
    out = []
    for p in prof.points:
        r = revs.get(p.period)
        if r and r.value:
            out.append(
                {
                    "period": p.period,
                    "value": pct(p.value / r.value),
                    "formula": f"{p.value} / {r.value}",
                    "inputs": [r.facts[0], p.facts[0]],
                }
            )
    return out


def project(s: Series, growth: Decimal, years: int = 1) -> list[dict[str, str]]:
    """What-if: compound the latest value forward at `growth` per year (deterministic)."""
    last = s.points[-1]
    out = []
    value = last.value
    start = _period_start(last.period)
    for i in range(1, years + 1):
        value = value * (1 + growth)
        y = start + i
        out.append(
            {
                "period": f"FY{y}-{(y + 1) % 100:02d}",
                "value": str(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
                "display": display(value, s.unit, s.currency, s.kind),
                "formula": f"{last.value} × (1 + {growth})^{i}",
            }
        )
    return out


def series_json(s: Series, names: dict[uuid.UUID, str]) -> dict[str, Any]:
    return {
        "metric_key": s.metric_key,
        "label": s.label,
        "kind": s.kind,
        "unit": s.unit,
        "currency": s.currency,
        "points": [
            {
                "period": p.period,
                "value": str(p.value),
                "display": display(p.value, s.unit, s.currency, s.kind),
                "disputed": p.disputed,
                "sources": [fact_ref(f, names[f.document_id]) for f in p.facts],
            }
            for p in s.points
        ],
        "derived": derive(s),
    }


def scenario(
    series: list[Series], growth: Decimal, years: int, margin: Decimal | None = None
) -> dict[str, Any] | None:
    """What-if: revenue compounding at `growth` from the latest audited figure; profit at `margin`
    (default: the latest computed net margin). Every projected number carries its formula."""
    by_key = {s.metric_key: s for s in series if s.kind == "amount"}
    rev = by_key.get("revenue")
    if rev is None or not rev.points:
        return None
    base = rev.points[-1]
    computed = margins(series)
    base_margin = None
    if computed and computed[-1]["period"] == base.period:
        prof = by_key["profit_for_year"].points[-1]
        base_margin = prof.value / base.value
    use_margin = margin if margin is not None else base_margin
    start = _period_start(base.period)
    rows = []
    value = base.value
    for i in range(1, years + 1):
        value = value * (1 + growth)
        y = start + i
        row: dict[str, Any] = {
            "period": f"FY{y}-{(y + 1) % 100:02d}",
            "revenue": str(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
            "revenue_display": display(value, rev.unit, rev.currency, rev.kind),
            "revenue_formula": f"{base.value} × (1 + {growth})^{i}",
            "profit": None,
            "profit_display": None,
            "profit_formula": None,
        }
        if use_margin is not None:
            profit = value * use_margin
            row["profit"] = str(profit.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
            row["profit_display"] = display(profit, rev.unit, rev.currency, rev.kind)
            row["profit_formula"] = (
                f"revenue × {use_margin.quantize(Decimal('0.0001'), rounding=ROUND_HALF_UP)}"
            )
        rows.append(row)
    return {
        "base": {
            "period": base.period,
            "value": str(base.value),
            "display": display(base.value, rev.unit, rev.currency, rev.kind),
            "facts": base.facts,
        },
        "assumptions": {
            "growth": pct(growth),
            "margin": pct(use_margin) if use_margin is not None else None,
            "margin_source": "assumed"
            if margin is not None
            else ("latest computed net margin" if base_margin is not None else None),
        },
        "history": [
            {
                "period": p.period,
                "value": str(p.value),
                "display": display(p.value, rev.unit, rev.currency, rev.kind),
            }
            for p in rev.points
        ],
        "projection": rows,
    }
