"""Phase 5: Compare (clause diff), What-If (projections) and the Executive Brief."""

from __future__ import annotations

import re
import uuid
from pathlib import Path
from typing import Any

import httpx

from app.core.config import get_settings
from app.db.models import Document, Workspace
from app.db.session import get_session_factory
from app.services import brief, ingestion
from app.services.compare import Unit, compare_units, version_pairs
from tests.conftest import Register, bearer

DEMO = Path(get_settings().demo_data_dir)


async def _ws(client: httpx.AsyncClient, token: str) -> str:
    return str((await client.get("/api/v1/workspaces", headers=bearer(token))).json()["items"][0]["id"])


async def _ingest(client: httpx.AsyncClient, token: str, ws: str, name: str) -> str:
    res = await client.post(
        f"/api/v1/workspaces/{ws}/documents",
        files={"file": (name, (DEMO / name).read_bytes(), "application/pdf")},
        headers=bearer(token),
    )
    async with get_session_factory()() as db:
        doc_id = await ingestion.claim_next(db)
        assert doc_id is not None
        await ingestion.ingest_document(db, doc_id)
    return str(res.json()["id"])


# ------------------------------------------------------------------ compare


def _u(text: str, number: str | None = None, kind: str = "clause") -> Unit:
    return Unit(text, number, 1, [(0, 0, 1, 1)], [str(uuid.uuid4())], kind)


def test_alignment_is_by_content_not_numbering() -> None:
    a = [
        _u("1.1 Term is two years.", "1.1"),
        _u("1.2 Notice is ninety days.", "1.2"),
        _u("1.3 Fees exclude GST.", "1.3"),
    ]
    b = [
        _u("1.1 Term is two years.", "1.1"),
        _u("1.2 Fees exclude GST.", "1.2"),
        _u("1.3 Disputes go to Bengaluru.", "1.3"),
    ]
    changes, unchanged = compare_units(a, b)
    kinds = sorted(c.kind for c in changes)
    assert unchanged == 1
    assert kinds == ["added", "removed", "renumbered"]


def test_version_pairs_are_detected_from_names() -> None:
    docs = [Document(filename=n) for n in ("msa_v3.pdf", "msa_v4.pdf", "report.pdf", "quote_final.pdf")]
    assert [(a.filename, b.filename) for a, b in version_pairs(docs)] == [("msa_v3.pdf", "msa_v4.pdf")]


