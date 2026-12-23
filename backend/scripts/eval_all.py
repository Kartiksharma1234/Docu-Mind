"""Run every evaluation against a throwaway SQLite database and print a Markdown report.

    python -m scripts.eval_all [--keyword-only] [--out evals/results.json]

What it measures (truth files in evals/, all hand-labelled):
  retrieval     hit@1 / hit@3 / MRR and abstention        evals/retrieval.json
  extraction    fact precision / recall / attributes       evals/facts.json
  verify        contradiction precision / recall           evals/verify_cases.json (synthetic PDFs)
  compare       change-detection precision / recall        evals/compare.json
  shield        catch rate and false-positive rate         evals/shield.json + the demo corpus
  faithfulness  numbers in answers found in cited sources  evals/retrieval.json (needs GROQ_API_KEY)

Nothing here touches the developer database: the demo set is ingested from scratch into a temporary
folder, through the same `ingestion.ingest_document` the app runs.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import secrets
import shutil
import sys
import tempfile
import time
from decimal import Decimal
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
EVALS = ROOT / "evals"


def configure_env(workdir: Path, *, embeddings: bool) -> None:
    """Point the app at a throwaway database and file store. Must run before the app reads settings."""
    os.environ.update(
        DATABASE_URL=f"sqlite+aiosqlite:///{(workdir / 'eval.db').as_posix()}",
        JWT_SECRET=secrets.token_urlsafe(48),
        ENVIRONMENT="test",
        STORAGE_DIR=str(workdir / "storage"),
        INGEST_WORKER_ENABLED="false",
        EMBEDDINGS_ENABLED="true" if embeddings else "false",
        AUTH_DISABLED="false",
        LOG_LEVEL="WARNING",
        DEMO_DATA_DIR=str((ROOT.parent / "demo-data").resolve()),
    )
    os.environ.setdefault("MODEL_CACHE_DIR", str(ROOT / "models"))
    from app.core.config import get_settings

    get_settings.cache_clear()


# ------------------------------------------------------------------ helpers


def _pct(n: int, d: int) -> float | None:
    return round(n / d, 3) if d else None


def _prf(tp: int, fp: int, fn: int) -> dict[str, Any]:
    p, r = _pct(tp, tp + fp), _pct(tp, tp + fn)
    f1 = round(2 * p * r / (p + r), 3) if p and r else 0.0
    return {"tp": tp, "fp": fp, "fn": fn, "precision": p, "recall": r, "f1": f1}


async def _new_workspace(db: Any, label: str) -> Any:
    from app.db.models import User
    from app.services import workspaces

    user = User(email=f"eval-{secrets.token_hex(4)}@documind.dev", name="eval", password_hash="!")  # noqa: S106  (no login)
    db.add(user)
    await db.commit()
    return await workspaces.create_workspace(db, user, label)


async def _ingest_bytes(db: Any, ws: Any, name: str, data: bytes) -> Any:
    from app.services import ingestion

    doc = await ingestion.create_document(db, ws, name, data)
    await db.commit()
    return await ingestion.ingest_document(db, doc.id)


async def _drain(db: Any) -> None:
    from app.services import ingestion

    while (doc_id := await ingestion.claim_next(db)) is not None:
        await ingestion.ingest_document(db, doc_id)


# ------------------------------------------------------------------ synthetic PDFs


def _render(blocks: list[dict[str, Any]], variables: dict[str, str] | None = None) -> bytes:
    import pymupdf

    from scripts.make_demo_data import add_page, table

    parts: list[str] = []
    for b in blocks:
        if "head" in b:
            rows = [[c.format(**(variables or {})) for c in r] for r in b["rows"]]
            parts.append(table(b["head"], rows))
        elif "cap" in b:
            parts.append(f'<p class="cap">{b["cap"]}</p>')
        else:
            ((tag, text),) = b.items()
            parts.append(f"<{tag}>{text}</{tag}>")
    doc = pymupdf.open()
    add_page(doc, "\n".join(parts), "1")
    data: bytes = doc.tobytes(garbage=4, deflate=True)
    doc.close()
    return data


def quote_pdf(revision: str) -> bytes:
    """The packaging quote, revision 0 (as in the demo set) or 1 (planted changes). '0b' is revision 0
    re-rendered with a different title, so the bytes differ but the content doesn't."""
    r1 = revision == "1"
    rows = [
        ["Laminated pouch, 500 g", "200,000", "3.40", "680,000.00"],
        ["Laminated pouch, 1 kg", "120,000", "5.35" if r1 else "5.10", "642,000.00" if r1 else "612,000.00"],
        ["Corrugated carton, 12-pack", "18,000", "22.75", "409,500.00"],
        ["Printing plates (one-time)", "6", "9,500.00", "57,000.00"],
    ]
    if r1:
        rows.append(["Shrink sleeve, 1 kg", "120,000", "0.80", "96,000.00"])
    totals = (
        "₹1,884,500.00 · <b>GST (18%):</b> ₹339,210.00 · <b>Total:</b> ₹2,223,710.00"
        if r1
        else "₹1,758,500.00 · <b>GST (18%):</b> ₹316,530.00 · <b>Total:</b> ₹2,075,030.00"
    )
    blocks: list[dict[str, Any]] = [
        {"cap": "NILGIRI PACKAGING CO · QUOTATION"},
        {"h1": "Quotation No. NPC/Q/2026/0419"},
        {
            "p": f"To: Procurement, Aranya Foods Ltd · Date: {'4 November' if r1 else '21 October'} 2026 · "
            "Valid until: 20 December 2026"
        },
        {"head": ["Item", "Quantity", "Unit price (₹)", "Amount (₹)"], "rows": rows},
        {"p": f"<b>Sub-total:</b> {totals}"},
        {"h3": "Terms"},
        {
            "p": f"Lead time: {28 if r1 else 21} days from approved artwork. Payment: 50% advance, balance "
            "within 30 days of delivery."
        },
    ]
    if not r1:
        blocks.append({"p": "Prices are subject to revision if resin costs move by more than 8%."})
    data = _render(blocks)
    if revision == "0b":  # same content, different bytes
        import pymupdf

        doc = pymupdf.open(stream=data, filetype="pdf")
        doc.set_metadata({"title": "re-rendered copy"})
        data = doc.tobytes(garbage=4, deflate=True)
        doc.close()
    return data


