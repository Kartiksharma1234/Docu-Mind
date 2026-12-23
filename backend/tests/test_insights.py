"""Phase 4: deterministic fact extraction, Verify (contradictions + arithmetic) and Analyse."""

from __future__ import annotations

import uuid
from decimal import Decimal
from pathlib import Path

import httpx
import pytest

from app.core.config import get_settings
from app.db.models import Document, DocumentElement, Fact
from app.db.session import get_session_factory
from app.services import analytics, ingestion, verify
from app.services.facts import extract_facts, parse_number, parse_period, previous_period
from app.services.parsing import parse_document
from tests.conftest import Register, bearer

DEMO = Path(get_settings().demo_data_dir)
REPORT = DEMO / "aranya_annual_report_fy2024-25.pdf"
PAPER = DEMO / "corporate_accounting_paper_i.pdf"


# ------------------------------------------------------------------ parsers


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("FY 2024–25", "FY2024-25"),
        ("FY2023-24", "FY2023-24"),
        ("for the year ended 31 March 2025", "FY2024-25"),
        ("FY25", "FY2024-25"),
        ("2022-23", "FY2022-23"),
        ("2022-25", None),  # not a fiscal year
        ("Particulars", None),
    ],
)
def test_parse_period(text: str, expected: str | None) -> None:
    assert parse_period(text) == expected


def test_parse_number_handles_indian_grouping_brackets_and_percent() -> None:
    assert parse_number("1,23,456.70") == (Decimal("123456.70"), "")
    assert parse_number("(12.30)") == (Decimal("-12.30"), "")
    assert parse_number("16.2%") == (Decimal("16.2"), "%")
    assert parse_number("Note") is None
    assert previous_period("FY2024-25") == "FY2023-24"


# ------------------------------------------------------------------ extraction


def _report_facts():  # type: ignore[no-untyped-def]
    parsed = parse_document(REPORT, use_ocr=False)
    return extract_facts(parsed.elements, [e.bbox for e in parsed.elements], REPORT)


def test_prose_claims_keep_comparator_period_and_a_tight_box() -> None:
    facts = _report_facts()
    claim = next(f for f in facts if f.source == "text" and f.metric_key == "revenue" and f.page_no == 2)
    assert (claim.comparator, claim.value, claim.unit, claim.period) == (
        "gt",
        Decimal(550),
        "crore",
        "FY2024-25",
    )
    x0, y0, x1, y1 = claim.bbox
    assert x1 - x0 < 80 and y1 - y0 < 20  # the figure itself, not the paragraph

    prior = next(f for f in facts if f.source == "text" and f.value == Decimal("471.20"))
    assert (prior.metric_key, prior.period) == (
        "revenue",
        "FY2023-24",
    )  # "…against ₹471.20 crore in the previous year"
    pbt_prior = next(f for f in facts if f.value == Decimal("63.98") and f.source == "text")
    assert pbt_prior.period == "FY2023-24"  # "rose to ₹73.18 crore from ₹63.98 crore"
    part = next(f for f in facts if f.value == Decimal("41.00"))
    assert part.metric_key == "capex" and part.is_part  # "of which ₹41.00 crore was spent on Hosur"


def test_tables_give_facts_in_both_orientations() -> None:
    facts = _report_facts()
    pnl = {(f.period, f.value) for f in facts if f.page_no == 5 and f.metric_key == "revenue"}
    assert pnl == {("FY2024-25", Decimal("500.00")), ("FY2023-24", Decimal("471.20"))}
    five_year = sorted((f.period, f.value) for f in facts if f.page_no == 3 and f.metric_key == "revenue")
    assert [v for _, v in five_year] == [
        Decimal(x) for x in ("362.00", "401.00", "446.00", "471.20", "500.00")
    ]
    note_total = next(
        f for f in facts if f.page_no == 6 and f.metric_key == "revenue" and f.period == "FY2024-25"
    )
    assert note_total.unit == "crore"  # inherited: the note's caption doesn't repeat "₹ crore"
    margin = next(f for f in facts if f.metric_key == "operating_margin" and f.period == "FY2024-25")
    assert (margin.kind, margin.unit) == ("percent", "%")


