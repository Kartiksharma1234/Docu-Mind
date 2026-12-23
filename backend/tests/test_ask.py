"""Phase 3: retrieval, answers quoted from the documents with citations, honest refusal, isolation."""

from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any

import httpx
import pytest

from app.core.config import get_settings
from app.db.models import Workspace
from app.db.session import get_session_factory
from app.services import answer, chat, ingestion, retrieval
from tests.conftest import Register, bearer

DEMO = Path(get_settings().demo_data_dir)


async def _ws(client: httpx.AsyncClient, token: str) -> str:
    return str((await client.get("/api/v1/workspaces", headers=bearer(token))).json()["items"][0]["id"])


async def _ingest_demo(client: httpx.AsyncClient, token: str, ws: str, names: list[str]) -> None:
    for name in names:
        files = {"file": (name, (DEMO / name).read_bytes(), "application/pdf")}
        res = await client.post(f"/api/v1/workspaces/{ws}/documents", files=files, headers=bearer(token))
        assert res.status_code == 201
        async with get_session_factory()() as db:
            doc_id = await ingestion.claim_next(db)
            assert doc_id is not None
            await ingestion.ingest_document(db, doc_id)


REPORT = "aranya_annual_report_fy2024-25.pdf"
MSA3, MSA4 = "kestrel_msa_v3.pdf", "kestrel_msa_v4.pdf"


async def _events(res: httpx.Response) -> list[tuple[str, dict[str, Any]]]:
    out = []
    for block in res.text.strip().split("\n\n"):
        name = block.split("\n")[0].removeprefix("event: ")
        data = json.loads(block.split("\n")[1].removeprefix("data: "))
        out.append((name, data))
    return out


# ------------------------------------------------------------------ retrieval