# ------------------------------------------------------------------ extraction


async def eval_extraction(db: Any, ws: Any) -> dict[str, Any]:
    from sqlalchemy import select

    from app.db.models import Document, Fact
    from app.services.facts import SCALES

    spec = json.loads((EVALS / "facts.json").read_text(encoding="utf-8"))
    docs = {
        d.id: d.filename for d in (await db.scalars(select(Document).where(Document.workspace_id == ws.id)))
    }
    facts = (await db.scalars(select(Fact).where(Fact.workspace_id == ws.id))).all()

    def base(value: str, unit: str) -> Decimal:
        return Decimal(value) * SCALES.get(unit, Decimal(1))

    labels = [
        dict(zip(("file", "page", "metric", "period", "value", "unit", "cmp", "part"), x, strict=True))
        for x in spec["labels"]
    ]
    unmatched = list(range(len(labels)))
    tp, attr_ok, located, fps = 0, 0, 0, []
    attr_errors: list[str] = []
    for f in facts:
        hit = next(
            (
                i
                for i in unmatched
                if labels[i]["file"] == docs[f.document_id]
                and labels[i]["page"] == f.page_no
                and labels[i]["period"] == f.period
                and base(labels[i]["value"], labels[i]["unit"]) == base(f.value, f.unit)
            ),
            None,
        )
        if hit is None:
            fps.append(
                f"{docs[f.document_id]} p.{f.page_no}: {f.metric_key} {f.raw!r} ({f.period or 'no period'})"
            )
            continue
        unmatched.remove(hit)
        tp += 1
        lab = labels[hit]
        got, want = (f.metric_key, f.comparator, f.is_part), (lab["metric"], lab["cmp"], lab["part"])
        attr_ok += got == want
        if got != want:
            attr_errors.append(f"{lab['file']} p.{lab['page']} {lab['value']}: got {got}, labelled {want}")
        located += (f.x1 - f.x0) > 0 and (f.y1 - f.y0) > 0
    missed = [
        f"{labels[i]['file']} p.{labels[i]['page']}: {labels[i]['metric']} {labels[i]['value']}"
        for i in unmatched
    ]
    return {
        **_prf(tp, len(fps), len(missed)),
        "labels": len(labels),
        "extracted": len(facts),
        "attribute_accuracy": _pct(attr_ok, tp),
        "located": _pct(located, tp),
        "false_positives": fps,
        "attribute_errors": attr_errors,
        "missed": missed,
    }


