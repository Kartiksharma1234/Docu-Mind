"""Question papers checked against their own rules, broken down for Analyse, and connected in the Graph."""

from __future__ import annotations

import io
import uuid
import zipfile

import httpx

from app.db.models import Workspace
from app.db.session import get_session_factory
from app.services import graph, ingestion, papers, verify
from tests.conftest import Register, bearer
from tests.test_word import CONTENT_TYPES, W, _p


def school_paper(
    q12_marks: str = "5", max_marks: int = 20, title: str = "Time Bound Practice Paper (2026-27)"
) -> bytes:
    """A school practice paper in Word: title lines, stated section rules, and a question table."""
    rows = [("Q. No", "Questions", "Marks")]
    rows += [(f"{n}.", f"Short question number {n} about solutions.", "1") for n in range(1, 7)]
    rows += [(f"{n}.", f"Explain the trend shown in question {n}.", "2") for n in range(7, 10)]
    rows += [("10.", "Calculate the emf of the cell and justify the sign.", "3")]
    rows += [
        ("11.", "Carry out the conversions and identify A, B and C.", "5"),
        ("12.", "Explain the mechanism.", q12_marks),
    ]
    table = "".join(
        f"<w:tr><w:tc>{_p(a)}</w:tc><w:tc>{_p(b)}</w:tc><w:tc>{_p(c)}</w:tc></w:tr>" for a, b, c in rows
    )
    body = (
        _p("MANAV RACHNA INTERNATIONAL SCHOOL, CHARMWOOD", style="Title")
        + _p(title, style="Heading1")
        + _p("Subject – CHEMISTRY (Code: 56/1/1)", style="Heading1")
        + _p(f"Time Allowed: 1 Hour Maximum Marks: {max_marks}", style="Heading1")
        + _p("General Instructions: There are four sections.")
        + _p("Section A consists of Q.1 to Q.6, 6 questions, each of 1 mark.")
        + _p("Section B contains Q.7 to Q.9, 3 questions, each of 2 marks.")
        + _p("Section C contains Q.10, 1 question of 3 marks.")
        + _p("Section D contains Q.11 and Q.12 (internal choice), each of 5 marks.")
        + f"<w:tbl>{table}</w:tbl>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", CONTENT_TYPES)
        z.writestr("word/document.xml", f"<w:document {W}><w:body>{body}</w:body></w:document>")
    return buf.getvalue()


async def _upload(client: httpx.AsyncClient, token: str, ws: str, name: str, data: bytes) -> None:
    res = await client.post(
        f"/api/v1/workspaces/{ws}/documents",
        files={"file": (name, data, "application/octet-stream")},
        headers=bearer(token),
    )
    assert res.status_code == 201, res.text
    async with get_session_factory()() as db:
        doc_id = await ingestion.claim_next(db)
        assert doc_id is not None
        doc = await ingestion.ingest_document(db, doc_id)
        doc.doc_type_guess = "question paper"
        await db.commit()


async def _ws(client: httpx.AsyncClient, token: str) -> str:
    return str((await client.get("/api/v1/workspaces", headers=bearer(token))).json()["items"][0]["id"])


async def test_a_consistent_paper_passes_every_check(client: httpx.AsyncClient, register: Register) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _upload(client, token, ws, "practice_paper.docx", school_paper())
    async with get_session_factory()() as db:
        result = await papers.check(db, uuid.UUID(ws))
        report = await verify.run(db, uuid.UUID(ws))
    # Four section rules, and the total: 6 + 6 + 3 + 5 (Section D is an internal choice) = 20.
    assert (result.checked, result.agreed, result.findings) == (5, 5, [])
    assert report.arithmetic_checked == 5 and report.agreements == 5 and report.findings == []


async def test_wrong_marks_and_totals_are_caught(client: httpx.AsyncClient, register: Register) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _upload(client, token, ws, "bad_paper.docx", school_paper(q12_marks="4", max_marks=25))
    r = (await client.get(f"/api/v1/workspaces/{ws}/verify", headers=bearer(token))).json()
    summaries = [f["summary"] for f in r["findings"]]
    assert any(
        "Section D says each question carries 5 marks, but Q12 is printed with 4" in s for s in summaries
    )
    assert any("Maximum Marks is printed as 25, but the questions add up to 20" in s for s in summaries)
    assert all(f["kind"] == "arithmetic" and f["facts"] for f in r["findings"])


async def test_analyse_breaks_each_paper_down(client: httpx.AsyncClient, register: Register) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _upload(client, token, ws, "practice_paper.docx", school_paper())
    r = (await client.get(f"/api/v1/workspaces/{ws}/analytics", headers=bearer(token))).json()
    (p,) = r["papers"]
    assert p["title"] == "Time Bound Practice Paper (2026-27) · Subject – CHEMISTRY (Code: 56/1/1)"
    assert (p["questions"], p["marks"], p["attempt_marks"], p["minutes"], p["max_marks"]) == (
        12,
        25,
        20,
        60,
        20,
    )
    assert p["by_section"] == {"Section A": 6, "Section B": 6, "Section C": 3, "Section D": 10}
    assert sum(p["by_bloom"].values()) == 25


async def test_brief_and_graph_include_the_paper_and_its_school(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _upload(client, token, ws, "practice_paper.docx", school_paper())
    await _upload(
        client,
        token,
        ws,
        "practice_paper_2.docx",
        school_paper(title="Practice Paper II (2026-27)"),
    )
    brief = (
        await client.get(
            f"/api/v1/workspaces/{ws}/brief", params={"narrative": "true"}, headers=bearer(token)
        )
    ).json()
    assert len(brief["sections"]["papers"]) == 2
    assert "every question paper's marks add up" in brief["narrative"]["text"]
    async with get_session_factory()() as db:
        w = await db.get(Workspace, uuid.UUID(ws))
        assert w is not None
        g = await graph.build(db, w.id)
    school = next(n for n in g["nodes"] if n["kind"] == "organization")
    assert school["label"] == "Manav Rachna International School"
    assert sum(1 for e in g["edges"] if e["target"] == school["id"]) == 2  # both papers connect to it
