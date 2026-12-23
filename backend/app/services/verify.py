"""Verify: find where the documents disagree, and re-add every table's totals. Pure Python, Decimal.

Two checks:
1. **Cross-source consistency.** Facts about the same metric and period (in base units) are compared
   pairwise, respecting each claim's comparator: "crossed ₹550 crore" is satisfied only by a value
   above 550. Disagreements become findings with both sides' locations and a computed gap.
2. **Arithmetic.** In every period table, a row labelled "Total …" must equal the sum of the rows
   above it since the previous total. Mismatches are findings; matches are counted as checks passed.

The language model plays no part here; every number in a finding is computed below.
"""

from __future__ import annotations

import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Document, DocumentElement, Fact
from app.services.facts import SCALES, metric_for, parse_number, parse_period, previous_period

EXACT_TOLERANCE = Decimal("0.005")  # 0.5%: rounding in print ("₹500 crore" vs "₹499.98 crore")
APPROX_TOLERANCE = Decimal("0.05")  # "about ₹500 crore" allows ±5%


def base(f: Fact) -> Decimal:
    return Decimal(f.value) * SCALES.get(f.unit, Decimal(1))


def display(value: Decimal, unit: str, currency: str | None, kind: str) -> str:
    q = value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    text = f"{q:,.2f}".rstrip("0").rstrip(".") if q == q.to_integral_value() else f"{q:,.2f}"
    if kind == "percent":
        return f"{text}%"
    if kind == "count":
        return f"{text} {unit or ''}".strip()
    symbol = "₹" if currency == "INR" else ""
    return f"{symbol}{text}{' ' + unit if unit and unit not in {'%', 'people'} else ''}"


def satisfied(claim: Fact, actual: Fact) -> bool:
    """Does `actual` (an exact figure) satisfy `claim` (which may be a bound or approximation)?"""
    c, a = base(claim), base(actual)
    if claim.comparator == "gt":
        return a > c
    if claim.comparator == "gte":
        return a >= c
    if claim.comparator == "lt":
        return a < c
    if claim.comparator == "lte":
        return a <= c
    tol = APPROX_TOLERANCE if claim.comparator == "approx" else EXACT_TOLERANCE
    denom = max(abs(a), abs(c)) or Decimal(1)
    return abs(a - c) / denom <= tol


@dataclass
class Finding:
    kind: str  # contradiction | arithmetic
    metric_key: str
    metric_label: str
    period: str | None
    severity: Decimal  # relative gap, 0…1+
    summary: str
    facts: list[dict[str, Any]] = field(default_factory=list)
    computed: dict[str, str] = field(default_factory=dict)


@dataclass
class VerifyReport:
    findings: list[Finding]
    agreements: int
    arithmetic_checked: int
    metrics: list[dict[str, Any]]  # heatmap rows
    documents: list[dict[str, Any]]  # heatmap columns


def fact_ref(f: Fact, filename: str) -> dict[str, Any]:
    return {
        "fact_id": str(f.id),
        "document_id": str(f.document_id),
        "filename": filename,
        "page": f.page_no,
        "bbox": [f.x0, f.y0, f.x1, f.y1],
        "element_id": str(f.element_id) if f.element_id else None,
        "value": display(Decimal(f.value), f.unit, f.currency, f.kind),
        "comparator": f.comparator,
        "raw": f.raw,
        "context": f.context,
        "source": f.source,
    }


def _where(facts: list[Fact], names: dict[uuid.UUID, str]) -> str:
    """'aranya.pdf p. 3, 4 and 5' — every location, grouped by document."""
    by_doc: dict[uuid.UUID, list[int]] = defaultdict(list)
    for f in facts:
        if f.page_no not in by_doc[f.document_id]:
            by_doc[f.document_id].append(f.page_no)
    parts = []
    for doc_id, pages in by_doc.items():
        ps = [str(x) for x in sorted(pages)]
        joined = ps[0] if len(ps) == 1 else ", ".join(ps[:-1]) + " and " + ps[-1]
        parts.append(f"{names[doc_id]} p. {joined}")
    return "; ".join(parts)