def test_exam_hypotheticals_have_no_period_so_they_are_never_compared() -> None:
    parsed = parse_document(PAPER, use_ocr=False)
    facts = extract_facts(parsed.elements, [e.bbox for e in parsed.elements], PAPER)
    assert facts and all(f.period is None for f in facts)


# ------------------------------------------------------------------ verify semantics


def _fact(value: str, comparator: str = "eq", unit: str = "crore") -> Fact:
    return Fact(value=value, comparator=comparator, unit=unit, kind="amount", currency="INR")


def test_comparators_are_respected() -> None:
    assert not verify.satisfied(_fact("550", "gt"), _fact("500.00"))
    assert verify.satisfied(_fact("450", "gt"), _fact("500.00"))
    assert verify.satisfied(_fact("500"), _fact("500.00"))
    assert verify.satisfied(_fact("500", "approx"), _fact("520"))  # within 5%
    assert not verify.satisfied(_fact("500"), _fact("520"))
    assert verify.satisfied(
        _fact("5", unit="crore"), _fact("500", unit="lakh")
    )  # same rupees, different scale


# ------------------------------------------------------------------ end to end


async def _ws(client: httpx.AsyncClient, token: str) -> str:
    return str((await client.get("/api/v1/workspaces", headers=bearer(token))).json()["items"][0]["id"])


async def _ingest(client: httpx.AsyncClient, token: str, ws: str, path: Path) -> str:
    res = await client.post(
        f"/api/v1/workspaces/{ws}/documents",
        files={"file": (path.name, path.read_bytes(), "application/pdf")},
        headers=bearer(token),
    )
    async with get_session_factory()() as db:
        doc_id = await ingestion.claim_next(db)
        assert doc_id is not None
        await ingestion.ingest_document(db, doc_id)
    return str(res.json()["id"])