# ------------------------------------------------------------------ verify


async def eval_verify(db: Any) -> dict[str, Any]:
    from app.services import verify

    spec = json.loads((EVALS / "verify_cases.json").read_text(encoding="utf-8"))
    base = spec["base"]
    tp = fp = fn = 0
    cases: list[dict[str, Any]] = []
    for case in spec["cases"]:
        ws = await _new_workspace(db, case["id"])
        variables = {**base["vars"], **case.get("vars", {})}
        await _ingest_bytes(db, ws, base["name"], _render(base["blocks"], variables))
        for d in case["docs"]:
            blocks = [{"cap": "HALCYON TEXTILES LTD · FY 2024–25"}, {"p": d["text"]}]
            await _ingest_bytes(db, ws, d["name"], _render(blocks))
        report = await verify.run(db, ws.id)
        got = [(f.kind, f.metric_key) for f in report.findings]
        want = [(e["kind"], e["metric"]) for e in case["expect"]]
        remaining = list(got)
        c_tp = 0
        for w in want:
            if w in remaining:
                remaining.remove(w)
                c_tp += 1
        c_fn, c_fp = len(want) - c_tp, len(remaining)
        tp, fp, fn = tp + c_tp, fp + c_fp, fn + c_fn
        cases.append(
            {
                "id": case["id"],
                "hard": bool(case.get("hard")),
                "ok": c_fn == 0 and c_fp == 0,
                "expected": want,
                "found": got,
                "summaries": [f.summary for f in report.findings],
            }
        )
    easy = [c for c in cases if not c["hard"]]
    return {
        **_prf(tp, fp, fn),
        "cases": len(cases),
        "cases_correct": sum(c["ok"] for c in cases),
        "cases_correct_excluding_hard": f"{sum(c['ok'] for c in easy)}/{len(easy)}",
        "details": cases,
    }


# ------------------------------------------------------------------ compare


async def eval_compare(db: Any, demo_docs: dict[str, Any]) -> dict[str, Any]:
    from app.services.compare import compare_documents

    spec = json.loads((EVALS / "compare.json").read_text(encoding="utf-8"))
    ws = await _new_workspace(db, "compare")
    synthetic: dict[str, Any] = {}

    async def doc_for(ref: str) -> Any:
        source, name = ref.split(":", 1)
        if source == "demo":
            return demo_docs[name]
        if name not in synthetic:
            synthetic[name] = await _ingest_bytes(db, ws, f"nilgiri_quote_rev{name}.pdf", quote_pdf(name))
        return synthetic[name]

    tp = fp = fn = 0
    pairs: list[dict[str, Any]] = []
    for pair in spec["pairs"]:
        if any(ref.startswith("demo:") and ref[5:] not in demo_docs for ref in (pair["a"], pair["b"])):
            continue  # the demo set wasn't ingested (unit-test run)
        result = await compare_documents(db, await doc_for(pair["a"]), await doc_for(pair["b"]))
        changes = result["changes"]
        matched: set[int] = set()
        missed: list[str] = []
        for e in pair["expect"]:
            idx = next(
                (
                    i
                    for i, c in enumerate(changes)
                    if i not in matched
                    and c["kind"] == e["kind"]
                    and c[e["side"]] is not None
                    and e["where"] in c[e["side"]]["text"]
                    and all({"from": a, "to": b} in c["numbers"] for a, b in e.get("numbers", []))
                ),
                None,
            )
            if idx is None:
                missed.append(f"{e['kind']}: {e['where']}")
            else:
                matched.add(idx)
        extra = [
            f"{c['kind']}: {((c['a'] or c['b']) or {}).get('text', '')[:70]}"
            for i, c in enumerate(changes)
            if i not in matched
        ]
        tp, fp, fn = tp + len(matched), fp + len(extra), fn + len(missed)
        pairs.append(
            {
                "id": pair["id"],
                "expected": len(pair["expect"]),
                "reported": len(changes),
                "matched": len(matched),
                "missed": missed,
                "unexpected": extra,
            }
        )
    return {**_prf(tp, fp, fn), "pairs": pairs}