def _describe(
    claim: list[Fact], reported: list[Fact], names: dict[uuid.UUID, str]
) -> tuple[str, Decimal, dict[str, str]]:
    c, a = claim[0], reported[0]
    gap = abs(base(a) - base(c))
    rel = gap / (max(abs(base(a)), abs(base(c))) or Decimal(1))
    scale = SCALES.get(a.unit, Decimal(1))
    gap_display = display(gap / scale, a.unit, a.currency, a.kind)
    pct = (rel * 100).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
    words = {"gt": "above", "gte": "at least", "lt": "below", "lte": "at most", "approx": "about", "eq": ""}[
        c.comparator
    ]
    claim_text = f"{words} {display(Decimal(c.value), c.unit, c.currency, c.kind)}".strip()
    actual_text = display(Decimal(a.value), a.unit, a.currency, a.kind)
    n = len({f.element_id for f in reported})
    summary = (
        f"{_where(claim, names)} says {c.metric_label.lower()} was {claim_text}; "
        f"{'it is reported' if n == 1 else f'{n} places report it'} as {actual_text} "
        f"({_where(reported, names)}), a gap of {gap_display} ({pct}%)."
    )
    return (
        summary,
        rel,
        {"claimed": claim_text, "reported": actual_text, "gap": gap_display, "gap_percent": f"{pct}%"},
    )


def _clusters(exact: list[Fact]) -> list[list[Fact]]:
    """Group exact figures that agree (within print rounding). Biggest, most table-backed first."""
    clusters: list[list[Fact]] = []
    for f in sorted(exact, key=base):
        for c in clusters:
            if satisfied(c[0], f):
                c.append(f)
                break
        else:
            clusters.append([f])
    return sorted(
        clusters, key=lambda c: (-len({x.element_id for x in c}), -sum(x.source == "table" for x in c))
    )


def _refs(facts: list[Fact], side: str, names: dict[uuid.UUID, str]) -> list[dict[str, Any]]:
    seen: set[Any] = set()
    out = []
    for f in facts:
        if f.element_id in seen:
            continue
        seen.add(f.element_id)
        out.append({**fact_ref(f, names[f.document_id]), "side": side})
    return out


async def run(db: AsyncSession, workspace_id: uuid.UUID) -> VerifyReport:
    docs = (await db.scalars(select(Document).where(Document.workspace_id == workspace_id))).all()
    names = {d.id: d.filename for d in docs}
    facts = (
        await db.scalars(
            select(Fact).where(Fact.workspace_id == workspace_id).order_by(Fact.page_no, Fact.y0)
        )
    ).all()

    groups: dict[tuple[str, str, str], list[Fact]] = defaultdict(list)
    for f in facts:
        if f.period and not f.is_part:
            groups[(f.metric_key, f.period, f.kind)].append(f)

    findings: list[Finding] = []
    agreements = 0
    conflicted: set[uuid.UUID] = set()
    for (key, period, _kind), members in groups.items():
        clusters = _clusters([f for f in members if f.comparator == "eq"])
        agreements += sum(len({x.element_id for x in c}) - 1 for c in clusters)  # corroborating sources
        conflicts: list[tuple[list[Fact], list[Fact]]] = []
        # Bounds and approximations ("crossed ₹550 crore") are tested against every exact figure.
        for claim in (m for m in members if m.comparator != "eq"):
            for c in clusters:
                if satisfied(claim, c[0]):
                    agreements += 1
                else:
                    conflicts.append(([claim], c))
        # Exact figures that disagree: the best-supported value is "reported"; the rest are claims.
        if len(clusters) > 1:
            reported = clusters[0]
            conflicts.extend((other, reported) for other in clusters[1:])
        for claim_side, reported_side in conflicts:
            summary, rel, computed = _describe(claim_side, reported_side, names)
            conflicted.update(f.id for f in [*claim_side, *reported_side])
            findings.append(
                Finding(
                    kind="contradiction",
                    metric_key=key,
                    metric_label=claim_side[0].metric_label,
                    period=period,
                    severity=rel,
                    summary=summary,
                    facts=_refs(claim_side, "claim", names) + _refs(reported_side, "reported", names),
                    computed=computed,
                )
            )

    arith, checked = await _arithmetic(db, workspace_id, names)
    derived, derived_checked = _derived(list(facts), names)
    findings.extend(arith + derived)
    checked += derived_checked
    # Question papers: stated maximum and section marks against the marks on each question.
    from app.services import papers

    paper = await papers.check(db, workspace_id)
    findings.extend(Finding(**{**f, "severity": Decimal(str(f["severity"]))}) for f in paper.findings)
    checked += paper.checked
    agreements += paper.agreed
    findings.sort(key=lambda f: -f.severity)

    # Heatmap: metric × document → conflict / agree / single.
    by_metric_doc: dict[str, dict[uuid.UUID, set[str]]] = defaultdict(lambda: defaultdict(set))
    labels: dict[str, str] = {}
    for (key, _p, _k), members in groups.items():
        labels.setdefault(key, members[0].metric_label)
        multi_source = len({m.element_id for m in members}) > 1
        for m in members:
            state = "conflict" if m.id in conflicted else ("agree" if multi_source else "single")
            by_metric_doc[key][m.document_id].add(state)
    doc_ids = sorted({d for row in by_metric_doc.values() for d in row}, key=lambda d: names[d])
    metrics = []
    for key in sorted(
        by_metric_doc, key=lambda k: (not any("conflict" in s for s in by_metric_doc[k].values()), labels[k])
    ):
        cells = {}
        for d in doc_ids:
            states = by_metric_doc[key].get(d)
            cells[str(d)] = (
                None
                if not states
                else ("conflict" if "conflict" in states else "agree" if "agree" in states else "single")
            )
        metrics.append({"metric_key": key, "metric_label": labels[key], "cells": cells})
    return VerifyReport(
        findings=findings,
        agreements=agreements,
        arithmetic_checked=checked,
        metrics=metrics,
        documents=[{"document_id": str(d), "filename": names[d]} for d in doc_ids],
    )


