"""Phase 7: assessment intelligence (question bank) and the OR-Tools paper builder."""

from __future__ import annotations

import uuid
from decimal import Decimal
from pathlib import Path

import httpx
import pytest

from app.core.config import get_settings
from app.db.models import Workspace
from app.db.session import get_session_factory
from app.services import assessment, ingestion, paper_builder
from app.services.assessment import Question, bloom_level, topic_of
from tests.conftest import Register, bearer

DEMO = Path(get_settings().demo_data_dir)


async def _ws(client: httpx.AsyncClient, token: str) -> str:
    return str((await client.get("/api/v1/workspaces", headers=bearer(token))).json()["items"][0]["id"])


async def _ingest(client: httpx.AsyncClient, token: str, ws: str, name: str) -> None:
    await client.post(
        f"/api/v1/workspaces/{ws}/documents",
        files={"file": (name, (DEMO / name).read_bytes(), "application/pdf")},
        headers=bearer(token),
    )
    async with get_session_factory()() as db:
        doc_id = await ingestion.claim_next(db)
        assert doc_id is not None
        await ingestion.ingest_document(db, doc_id)


# ------------------------------------------------------------------ classification


@pytest.mark.parametrize(
    ("text", "level"),
    [
        ("State two limitations of ratio analysis.", "remember"),
        ("Explain what the debt to equity ratio measures.", "understand"),
        ("Calculate the net profit margin. Show your working.", "apply"),
        ("Compare a payment term of 30 days with one of 45 days.", "analyse"),
        ("Assess whether the statement can be relied on.", "evaluate"),
        ("Design a checklist to verify quoted figures.", "create"),
        (
            "Define revenue and explain how it differs from other income.",
            "understand",
        ),  # the most demanding verb wins
    ],
)
def test_bloom_levels(text: str, level: str) -> None:
    assert bloom_level(text) == level


def test_topics_match_whole_words() -> None:
    assert (
        topic_of("State the meaning of revenue from operations.") != "Ratios & leverage"
    )  # not "ope-ratio-ns"
    assert topic_of("Explain what the debt to equity ratio measures.") == "Ratios & leverage"
    assert topic_of("Evaluate the supplier contract clause.") == "Contracts & terms"


# ------------------------------------------------------------------ bank