async def test_keyword_retrieval_finds_located_evidence(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _ingest_demo(client, token, ws, [REPORT, MSA4])
    res = await client.get(
        f"/api/v1/workspaces/{ws}/search", params={"q": "dividend recommended"}, headers=bearer(token)
    )
    top = res.json()["items"][0]
    assert top["filename"] == REPORT and top["page"] == 4
    assert top["spans"] and all(len(s["bbox"]) == 4 for s in top["spans"])
    assert "3.50" in top["text"]

    nothing = await client.get(
        f"/api/v1/workspaces/{ws}/search", params={"q": "football world cup 2022"}, headers=bearer(token)
    )
    assert nothing.json()["items"] == []


async def test_semantic_retrieval_with_real_embeddings(
    client: httpx.AsyncClient, register: Register, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "embeddings_enabled", True)
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _ingest_demo(client, token, ws, [MSA3])
    # Paraphrase with no shared keywords for the answer clause: "stop working" vs "suspend the Services".
    async with get_session_factory()() as db:
        hits = await retrieval.search(
            db, uuid.UUID(ws), "When may the logistics firm stop working for us?", k=3
        )
    assert hits and hits[0].cosine is not None
    assert any("suspend" in h.text for h in hits)


# ------------------------------------------------------------------ answers (quoted from the documents)


async def _ask(ws: str, question: str) -> list[dict[str, Any]]:
    async with get_session_factory()() as db:
        w = await db.get(Workspace, uuid.UUID(ws))
        assert w is not None
        return [ev async for ev in chat.ask(db, w, question)]


async def test_an_answer_quotes_the_sentence_and_cites_its_page_and_box(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _ingest_demo(client, token, ws, [REPORT])
    done = (await _ask(ws, "What dividend did the board recommend?"))[-1]
    assert done["status"] == "complete"
    assert "final dividend of ₹3.50 per equity share" in done["content"] and "[1]" in done["content"]
    cite = done["citations"][0]
    assert cite["filename"] == REPORT and cite["page"] == 4 and len(cite["bbox"]) == 4


async def test_figures_come_from_the_asked_year_with_their_unit(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _ingest_demo(client, token, ws, [REPORT])
    first_line = (await _ask(ws, "What was revenue from operations in FY 2024-25?"))[-1]["content"].split(
        "\n"
    )[0]
    assert "FY 2024–25" in first_line and "500.00" in first_line and "(₹ crore)" in first_line


async def test_unanswerable_questions_are_refused(client: httpx.AsyncClient, register: Register) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _ingest_demo(client, token, ws, [REPORT])
    done = (await _ask(ws, "Who won the football world cup?"))[-1]
    assert (
        done["status"] == "insufficient" and done["citations"] == [] and done["content"] == chat.INSUFFICIENT
    )


async def test_asking_whether_figures_agree_adds_verifys_finding(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _ingest_demo(client, token, ws, [REPORT])
    done = (await _ask(ws, "What did the MD say revenue was, and does the P&L agree?"))[-1]
    assert done["status"] == "complete"
    assert "Verify finds these don't agree" in done["content"] and "₹50 crore" in done["content"]


async def test_numbered_questions_and_paper_overviews(client: httpx.AsyncClient, register: Register) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _ingest_demo(client, token, ws, ["corporate_accounting_paper_i.pdf"])
    q5 = (await _ask(ws, "what is question 5 about?"))[-1]
    assert q5["content"].startswith(
        "Q5 (corporate_accounting_paper_i.pdf): Calculate the compound annual growth"
    )
    assert "(5 marks)" in q5["content"] and q5["citations"][0]["page"] == 1
    overview = (await _ask(ws, "whats this paper about?"))[-1]["content"]
    assert "question paper" in overview and "6 numbered questions, Q1–Q6" in overview


def test_table_rows_read_against_their_real_header() -> None:
    rows = (
        "SECTION A |  | \nQ. No | Questions | Marks\n"
        "1. | Which is the correct order? | 1\n2. | Explain why. | 2+3"
    )
    assert answer.lines_of(rows) == [
        "SECTION A",
        "Q1: Which is the correct order? (1 mark)",
        "Q2: Explain why. (2+3 marks)",
    ]
    scheme = "Q. No | Answers / Value Points | Marks\n1. | (b) +0.89 V | 1"
    assert answer.lines_of(scheme) == ["Q1 answer: (b) +0.89 V (1 mark)"]


# ------------------------------------------------------------------ API


async def test_status_needs_no_key(client: httpx.AsyncClient, register: Register) -> None:
    token = (await register())["access_token"]
    status = (await client.get("/api/v1/ai/status", headers=bearer(token))).json()
    assert set(status) == {"embedding_model", "embeddings_enabled"}


async def test_ask_streams_and_saves_history(client: httpx.AsyncClient, register: Register) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _ingest_demo(client, token, ws, [MSA3, MSA4])
    res = await client.post(
        f"/api/v1/workspaces/{ws}/ask",
        json={"question": "Within how many days must invoices be paid in version 4?"},
        headers=bearer(token),
    )
    assert res.headers["content-type"].startswith("text/event-stream")
    events = await _events(res)
    names = [n for n, _ in events]
    assert names[0] == "meta" and names[1] == "sources" and "token" in names and names[-1] == "done"
    done = events[-1][1]
    assert done["status"] == "complete" and "forty-five (45) days" in done["content"]
    assert done["citations"][0]["filename"] == MSA4

    conv_id = events[0][1]["conversation_id"]
    history = (
        await client.get(f"/api/v1/workspaces/{ws}/conversations/{conv_id}", headers=bearer(token))
    ).json()
    assert [m["role"] for m in history["items"]] == ["user", "assistant"]
    assert history["items"][1]["citations"][0]["filename"] == MSA4


async def test_conversations_and_search_are_isolated(client: httpx.AsyncClient, register: Register) -> None:
    alice = (await register(email="alice@example.com", name="Alice"))["access_token"]
    bob = (await register(email="bob@example.com", name="Bob"))["access_token"]
    alice_ws = await _ws(client, alice)
    await _ingest_demo(client, alice, alice_ws, [REPORT])
    events = await _ask(alice_ws, "What dividend did the board recommend?")
    conv = events[0]["conversation_id"]
    for method, url in [
        ("GET", f"/api/v1/workspaces/{alice_ws}/search?q=dividend"),
        ("GET", f"/api/v1/workspaces/{alice_ws}/conversations"),
        ("GET", f"/api/v1/workspaces/{alice_ws}/conversations/{conv}"),
        ("DELETE", f"/api/v1/workspaces/{alice_ws}/conversations/{conv}"),
        ("POST", f"/api/v1/workspaces/{alice_ws}/ask"),
    ]:
        kwargs: dict[str, Any] = {"json": {"question": "x"}} if method == "POST" else {}
        res = await client.request(method, url, headers=bearer(bob), **kwargs)
        assert res.status_code == 404, (method, url)
    # Bob's own workspace can't reach Alice's conversation either.
    bob_ws = await _ws(client, bob)
    res = await client.get(f"/api/v1/workspaces/{bob_ws}/conversations/{conv}", headers=bearer(bob))
    assert res.status_code == 404