async def _arithmetic(
    db: AsyncSession, workspace_id: uuid.UUID, names: dict[uuid.UUID, str]
) -> tuple[list[Finding], int]:
    """Recompute 'Total…' rows in period tables."""
    tables = (
        await db.scalars(
            select(DocumentElement)
            .join(Document, Document.id == DocumentElement.document_id)
            .where(Document.workspace_id == workspace_id, DocumentElement.kind == "table")
        )
    ).all()
    # A bare "Total" row is named by its table's section ("Revenue by segment"), as extraction did.
    table_facts = (
        await db.scalars(
            select(Fact).where(Fact.workspace_id == workspace_id, Fact.element_id.in_([t.id for t in tables]))
        )
    ).all()
    named = {(f.element_id, f.period, Decimal(f.value)): (f.metric_key, f.metric_label) for f in table_facts}
    findings: list[Finding] = []
    checked = 0
    for t in tables:
        rows: list[list[str]] = (t.data or {}).get("rows") or []
        cells: list[list[Any]] = (t.data or {}).get("cells") or []
        if len(rows) < 3:
            continue
        period_cols = [c for c, h in enumerate(rows[0]) if c > 0 and parse_period(h)]
        for c in period_cols:
            running: list[tuple[int, Decimal]] = []
            for r in range(1, len(rows)):
                if c >= len(rows[r]):
                    continue
                label = rows[r][0].strip()
                parsed = parse_number(rows[r][c])
                if parsed is None:
                    continue
                value = parsed[0]
                if label.lower().startswith("total"):
                    if len(running) >= 2:
                        checked += 1
                        expected = sum((v for _, v in running), Decimal(0))
                        if abs(expected - value) > Decimal("0.011"):
                            key, mlabel = named.get(
                                (t.id, parse_period(rows[0][c]), value), metric_for(label)
                            )
                            box = (
                                cells[r][c]
                                if r < len(cells) and c < len(cells[r]) and cells[r][c]
                                else [t.x0, t.y0, t.x1, t.y1]
                            )
                            rel = abs(expected - value) / (abs(expected) or Decimal(1))
                            findings.append(
                                Finding(
                                    kind="arithmetic",
                                    metric_key=key,
                                    metric_label=mlabel,
                                    period=parse_period(rows[0][c]),
                                    severity=rel,
                                    summary=(
                                        f"{names[t.document_id]} p. {t.page_no}: “{label}” is printed "
                                        f"as {value} but the "
                                        f"{len(running)} rows above it add up to {expected}."
                                    ),
                                    facts=[
                                        {
                                            "document_id": str(t.document_id),
                                            "filename": names[t.document_id],
                                            "page": t.page_no,
                                            "bbox": list(box),
                                            "element_id": str(t.id),
                                            "value": str(value),
                                            "raw": rows[r][c],
                                            "context": label,
                                            "source": "table",
                                        }
                                    ],
                                    computed={
                                        "printed": str(value),
                                        "recomputed": str(expected),
                                        "rows": str(len(running)),
                                    },
                                )
                            )
                    running = []
                else:
                    # Subtotal-style rows ("Profit before tax") end a block without being a sum.
                    if label.lower().startswith(("profit", "loss")):
                        running = []
                        continue
                    running.append((r, value))
    return findings, checked


