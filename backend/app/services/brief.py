"""Executive Brief: one page assembled from what the system has verified.

Everything in the brief is built deterministically from extracted facts, Verify findings, Compare
results and ingestion warnings, and every line carries its source. The optional opening paragraph is
assembled from these items by template, citing them as [n]; no language model is involved.
"""

from __future__ import annotations

import itertools
import re
from collections import Counter
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import utcnow
from app.db.models import Document, Workspace
from app.services import analytics, compare, verify

_MARKER = re.compile(r"\[\s*S?\s?(\d{1,2})\s*(?:[†:#][^\]]{0,24})?\]")  # [1], [ 1 ], [S1], [1†L3]


def _item(items: list[dict[str, Any]], text: str, refs: list[dict[str, Any]], section: str) -> int:
    items.append({"n": len(items) + 1, "section": section, "text": text, "refs": refs})
    return len(items)


def _edits(diff: list[dict[str, str]]) -> list[tuple[str, str]]:
    """The words actually replaced in a modified clause: each deletion paired with the insertion after it."""
    out = []
    for prev, cur in itertools.pairwise(diff):
        if prev["op"] == "delete" and cur["op"] == "insert":
            out.append((prev["text"].rstrip(".,;"), cur["text"].rstrip(".,;")))
    return out


async def build(db: AsyncSession, workspace: Workspace) -> dict[str, Any]:
    docs = list((await db.scalars(select(Document).where(Document.workspace_id == workspace.id))).all())
    ready = [d for d in docs if d.status == "ready"]
    names = {d.id: d.filename for d in docs}
    items: list[dict[str, Any]] = []

    # Corpus
    types = Counter(d.doc_type_guess or "other" for d in ready)
    corpus = {
        "documents": len(ready),
        "pages": sum(d.pages or 0 for d in ready),
        "by_type": dict(types.most_common()),
        "pending": sum(d.status in {"queued", "processing"} for d in docs),
        "failed": sum(d.status == "failed" for d in docs),
    }

    # Question papers: what each one is, and whether its marks add up (Verify's paper checks).
    from app.services import papers

    paper_lines: list[int] = []
    for st in await papers.stats(db, workspace.id):
        doc = next((d for d in ready if str(d.id) == st["document_id"]), None)
        if doc is None:
            continue
        bits = [st["title"]]
        if st["minutes"]:
            bits.append(
                f"{st['minutes']} min"
                if st["minutes"] < 60 or st["minutes"] % 60
                else f"{st['minutes'] // 60} h"
            )
        if st["max_marks"]:
            bits.append(f"{st['max_marks']} marks")
        bits.append(f"{st['questions']} questions")
        sections = ", ".join(f"{k.removeprefix('Section ')}: {v}" for k, v in st["by_section"].items())
        text = (
            f"{st['filename']}: " + " · ".join(bits) + (f" (marks by section {sections})" if sections else "")
        )
        ref = {
            "document_id": st["document_id"],
            "filename": st["filename"],
            "page": 1,
            "element_id": None,
            "bbox": None,
            "value": "",
            "raw": "",
            "context": st["title"],
            "source": "text",
        }
        paper_lines.append(_item(items, text + ".", [ref], "papers"))

    # Headline figures
    series, _ = await analytics.build_series(db, workspace.id)
    by_key = {s.metric_key: s for s in series if s.kind == "amount"}
    headline: list[int] = []
    for key in ("revenue", "profit_for_year"):
        s = by_key.get(key)
        if not s:
            continue
        last = s.points[-1]
        dv = analytics.derive(s)
        text = f"{s.label} {last.period}: {verify.display(last.value, s.unit, s.currency, s.kind)}"
        if dv.get("yoy"):
            text += f", {dv['yoy'][-1]['value']} year on year"
        if dv.get("cagr"):
            text += f"; {dv['cagr']['value']} CAGR {dv['cagr']['from']}→{dv['cagr']['to']}"
        refs = [verify.fact_ref(f, names[f.document_id]) for f in last.facts[:3]]
        headline.append(_item(items, text + ".", refs, "figures"))
    m = analytics.margins(series)
    if m:
        last_m = m[-1]
        headline.append(
            _item(
                items,
                f"Net margin {last_m['period']}: {last_m['value']} (computed as {last_m['formula']}).",
                [verify.fact_ref(f, names[f.document_id]) for f in last_m["inputs"]],
                "figures",
            )
        )

    # Verify
    report = await verify.run(db, workspace.id)
    attention: list[int] = []
    for f in report.findings[:5]:
        attention.append(_item(items, f.summary, f.facts[:4], "attention"))

    # Contract changes
    changes: list[dict[str, Any]] = []
    for a, b in compare.version_pairs(ready):
        result = await compare.compare_documents(db, a, b)
        lines: list[int] = []
        for c in result["changes"]:
            if c["kind"] not in {"modified", "removed", "added"} or c["occurrences"] > 1:
                continue  # running headers and pure renumbering are not decisions
            unit = c["b"] or c["a"]
            if unit.get("number"):
                label = f"Clause {unit['number']}"
            elif " | " in unit["text"]:
                label = unit["text"].split(" | ")[0]  # a table row: its first cell names it
            else:
                label = unit["text"][:48].rstrip() + "…"
            if c["kind"] == "modified":
                edits = _edits(c["diff"])
                if not edits:
                    continue
                text = f"{label}: " + "; ".join(f"“{x}” → “{y}”" for x, y in edits) + "."
            elif c["kind"] == "removed":
                text = f"{label} removed: “{c['a']['text'][:90]}…”"
            else:
                text = f"{label} added: “{c['b']['text'][:90]}…”"
            refs = []
            for side, doc in (("a", a), ("b", b)):
                u = c[side]
                if u:
                    refs.append(
                        {
                            "document_id": str(doc.id),
                            "filename": doc.filename,
                            "page": u["page"],
                            "bbox": u["bbox"],
                            "element_id": u["element_ids"][0] if u["element_ids"] else None,
                            "value": "",
                            "raw": "",
                            "context": u["text"][:200],
                            "source": "text",
                            "side": "before" if side == "a" else "after",
                        }
                    )
            lines.append(_item(items, text, refs, "changes"))
        changes.append({"a": result["a"], "b": result["b"], "counts": result["counts"], "items": lines})

    # What couldn't be read
    caveats = []
    for d in docs:
        for w in d.warnings or []:
            caveats.append({"filename": d.filename, "document_id": str(d.id), "text": w})
        if d.status == "failed":
            caveats.append(
                {"filename": d.filename, "document_id": str(d.id), "text": d.error or "Could not be read."}
            )

    return {
        "workspace": workspace.name,
        "generated_at": utcnow().isoformat(),
        "corpus": corpus,
        "items": items,
        "sections": {"papers": paper_lines, "figures": headline, "attention": attention},
        "verification": {
            "contradictions": sum(f.kind == "contradiction" for f in report.findings),
            "corroborations": report.agreements,
            "totals_checked": report.arithmetic_checked,
            "totals_failed": sum(f.kind == "arithmetic" for f in report.findings),
        },
        "changes": changes,
        "caveats": caveats,
    }