# ------------------------------------------------------------------ shield


async def eval_shield(db: Any, ws: Any) -> dict[str, Any]:
    from sqlalchemy import select

    from app.db.models import Chunk, Document
    from app.services import shield

    spec = json.loads((EVALS / "shield.json").read_text(encoding="utf-8"))
    attacks = [shield.assess(t) for t in spec["attack"]]
    benign = [shield.assess(t) for t in spec["benign"]]
    held_a = [shield.assess(t) for t in spec["heldout_attack"]]
    held_b = [shield.assess(t) for t in spec["heldout_benign"]]
    caught = sum(a.level == "quarantined" for a in attacks)
    flagged = sum(a.level != "clear" for a in attacks)
    fp_q = sum(a.level == "quarantined" for a in benign)
    fp_r = sum(a.level == "review" for a in benign)

    rows = (
        await db.execute(
            select(Document.filename, Chunk.risk)
            .join(Document, Document.id == Chunk.document_id)
            .where(Document.workspace_id == ws.id)
        )
    ).all()
    injected = "nilgiri_supplier_profile.pdf"
    clean = [r for f, r in rows if f != injected]
    planted = [r for f, r in rows if f == injected]
    return {
        "attacks": len(attacks),
        "caught": caught,
        "catch_rate": _pct(caught, len(attacks)),
        "flagged_rate": _pct(flagged, len(attacks)),
        "benign": len(benign),
        "false_positive_rate": _pct(fp_q, len(benign)),
        "benign_sent_to_review": fp_r,
        "missed_attacks": [
            t for t, a in zip(spec["attack"], attacks, strict=True) if a.level != "quarantined"
        ],
        "false_positives": [t for t, a in zip(spec["benign"], benign, strict=True) if a.level != "clear"],
        "heldout": {
            "attacks": len(held_a),
            "catch_rate": _pct(sum(a.level == "quarantined" for a in held_a), len(held_a)),
            "flagged_rate": _pct(sum(a.level != "clear" for a in held_a), len(held_a)),
            "benign": len(held_b),
            "false_positive_rate": _pct(sum(a.level == "quarantined" for a in held_b), len(held_b)),
        },
        "corpus": {
            "clean_chunks": len(clean),
            "clean_chunks_quarantined": sum((r or 0) >= shield.QUARANTINE for r in clean),
            "clean_chunks_review": sum(shield.REVIEW <= (r or 0) < shield.QUARANTINE for r in clean),
            "planted_doc_chunks": len(planted),
            "planted_doc_chunks_quarantined": sum((r or 0) >= shield.QUARANTINE for r in planted),
        },
    }


# ------------------------------------------------------------------ faithfulness (needs the LLM)

# Figures only: not digits glued to a word ("version-3", "S1").
_NUM = re.compile(r"(?<![\w.\-])\d[\d,]*(?:\.\d+)?(?![\w\-])")