# Lines that must follow from other lines in the same statement: (result, left, right, sign).
IDENTITIES = (
    ("profit_before_tax", "total_income", "total_expenses", "PBT = total income − total expenses"),
    ("profit_for_year", "profit_before_tax", "tax_expense", "profit = PBT − tax expense"),
)


def _derived(facts: list[Fact], names: dict[uuid.UUID, str]) -> tuple[list[Finding], int]:
    """Re-derive lines from their parts, within one document and period: the P&L identities, and any
    stated growth rate ("an increase of 6.1%") against the document's own figures for both years."""
    exact: dict[tuple[uuid.UUID, str, str], Fact] = {}
    for f in facts:
        if f.period and f.comparator == "eq" and not f.is_part:
            k = (f.document_id, f.period, f.metric_key)
            if k not in exact or (f.source == "table" and exact[k].source != "table"):
                exact[k] = f  # prefer the statement table over prose
    findings: list[Finding] = []
    checked = 0

    def finding(metric: Fact, printed: Decimal, recomputed: Decimal, formula: str, parts: list[Fact]) -> None:
        gap = abs(printed - recomputed)
        pct = "%" if metric.kind == "percent" else ""
        findings.append(
            Finding(
                kind="arithmetic",
                metric_key=metric.metric_key,
                metric_label=metric.metric_label,
                period=metric.period,
                severity=gap / (abs(recomputed) or Decimal(1)),
                summary=(
                    f"{names[metric.document_id]} p. {metric.page_no}: {metric.metric_label.lower()} "
                    f"is printed as {printed}{pct} but {formula.split(' = ')[1]} gives {recomputed}{pct}."
                ),
                facts=[fact_ref(x, names[x.document_id]) for x in [metric, *parts]],
                computed={
                    "printed": str(printed),
                    "recomputed": str(recomputed),
                    "rows": str(len(parts)),
                    "formula": formula,
                },
            )
        )

    for (doc, period, key), f in exact.items():
        for result, left, right, formula in IDENTITIES:
            if key != result:
                continue
            a, b = exact.get((doc, period, left)), exact.get((doc, period, right))
            if a is None or b is None or not (a.unit == b.unit == f.unit):
                continue
            checked += 1
            expected = Decimal(a.value) - Decimal(b.value)
            if abs(expected - Decimal(f.value)) > Decimal("0.011"):
                finding(f, Decimal(f.value), expected, formula, [a, b])
        if key.endswith("_growth") and f.kind == "percent":
            base_key = key.removesuffix("_growth")
            cur = exact.get((doc, period, base_key))
            prev = exact.get((doc, previous_period(period) or "", base_key))
            if cur is None or prev is None or Decimal(prev.value) == 0:
                continue
            checked += 1
            stated = Decimal(f.value)
            computed = (base(cur) / base(prev) - 1) * 100
            exponent = stated.as_tuple().exponent
            places = -exponent if isinstance(exponent, int) and exponent < 0 else 0
            # A stated rate is right if the true rate rounds to it at the precision it was printed with.
            if abs(computed - stated) > Decimal(5) / Decimal(10) ** (places + 1) + Decimal("1e-9"):
                shown = computed.quantize(Decimal(1) / Decimal(10) ** max(places, 1), rounding=ROUND_HALF_UP)
                finding(
                    f,
                    stated,
                    shown,
                    f"growth = {cur.metric_label.lower()} {cur.period} ÷ {prev.period} − 1",
                    [cur, prev],
                )
    return findings, checked