async def narrative(brief: dict[str, Any]) -> dict[str, Any]:
    """The opening paragraph, assembled from the brief's own items (no language model): what the
    documents are, the headline figures, what needs attention and what changed, each citing its item."""
    corpus = brief["corpus"]
    if not corpus["documents"]:
        return {"status": "insufficient", "text": None, "message": "Upload a document to build a brief."}
    items = brief["items"]
    by_section: dict[str, list[dict[str, Any]]] = {}
    for it in items:
        by_section.setdefault(it["section"], []).append(it)
    kinds = ", ".join(f"{n} {kind}{'s' if n > 1 else ''}" for kind, n in corpus["by_type"].items())
    docs = corpus["documents"]
    out = [f"This brief covers {docs} document{'s' if docs != 1 else ''} ({corpus['pages']} pages): {kinds}."]
    paper_items = by_section.get("papers", [])
    if paper_items:
        out.append(
            "Question papers: "
            + "; ".join(
                f"{it['text'].split(':', 1)[1].strip().rstrip('.')} [{it['n']}]" for it in paper_items[:3]
            )
            + "."
        )
    figures = by_section.get("figures", [])
    if figures:
        out.append(
            "Headline figures: "
            + "; ".join(f"{it['text'].rstrip('.')} [{it['n']}]" for it in figures[:2])
            + "."
        )
    attention = by_section.get("attention", [])
    if attention:
        first = attention[0]
        out.append(
            f"{len(attention)} item{'s need' if len(attention) > 1 else ' needs'} attention, starting with: "
            f"{first['text'].rstrip('.')} [{first['n']}]."
        )
    elif figures:
        out.append("No contradictions were found between the documents' figures.")
    changes = by_section.get("changes", [])
    if changes:
        refs = "".join(f"[{it['n']}]" for it in changes[:3])
        out.append(
            f"{len(changes)} change{'s' if len(changes) != 1 else ''} between document versions {refs}."
        )
    if not items or items == paper_items:
        out.append(
            "No financial figures, contradictions or version changes were found to report"
            + (
                "; every question paper's marks add up"
                if paper_items and not by_section.get("attention")
                else ""
            )
            + "; "
            "ask about these documents in Ask, or compare two of them in Compare."
        )
    return {"status": "complete", "text": " ".join(out), "message": None}