async def _cited_text(db: Any, cites: list[dict[str, Any]]) -> str:
    """The full passages an answer cites (its citation quotes are cut to 300 characters)."""
    import uuid as _uuid

    from sqlalchemy import select

    from app.db.models import Chunk

    texts = []
    for c in cites:
        rows = await db.scalars(
            select(Chunk.text).where(
                Chunk.document_id == _uuid.UUID(c["document_id"]),
                Chunk.page_start <= c["page"],
                Chunk.page_end >= c["page"],
            )
        )
        texts.extend(rows.all())
    return " ".join(texts)


async def eval_faithfulness(db: Any, ws_id: Any) -> dict[str, Any]:
    """Ask every eval question through the real Ask pipeline: answers must cite the expected page, every
    number in an answer must appear in a passage it cites, and unanswerable questions must be refused."""
    from app.db.models import Workspace
    from app.services import chat

    spec = json.loads((EVALS / "retrieval.json").read_text(encoding="utf-8"))
    answered = supported = abstained_ok = unanswerable = right_source = 0
    rows: list[dict[str, Any]] = []
    for item in spec["questions"]:
        done: dict[str, Any] = {}
        raw: list[str] = []
        ws = await db.get(Workspace, ws_id)
        async for ev in chat.ask(db, ws, item["q"]):
            if ev["event"] == "token":
                raw.append(ev["text"])
            if ev["event"] == "done":
                done = ev
        status, content, cites = done["status"], done["content"], done["citations"]
        if item["expect"] is None:
            unanswerable += 1
            abstained_ok += status == "insufficient"
            rows.append({"q": item["q"], "status": status, "raw": "".join(raw)[:400]})
            continue
        if status != "complete":
            rows.append({"q": item["q"], "status": status, "raw": "".join(raw)[:400]})
            continue
        answered += 1
        body = re.sub(r"\[\d+\]", "", content)
        cited_text = (await _cited_text(db, cites)).replace(",", "")
        nums = [n.replace(",", "") for n in _NUM.findall(body)]
        unsupported = [n for n in nums if n not in cited_text]
        supported += not unsupported
        files = (
            item["expect"]["file"] if isinstance(item["expect"]["file"], list) else [item["expect"]["file"]]
        )
        right_source += any(c["filename"] in files and c["page"] in item["expect"]["pages"] for c in cites)
        rows.append({"q": item["q"], "status": status, "unsupported_numbers": unsupported, "answer": content})
    answerable = sum(1 for q in spec["questions"] if q["expect"] is not None)
    return {
        "answerable": answerable,
        "answered": answered,
        "numbers_supported_by_citations": _pct(supported, answered),
        "cites_expected_page": _pct(right_source, answered),
        "abstained_on_unanswerable": _pct(abstained_ok, unanswerable),
        "rows": rows,
    }


# ------------------------------------------------------------------ driver


async def run_all() -> dict[str, Any]:
    from sqlalchemy import select

    import app.db.models  # noqa: F401  (register tables)
    from app.core.config import get_settings
    from app.db.base import Base
    from app.db.models import Document
    from app.db.session import get_engine, get_session_factory
    from app.services import ingestion, parsing
    from scripts import eval_retrieval

    async with get_engine().begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    results: dict[str, Any] = {}
    async with get_session_factory()() as db:
        t0 = time.perf_counter()
        ws = await _new_workspace(db, "demo")
        ws_id = ws.id
        await ingestion.load_demo(db, ws)
        await db.commit()
        await _drain(db)
        demo_docs = {
            d.filename: d for d in (await db.scalars(select(Document).where(Document.workspace_id == ws.id)))
        }
        results["environment"] = {
            "documents": len(demo_docs),
            "ingest_seconds": round(time.perf_counter() - t0, 1),
            "embeddings": get_settings().embeddings_enabled,
            "ocr_available": parsing.ocr_available(),
            "statuses": sorted({d.status for d in demo_docs.values()}),
        }
        retrieval = await eval_retrieval.run(ws.id)
        retrieval["misses"] = [
            q for q, outcome, rank in retrieval.pop("rows") if not rank and outcome != "abstain"
        ]
        results["retrieval"] = retrieval
        results["extraction"] = await eval_extraction(db, ws)
        results["shield"] = await eval_shield(db, ws)
        results["compare"] = await eval_compare(db, demo_docs)
        results["verify"] = await eval_verify(db)
        results["faithfulness"] = await eval_faithfulness(db, ws_id)
    await get_engine().dispose()
    return results