async def test_contract_versions_diff_to_the_planted_changes(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    v3 = await _ingest(client, token, ws, "kestrel_msa_v3.pdf")
    v4 = await _ingest(client, token, ws, "kestrel_msa_v4.pdf")

    pairs = (await client.get(f"/api/v1/workspaces/{ws}/compare/pairs", headers=bearer(token))).json()
    assert [[p[0]["document_id"], p[1]["document_id"]] for p in pairs["suggested"]] == [[v3, v4]]

    r = (
        await client.get(f"/api/v1/workspaces/{ws}/compare", params={"a": v3, "b": v4}, headers=bearer(token))
    ).json()
    by_text = {(c["b"] or c["a"])["text"][:20]: c for c in r["changes"]}
    payment = next(c for c in r["changes"] if c["a"] and c["a"]["number"] == "7.1")
    assert payment["kind"] == "modified" and payment["numbers"] == [{"from": "30", "to": "45"}]
    assert {"op": "delete", "text": "thirty (30)"} in payment["diff"] and {
        "op": "insert",
        "text": "forty-five (45)",
    } in payment["diff"]
    liability = next(c for c in r["changes"] if c["a"] and c["a"]["number"] == "8.1")
    assert liability["numbers"] == [{"from": "6", "to": "12"}]
    removed = [c for c in r["changes"] if c["kind"] == "removed"]
    assert len(removed) == 1 and removed[0]["a"]["text"].startswith("7.3 The Provider may suspend")
    renumbered = [c for c in r["changes"] if c["kind"] == "renumbered"]
    assert [(c["a"]["number"], c["b"]["number"]) for c in renumbered] == [("7.4", "7.3")]
    reefer = next(c for k, c in by_text.items() if k.startswith("Reefer"))
    assert reefer["numbers"] == [{"from": "48.50", "to": "51.00"}]
    header = next(c for c in r["changes"] if "VERSION" in (c["a"] or {}).get("text", ""))
    assert header["occurrences"] == 2  # a running header that changed on both pages is one change
    dated = next(c for c in r["changes"] if any("August" in n["from"] for n in c["numbers"]))
    assert dated["numbers"] == [{"from": "12 August 2026", "to": "3 September 2026"}]
    assert r["counts"]["removed"] == 1 and r["counts"]["unchanged"] > 10
    for c in r["changes"]:
        for side in ("a", "b"):
            if c[side]:
                assert c[side]["page"] >= 1 and len(c[side]["bbox"]) == 4

    same = await client.get(
        f"/api/v1/workspaces/{ws}/compare", params={"a": v3, "b": v3}, headers=bearer(token)
    )
    assert same.status_code == 422


# ------------------------------------------------------------------ what-if


async def test_what_if_projects_from_the_audited_base(client: httpx.AsyncClient, register: Register) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    none_yet = await client.post(
        f"/api/v1/workspaces/{ws}/whatif", json={"growth": "0.1"}, headers=bearer(token)
    )
    assert none_yet.status_code == 422 and none_yet.json()["error"]["code"] == "no_revenue_series"

    await _ingest(client, token, ws, "aranya_annual_report_fy2024-25.pdf")
    r = (
        await client.post(
            f"/api/v1/workspaces/{ws}/whatif", json={"growth": "0.12", "years": 3}, headers=bearer(token)
        )
    ).json()
    assert r["base"]["period"] == "FY2024-25" and r["base"]["value"] == "500.00" and r["base"]["sources"]
    assert [p["revenue"] for p in r["projection"]] == ["560.00", "627.20", "702.46"]
    assert r["projection"][0]["revenue_formula"] == "500.00 × (1 + 0.12)^1"
    assert r["assumptions"] == {
        "growth": "12.0%",
        "margin": "10.9%",
        "margin_source": "latest computed net margin",
    }
    assert r["projection"][0]["profit"] == "61.13"  # 560 × 54.58/500

    override = (
        await client.post(
            f"/api/v1/workspaces/{ws}/whatif",
            json={"growth": "0", "years": 1, "margin": "0.2"},
            headers=bearer(token),
        )
    ).json()
    assert (
        override["projection"][0]["profit"] == "100.00"
        and override["assumptions"]["margin_source"] == "assumed"
    )
    bad = await client.post(f"/api/v1/workspaces/{ws}/whatif", json={"growth": "5"}, headers=bearer(token))
    assert bad.status_code == 422


# ------------------------------------------------------------------ brief


async def test_brief_is_built_from_verified_items_with_sources(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    for name in (
        "aranya_annual_report_fy2024-25.pdf",
        "kestrel_msa_v3.pdf",
        "kestrel_msa_v4.pdf",
        "kestrel_invoice_scanned.pdf",
    ):
        await _ingest(client, token, ws, name)
    r = (
        await client.get(
            f"/api/v1/workspaces/{ws}/brief", params={"narrative": "true"}, headers=bearer(token)
        )
    ).json()
    assert r["corpus"]["documents"] == 4
    assert r["verification"] == {
        "contradictions": 2,
        "corroborations": 12,
        "totals_checked": 11,  # totals, P&L identities and stated growth
        "totals_failed": 0,
    }
    texts = [it["text"] for it in r["items"]]
    assert any(
        t.startswith("Revenue from operations FY2024-25: ₹500 crore") and "8.4% CAGR" in t for t in texts
    )
    assert "Clause 7.1: “thirty (30)” → “forty-five (45)”." in texts
    assert any(t.startswith("Clause 7.3 removed") for t in texts)
    assert all(it["refs"] for it in r["items"])
    assert r["caveats"] and r["caveats"][0]["filename"] == "kestrel_invoice_scanned.pdf"
    note = r["narrative"]
    assert note["status"] == "complete" and note["text"].startswith("This brief covers 4 documents")
    assert "need attention" in note["text"] and "change" in note["text"]
    valid = {f"[{it['n']}]" for it in r["items"]}
    assert set(re.findall(r"\[\d+\]", note["text"])) <= valid  # it cites only the brief's own items


async def test_brief_summary_for_documents_without_figures(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    await _ingest(client, token, ws, "corporate_accounting_paper_i.pdf")
    async with get_session_factory()() as db:
        w = await db.get(Workspace, uuid.UUID(ws))
        assert w is not None
        data: dict[str, Any] = await brief.build(db, w)
    note = await brief.narrative(data)
    assert note["status"] == "complete"
    assert note["text"].startswith("This brief covers 1 document (1 pages): 1 question paper.")
    assert "No financial figures" in note["text"]


async def test_phase5_routes_are_isolated(client: httpx.AsyncClient, register: Register) -> None:
    alice = (await register(email="alice@example.com", name="Alice"))["access_token"]
    bob = (await register(email="bob@example.com", name="Bob"))["access_token"]
    ws = await _ws(client, alice)
    v3 = await _ingest(client, alice, ws, "kestrel_msa_v3.pdf")
    v4 = await _ingest(client, alice, ws, "kestrel_msa_v4.pdf")
    for method, url, kw in [
        ("GET", f"/api/v1/workspaces/{ws}/compare/pairs", {}),
        ("GET", f"/api/v1/workspaces/{ws}/compare?a={v3}&b={v4}", {}),
        ("POST", f"/api/v1/workspaces/{ws}/whatif", {"json": {"growth": "0.1"}}),
        ("GET", f"/api/v1/workspaces/{ws}/brief", {}),
    ]:
        assert (await client.request(method, url, headers=bearer(bob), **kw)).status_code == 404, url
    # Bob can't compare Alice's documents through his own workspace either.
    bob_ws = await _ws(client, bob)
    res = await client.get(
        f"/api/v1/workspaces/{bob_ws}/compare", params={"a": v3, "b": v4}, headers=bearer(bob)
    )
    assert res.status_code == 404


async def test_compare_starts_from_a_sensible_pair(client: httpx.AsyncClient, register: Register) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    url = f"/api/v1/workspaces/{ws}/compare/pairs"

    quote = await _ingest(client, token, ws, "nilgiri_packaging_quote.pdf")
    one = (await client.get(url, headers=bearer(token))).json()
    assert one["default"] is None and len(one["documents"]) == 1  # one upload: nothing to compare yet

    report = await _ingest(client, token, ws, "aranya_annual_report_fy2024-25.pdf")
    two = (await client.get(url, headers=bearer(token))).json()
    assert [d["document_id"] for d in two["default"]] == [quote, report]  # older first, unrelated names

    v3 = await _ingest(client, token, ws, "kestrel_msa_v3.pdf")
    v4 = await _ingest(client, token, ws, "kestrel_msa_v4.pdf")
    three = (await client.get(url, headers=bearer(token))).json()
    assert [d["document_id"] for d in three["default"]] == [v3, v4]  # a version pair wins