async def test_bank_parses_both_papers_with_time_per_mark_and_grounding(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    for name in (
        "corporate_accounting_paper_i.pdf",
        "corporate_accounting_paper_ii.pdf",
        "aranya_annual_report_fy2024-25.pdf",
        "kestrel_msa_v3.pdf",
    ):
        await _ingest(client, token, ws, name)
    r = (await client.get(f"/api/v1/workspaces/{ws}/assessment", headers=bearer(token))).json()
    papers = {p["filename"]: p for p in r["papers"]}
    assert (
        papers["corporate_accounting_paper_i.pdf"]["minutes"] == 90
        and papers["corporate_accounting_paper_i.pdf"]["max_marks"] == 25
    )
    assert (
        papers["corporate_accounting_paper_ii.pdf"]["minutes"] == 180
        and papers["corporate_accounting_paper_ii.pdf"]["max_marks"] == 55
    )
    assert (
        r["summary"]["questions"] == 20 and r["summary"]["marks"] == 80
    )  # every mark accounted for (25 + 55)
    q5 = next(q for q in r["questions"] if q["filename"].endswith("_i.pdf") and q["number"] == 5)
    assert q5["marks"] == 5 and q5["bloom"] == "apply" and q5["topic"] == "Growth"
    assert q5["minutes"] == "18.0"  # 90 min / 25 marks × 5
    assert not q5["text"].endswith("[5]")
    contract_q = next(q for q in r["questions"] if q["text"].startswith("Evaluate the risk to a client"))
    assert contract_q["evidence"]["filename"] == "kestrel_msa_v3.pdf"
    assert all(
        q["evidence"] is None or q["evidence"]["filename"] not in papers for q in r["questions"]
    )  # never "grounded" in another paper


# ------------------------------------------------------------------ builder


# Distinct wording matters: near-duplicate questions are never both chosen.
_TEXTS = [
    "Define working capital.",
    "Why do auditors sample transactions rather than test all of them?",
    "Work out the gross margin from the trading account given.",
    "Judge whether the board's dividend policy is sustainable.",
    "Contrast cash-basis and accrual-basis accounting with an example.",
    "Name the four statements in an annual report.",
    "Draft a covenant that protects a lender against rising leverage.",
]


def _q(
    i: int, marks: int, topic: str, bloom: str, grounded: bool = True, text: str | None = None
) -> Question:
    q = Question(
        f"q{i}",
        "d",
        "p.pdf",
        i,
        text or _TEXTS[i - 1],
        marks,
        1,
        [],
        [],
        bloom,
        topic,
    )
    q.minutes = Decimal(marks) * Decimal(3)
    q.evidence = (
        {"document_id": "d", "filename": "s.pdf", "page": 1, "element_ids": [], "quote": ""}
        if grounded
        else None
    )
    return q


BANK = [
    _q(1, 2, "A", "remember"),
    _q(2, 3, "A", "understand"),
    _q(3, 5, "B", "apply"),
    _q(4, 6, "B", "evaluate"),
    _q(5, 4, "C", "analyse"),
    _q(6, 2, "C", "remember", grounded=False),
    _q(7, 5, "D", "create"),
]


def test_builder_meets_every_constraint() -> None:
    r = paper_builder.build(
        BANK,
        paper_builder.Spec(
            target_marks=15, max_minutes=48, required_topics=["A", "B", "C"], min_higher_order_pct=60
        ),
    )
    t = r["totals"]
    assert r["status"] == "optimal" and t["marks"] == 15 and t["minutes"] <= 48
    assert {"A", "B", "C"} <= set(t["topics"]) and t["higher_order_pct"] >= 60
    # Running order: lower cognitive levels first.
    order = [assessment.BLOOM.index(q["bloom"]) for q in r["questions"]]
    assert order == sorted(order)


def test_builder_is_deterministic_and_respects_include_exclude_grounding() -> None:
    spec = paper_builder.Spec(target_marks=12, include=["q6"], exclude=["q4"])
    a, b = paper_builder.build(BANK, spec), paper_builder.build(BANK, spec)
    assert [q["id"] for q in a["questions"]] == [q["id"] for q in b["questions"]]
    ids = {q["id"] for q in a["questions"]}
    assert "q6" in ids and "q4" not in ids and a["totals"]["marks"] == 12
    grounded = paper_builder.build(BANK, paper_builder.Spec(target_marks=12, grounded_only=True))
    assert "q6" not in {q["id"] for q in grounded["questions"]}


def test_builder_explains_what_to_relax() -> None:
    too_fast = paper_builder.build(BANK, paper_builder.Spec(target_marks=20, max_minutes=30))
    assert too_fast["status"] == "infeasible" and set(too_fast["relax"]) == {"marks", "time"}
    assert "time limit" in too_fast["message"]
    missing = paper_builder.build(BANK, paper_builder.Spec(target_marks=10, required_topics=["Z"]))
    assert missing["relax"] == ["topics"] and "Z" in missing["message"]


def test_near_duplicates_are_never_both_chosen() -> None:
    bank = [
        _q(
            1,
            5,
            "A",
            "apply",
            text="Calculate the net profit margin for a company with revenue of 500 crore.",
        ),
        _q(
            2,
            5,
            "A",
            "apply",
            text="Calculate the net profit margin for a company with revenue of ₹500 crore.",
        ),
        _q(3, 5, "B", "apply", text="Compute the debt to equity ratio from the balance sheet."),
    ]
    r = paper_builder.build(bank, paper_builder.Spec(target_marks=10))
    assert {q["id"] for q in r["questions"]} in ({"q1", "q3"}, {"q2", "q3"})
    impossible = paper_builder.build(bank, paper_builder.Spec(target_marks=15))
    assert impossible["status"] == "infeasible"


async def test_build_endpoint_on_the_demo_bank(client: httpx.AsyncClient, register: Register) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    for name in (
        "corporate_accounting_paper_i.pdf",
        "corporate_accounting_paper_ii.pdf",
        "aranya_annual_report_fy2024-25.pdf",
    ):
        await _ingest(client, token, ws, name)
    bank = (await client.get(f"/api/v1/workspaces/{ws}/assessment", headers=bearer(token))).json()
    topics = sorted(bank["summary"]["topics"])
    body = {
        "title": "Mid-term",
        "target_marks": 25,
        "max_minutes": 90,
        "required_topics": topics,
        "min_higher_order_pct": 50,
    }
    r = (await client.post(f"/api/v1/workspaces/{ws}/paper", json=body, headers=bearer(token))).json()
    assert r["status"] == "optimal" and r["title"] == "Mid-term"
    assert (
        r["totals"]["marks"] == 25
        and r["totals"]["minutes"] <= 90
        and set(r["totals"]["topics"]) == set(topics)
    )
    assert [q["position"] for q in r["questions"]] == list(range(1, len(r["questions"]) + 1))
    bad = await client.post(f"/api/v1/workspaces/{ws}/paper", json={"target_marks": 0}, headers=bearer(token))
    assert bad.status_code == 422


# ------------------------------------------------------------------ generation


async def test_drafted_questions_are_built_from_the_archive_and_cite_it(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    for name in ("aranya_annual_report_fy2024-25.pdf", "kestrel_msa_v4.pdf"):
        await _ingest(client, token, ws, name)
    async with get_session_factory()() as db:
        w = await db.get(Workspace, uuid.UUID(ws))
        assert w is not None
        out = await assessment.generate(db, w.id, topic=None, count=10, marks=4)
        profit = await assessment.generate(db, w.id, topic="Profitability", count=3, marks=4)
    texts = [q["text"] for q in out]
    assert any(
        t.startswith("Calculate the year-on-year growth in revenue from operations from ₹471.20 crore")
        for t in texts
    )
    assert any("net profit margin" in t and "₹500 crore" in t and "₹54.58 crore" in t for t in texts)
    assert all(q["generated"] and q["marks"] == 4 and q["evidence"]["page"] >= 1 for q in out)
    assert all(
        q["evidence"]["filename"] in {"aranya_annual_report_fy2024-25.pdf", "kestrel_msa_v4.pdf"} for q in out
    )
    assert profit and all(q["topic"] == "Profitability" for q in profit)
    # A drafted question can be offered to the builder and picked.
    q = profit[0]
    r = (
        await client.post(
            f"/api/v1/workspaces/{ws}/paper", json={"target_marks": 4, "extra": [q]}, headers=bearer(token)
        )
    ).json()
    assert r["status"] == "optimal" and r["questions"][0]["id"] == q["id"]


async def test_school_papers_with_question_tables_fill_the_bank(
    client: httpx.AsyncClient, register: Register
) -> None:
    from tests.test_word import CONTENT_TYPES, W, _p

    rows = "".join(
        f"<w:tr><w:tc>{_p(a)}</w:tc><w:tc>{_p(b)}</w:tc><w:tc>{_p(c)}</w:tc></w:tr>"
        for a, b, c in [
            ("Q. No", "Questions", "Marks"),
            ("1.", "Define molarity and state its unit.", "1"),
            ("2.", "Explain why ethanol has a higher boiling point than methoxymethane.", "2"),
            ("3.", "Calculate the emf of the cell at 298 K and justify the result.", "2+3"),
        ]
    )
    body = (
        _p("Practice Paper (Set 1)") + _p("Time Allowed: 1 Hour Maximum Marks: 20") + f"<w:tbl>{rows}</w:tbl>"
    )
    import io
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", CONTENT_TYPES)
        z.writestr("word/document.xml", f"<w:document {W}><w:body>{body}</w:body></w:document>")
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    res = await client.post(
        f"/api/v1/workspaces/{ws}/documents",
        files={"file": ("practice_paper.docx", buf.getvalue(), "application/octet-stream")},
        headers=bearer(token),
    )
    assert res.status_code == 201
    async with get_session_factory()() as db:
        doc_id = await ingestion.claim_next(db)
        assert doc_id is not None
        doc = await ingestion.ingest_document(db, doc_id)
        doc.doc_type_guess = "question paper"
        await db.commit()
    r = (await client.get(f"/api/v1/workspaces/{ws}/assessment", headers=bearer(token))).json()
    assert [(q["number"], q["marks"]) for q in r["questions"]] == [(1, 1), (2, 2), (3, 5)]
    assert r["papers"][0]["minutes"] == 60 and r["papers"][0]["max_marks"] == 20


async def test_phase7_endpoints_need_ownership(client: httpx.AsyncClient, register: Register) -> None:
    alice = (await register(email="alice@example.com", name="Alice"))["access_token"]
    bob = (await register(email="bob@example.com", name="Bob"))["access_token"]
    ws = await _ws(client, alice)
    res = await client.post(f"/api/v1/workspaces/{ws}/questions/generate", json={}, headers=bearer(alice))
    assert (
        res.status_code == 200 and res.json()["questions"] == []
    )  # an empty archive has nothing to draft from
    for method, url, kw in [
        ("GET", "assessment", {}),
        ("POST", "paper", {"json": {"target_marks": 10}}),
        ("POST", "questions/generate", {"json": {}}),
    ]:
        assert (
            await client.request(method, f"/api/v1/workspaces/{ws}/{url}", headers=bearer(bob), **kw)
        ).status_code == 404