async def test_verify_finds_exactly_the_planted_contradictions(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _ingest(client, token, ws, REPORT)
    await _ingest(client, token, ws, PAPER)

    r = (await client.get(f"/api/v1/workspaces/{ws}/verify", headers=bearer(token))).json()
    contradictions = [f for f in r["findings"] if f["kind"] == "contradiction"]
    assert {f["metric_key"] for f in contradictions} == {"revenue", "employees"}
    revenue = next(f for f in contradictions if f["metric_key"] == "revenue")
    assert revenue["computed"]["gap"] == "₹50 crore" and revenue["computed"]["gap_percent"] == "9.1%"
    claim = [x for x in revenue["facts"] if x["side"] == "claim"]
    reported = [x for x in revenue["facts"] if x["side"] == "reported"]
    assert [c["page"] for c in claim] == [2] and claim[0]["comparator"] == "gt"
    assert sorted({x["page"] for x in reported}) == [3, 4, 5, 6]
    assert all(len(x["bbox"]) == 4 for x in revenue["facts"])
    employees = next(f for f in contradictions if f["metric_key"] == "employees")
    assert employees["computed"]["gap"] == "60 people"

    # Every "Total" row in the period tables was re-added, and all add up.
    # 6 totals + PBT and profit identities for two years + the stated 6.1% growth, and Paper I's marks
    # (3 + 4 + 6 + 5 + 5 + 2 = its maximum of 25)
    assert r["arithmetic_checked"] == 12 and not [f for f in r["findings"] if f["kind"] == "arithmetic"]
    assert r["agreements"] > 0
    row = next(m for m in r["metrics"] if m["metric_key"] == "revenue")
    assert "conflict" in row["cells"].values()


async def test_a_wrong_total_is_caught(client: httpx.AsyncClient, register: Register) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    doc_id = await _ingest(client, token, ws, REPORT)
    async with get_session_factory()() as db:
        db.add(
            DocumentElement(
                document_id=uuid.UUID(doc_id),
                page_no=6,
                seq=999,
                kind="table",
                text="",
                x0=50,
                y0=50,
                x1=500,
                y1=200,
                source="text_layer",
                data={
                    "rows": [["Segment", "FY 2024–25"], ["A", "10.00"], ["B", "20.00"], ["Total", "31.00"]],
                    "cells": [],
                },
            )
        )
        await db.commit()
    r = (await client.get(f"/api/v1/workspaces/{ws}/verify", headers=bearer(token))).json()
    arith = [f for f in r["findings"] if f["kind"] == "arithmetic"]
    assert len(arith) == 1 and arith[0]["computed"] == {
        "printed": "31.00",
        "recomputed": "30.00",
        "rows": "2",
    }


async def test_analytics_computes_cagr_and_margins_from_cited_facts(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _ingest(client, token, ws, REPORT)
    r = (await client.get(f"/api/v1/workspaces/{ws}/analytics", headers=bearer(token))).json()
    revenue = next(s for s in r["series"] if s["metric_key"] == "revenue")
    assert [p["period"] for p in revenue["points"]] == [
        "FY2020-21",
        "FY2021-22",
        "FY2022-23",
        "FY2023-24",
        "FY2024-25",
    ]
    assert revenue["cagr"]["value"] == "8.4%" and revenue["cagr"]["years"] == 4
    assert revenue["yoy"][-1] == {
        "period": "FY2024-25",
        "value": "6.1%",
        "formula": "500.00 / 471.20 − 1",
        "from_": None,
        "to": None,
        "years": None,
    }
    assert all(p["sources"] for p in revenue["points"])
    margin = {m["period"]: m["value"] for m in r["net_margin"]}
    # Computed net margin agrees with the ratio the report prints (10.9%, p. 3).
    assert margin["FY2024-25"] == "10.9%"


def test_cagr_and_projection_are_exact_decimal_arithmetic() -> None:
    assert analytics.pct(analytics.cagr(Decimal(362), Decimal(500), 4)) == "8.4%"
    s = analytics.Series(
        "revenue", "Revenue", "amount", "crore", "INR", [analytics.Point("FY2024-25", Decimal("500.00"), [])]
    )
    proj = analytics.project(s, Decimal("0.12"), years=2)
    assert [p["value"] for p in proj] == ["560.00", "627.20"] and proj[0]["period"] == "FY2025-26"
    with pytest.raises(ValueError):
        analytics.cagr(Decimal(0), Decimal(5), 2)


async def test_backfill_extracts_facts_for_older_documents(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    doc_id = uuid.UUID(await _ingest(client, token, ws, REPORT))
    async with get_session_factory()() as db:
        doc = await db.get(Document, doc_id)
        assert doc is not None
        doc.facts_extracted_at = None
        for f in (await db.scalars(Fact.__table__.select().where(Fact.document_id == doc_id))).all():  # type: ignore[attr-defined]
            await db.delete(await db.get(Fact, f))
        await db.commit()
        assert await ingestion.backfill_facts(db) == 1
    facts = (await client.get(f"/api/v1/workspaces/{ws}/facts?metric=revenue", headers=bearer(token))).json()[
        "items"
    ]
    assert any(f["page"] == 2 and f["comparator"] == "gt" for f in facts)


async def test_insights_are_isolated(client: httpx.AsyncClient, register: Register) -> None:
    alice = (await register(email="alice@example.com", name="Alice"))["access_token"]
    bob = (await register(email="bob@example.com", name="Bob"))["access_token"]
    ws = await _ws(client, alice)
    await _ingest(client, alice, ws, REPORT)
    for path in ("verify", "analytics", "facts"):
        assert (await client.get(f"/api/v1/workspaces/{ws}/{path}", headers=bearer(bob))).status_code == 404