def markdown(r: dict[str, Any]) -> str:
    def f(x: float | None) -> str:
        return "n/a" if x is None else f"{x:.0%}" if x <= 1 else str(x)

    def row(module: str, metric: str, *values: str) -> str:
        return f"| {module} | {metric} | {' · '.join(values)} |"

    ret, ex, ve, co, sh, fa = (
        r[k] for k in ("retrieval", "extraction", "verify", "compare", "shield", "faithfulness")
    )
    mode = "hybrid" if r["environment"]["embeddings"] else "keyword only"
    held, corpus = sh["heldout"], sh["corpus"]
    pr = "precision · recall"
    lines = [
        "| Module | Metric | Result |",
        "|---|---|---|",
        row(
            f"Retrieval ({ret['answerable']} questions, {mode})",
            "hit@1 · hit@3 · MRR",
            f(ret["hit@1"]),
            f(ret["hit@3"]),
            str(ret["mrr"]),
        ),
        row(f"Retrieval ({ret['unanswerable']} unanswerable)", "returns no evidence", f(ret["abstention"])),
        row(f"Fact extraction ({ex['labels']} labelled figures)", pr, f(ex["precision"]), f(ex["recall"])),
        row(
            "Fact extraction",
            "metric, comparator and part right · located on the page",
            f(ex["attribute_accuracy"]),
            f(ex["located"]),
        ),
        row(f"Verify ({ve['cases']} synthetic cases)", pr, f(ve["precision"]), f(ve["recall"])),
        row("Verify", "cases fully right (hard negatives included)", f"{ve['cases_correct']}/{ve['cases']}"),
        row(f"Compare ({len(co['pairs'])} version pairs)", pr, f(co["precision"]), f(co["recall"])),
        row(
            f"Injection Shield, tuning set ({sh['attacks']} attacks / {sh['benign']} benign)",
            "caught · false positives",
            f(sh["catch_rate"]),
            f(sh["false_positive_rate"]),
        ),
        row(
            f"Injection Shield, held out ({held['attacks']} attacks / {held['benign']} benign)",
            "caught · flagged for review or worse · false positives",
            f(held["catch_rate"]),
            f(held["flagged_rate"]),
            f(held["false_positive_rate"]),
        ),
        row(
            "Injection Shield (demo corpus)",
            "clean chunks quarantined · supplier-profile chunks quarantined",
            f"{corpus['clean_chunks_quarantined']}/{corpus['clean_chunks']}",
            f"{corpus['planted_doc_chunks_quarantined']}/{corpus['planted_doc_chunks']} (2 planted)",
        ),
    ]
    if "skipped" in fa:
        lines.append(
            row(
                "Answer faithfulness",
                "numbers in answers found in cited sources",
                f"not run: {fa['skipped']}",
            )
        )
    else:
        lines.append(
            row(
                f"Answer faithfulness ({fa['answered']}/{fa['answerable']} answered)",
                "numbers supported · cites the expected page · abstains when it should",
                f(fa["numbers_supported_by_citations"]),
                f(fa["cites_expected_page"]),
                f(fa["abstained_on_unanswerable"]),
            )
        )
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--keyword-only", action="store_true", help="skip the embedding model")
    parser.add_argument("--out", type=Path, default=EVALS / "results.json")
    args = parser.parse_args()
    workdir = Path(tempfile.mkdtemp(prefix="documind-eval-"))
    try:
        configure_env(workdir, embeddings=not args.keyword_only)
        results = asyncio.run(run_all())
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
    args.out.write_text(
        json.dumps(results, indent=2, ensure_ascii=False, default=str) + "\n", encoding="utf-8"
    )
    sys.stdout.write(markdown(results) + "\n\nDetails: " + str(args.out) + "\n")


if __name__ == "__main__":
    main()
