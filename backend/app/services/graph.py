"""Knowledge graph: who and what the documents are about, and how they connect. Deterministic.

Built per workspace from what the pipeline already knows (elements, Verify, Compare); every edge
keeps the page it came from, so the graph is navigable evidence rather than a picture.
"""

from __future__ import annotations

import re
import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Chunk, Document, DocumentElement
from app.services import compare, verify
from app.services.shield import QUARANTINE

# Companies by their legal suffix; schools, colleges, boards and similar by the word that names them.
_SUFFIX = (
    r"(?:Private Limited|Pvt\.? Ltd\.?|Limited|Ltd\.?|LLP|Inc\.?|Corporation|Co\.?|School|College|University"
    r"|Institute|Academy|Board|Council|Society|Foundation|Trust|Hospital|Vidyalaya)"
)
_ORG = re.compile(rf"\b((?:[A-Z][A-Za-z&'\-]+\s+){{1,4}}{_SUFFIX})(?=[\s,.)(\"·]|$)")
_ORG_UPPER = re.compile(
    r"\b((?:[A-Z][A-Z&'\-]+\s+){1,4}(?:PRIVATE LIMITED|PVT\.? LTD\.?|LIMITED|LTD\.?|LLP|INC\.?|CO\.?|SCHOOL"
    r"|COLLEGE|UNIVERSITY|INSTITUTE|ACADEMY|BOARD|COUNCIL|SOCIETY|FOUNDATION|TRUST|HOSPITAL|VIDYALAYA))(?=[\s,.·]|$)"
)
_PARTIES = re.compile(
    rf"\b[Bb]etween\s+((?:[A-Z][A-Za-z&'\-]+\s+){{1,4}}{_SUFFIX})\s*\(\s*\"?(\w+)\"?\s*\)\s+and\s+"
    rf"((?:[A-Z][A-Za-z&'\-]+\s+){{1,4}}{_SUFFIX})\s*\(\s*\"?(\w+)\"?\s*\)"
)
_ROLES = (
    "managing director",
    "chief executive officer",
    "chief financial officer",
    "chairman",
    "chairperson",
    "director",
    "company secretary",
    "ceo",
    "cfo",
    "partner",
    "proprietor",
)
_NAME = re.compile(r"^(?:(?:Mr|Ms|Mrs|Dr)\.?\s+)?[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3}$")
_LEGAL_WORDS = {"private", "pvt", "limited", "ltd", "llp", "inc", "corporation", "co", "company"}
# Capitalised words that start a sentence, not a company name ("Between Aranya Foods Limited…").
_LEADING = {"between", "and", "to", "from", "with", "by", "for", "the", "dear", "of", "bill", "at", "on"}


def clean_org(raw: str) -> str:
    words = raw.strip().split()
    while len(words) > 2 and words[0].lower().rstrip(":") in _LEADING:
        words.pop(0)
    if len(words) == 2 and words[0].lower() in {"the", "this", "our", "its", "their", "your", "a", "an"}:
        return ""  # "The Board recommends…" names no organisation
    return " ".join(words)


def org_key(name: str) -> str:
    """'Aranya Foods Ltd', 'ARANYA FOODS LIMITED' → 'aranya foods'."""
    words = re.sub(r"[^\w\s&]", " ", name.lower()).split()
    while words and words[-1] in _LEGAL_WORDS:
        words.pop()
    return " ".join(words)


@dataclass
class Graph:
    nodes: dict[str, dict[str, Any]] = field(default_factory=dict)
    edges: dict[tuple[str, str, str], dict[str, Any]] = field(default_factory=dict)

    def node(self, nid: str, kind: str, label: str, **extra: Any) -> str:
        self.nodes.setdefault(nid, {"id": nid, "kind": kind, "label": label, **extra})
        return nid

    def edge(self, src: str, dst: str, rel: str, label: str, evidence: dict[str, Any] | None = None) -> None:
        e = self.edges.setdefault(
            (src, dst, rel), {"source": src, "target": dst, "rel": rel, "label": label, "evidence": []}
        )
        if evidence and len(e["evidence"]) < 5 and evidence not in e["evidence"]:
            e["evidence"].append(evidence)


def _ev(doc: Document, el: DocumentElement, text: str | None = None) -> dict[str, Any]:
    return {
        "document_id": str(doc.id),
        "filename": doc.filename,
        "page": el.page_no,
        "element_id": str(el.id),
        "bbox": [el.x0, el.y0, el.x1, el.y1],
        "text": (text or el.text)[:200],
    }


async def build(db: AsyncSession, workspace_id: uuid.UUID) -> dict[str, Any]:
    docs = list(
        (
            await db.scalars(
                select(Document).where(Document.workspace_id == workspace_id, Document.status == "ready")
            )
        ).all()
    )
    by_id = {d.id: d for d in docs}
    g = Graph()
    quarantined_docs = set(
        (
            await db.scalars(
                select(Chunk.document_id).where(Chunk.workspace_id == workspace_id, Chunk.risk >= QUARANTINE)
            )
        ).all()
    )
    for d in docs:
        g.node(
            f"doc:{d.id}",
            "document",
            d.filename,
            document_id=str(d.id),
            doc_type=d.doc_type_guess,
            flagged=d.id in quarantined_docs,
        )

    elements = (
        await db.scalars(
            select(DocumentElement)
            .where(DocumentElement.document_id.in_(by_id), DocumentElement.kind.in_(("heading", "text")))
            .order_by(DocumentElement.document_id, DocumentElement.seq)
        )
    ).all()
    per_doc: dict[uuid.UUID, list[DocumentElement]] = defaultdict(list)
    for e in elements:
        if not (e.data or {}).get("hidden"):  # invisible text names no one
            per_doc[e.document_id].append(e)

    names: dict[str, Counter[str]] = defaultdict(Counter)
    for doc_id, els in per_doc.items():
        doc = by_id[doc_id]
        dnode = f"doc:{doc_id}"
        mentions: Counter[str] = Counter()
        for i, el in enumerate(els):
            found = [clean_org(m.group(1)) for m in _ORG.finditer(el.text)] + [
                clean_org(m.group(1)) for m in _ORG_UPPER.finditer(el.text)
            ]
            for raw in found:
                key = org_key(raw)
                if not key or len(key) < 3:
                    continue
                names[key][raw] += 1
                onode = g.node(f"org:{key}", "organization", raw)
                mentions[onode] += 1
                if i == 0:
                    g.edge(dnode, onode, "prepared_by", "Prepared by", _ev(doc, el))
                else:
                    g.edge(dnode, onode, "mentions", "Mentions", _ev(doc, el))
            for m in _PARTIES.finditer(el.text):
                for raw, role in ((clean_org(m.group(1)), m.group(2)), (clean_org(m.group(3)), m.group(4))):
                    key = org_key(raw)
                    onode = g.node(f"org:{key}", "organization", raw.strip())
                    names[key][raw.strip()] += 1
                    g.edge(onode, dnode, f"party:{role.lower()}", f"Party ({role})", _ev(doc, el))
            # Signature blocks: a name line followed by a role line.
            text = el.text.strip()
            nxt = els[i + 1].text.strip().lower() if i + 1 < len(els) else ""
            if _NAME.match(text) and any(nxt.startswith(r) for r in _ROLES):
                role = els[i + 1].text.strip().title()
                pnode = g.node(f"person:{text.lower()}", "person", text)
                issuer = next((k for (s, k, r) in g.edges if s == dnode and r == "prepared_by"), None)
                target = issuer or (mentions.most_common(1)[0][0] if mentions else dnode)
                g.edge(pnode, target, "role", role, _ev(doc, els[i + 1], f"{text}, {role}"))
                g.edge(dnode, pnode, "signed_by", "Signed by", _ev(doc, el))
        # "Mentions" is noise where a stronger relation already exists.
        for s, t, r in list(g.edges):
            if (
                s == dnode
                and r == "mentions"
                and (
                    (s, t, "prepared_by") in g.edges
                    or any(k[0] == t and k[1] == dnode and k[2].startswith("party:") for k in g.edges)
                )
            ):
                del g.edges[(s, t, r)]

    # Prefer the most common spelling (title case over ALL CAPS) as each organisation's label.
    for key, variants in names.items():
        nid = f"org:{key}"
        if nid in g.nodes:
            best = sorted(variants.items(), key=lambda kv: (kv[0].isupper(), -kv[1]))[0][0]
            if best.isupper():  # only ever seen in a shouty page header
                best = " ".join(w if len(w) <= 3 and w in {"LLP"} else w.capitalize() for w in best.split())
            g.nodes[nid]["label"] = best

    for a, b in compare.version_pairs(docs):
        g.edge(f"doc:{b.id}", f"doc:{a.id}", "version_of", "Newer version of")

    report = await verify.run(db, workspace_id)
    for n, f in enumerate(f for f in report.findings if f.kind == "contradiction"):
        fnode = g.node(
            f"finding:{n}",
            "finding",
            f"{f.metric_label} {f.period or ''}".strip(),
            summary=f.summary,
            gap=f.computed.get("gap"),
            gap_percent=f.computed.get("gap_percent"),
        )
        for ref in f.facts:
            ev = {k: ref[k] for k in ("document_id", "filename", "page", "element_id", "bbox")} | {
                "text": f"{ref['value']} · {ref['context'][:150]}"
            }
            rel = "claims" if ref.get("side") == "claim" else "reports"
            g.edge(f"doc:{ref['document_id']}", fnode, rel, "Claims" if rel == "claims" else "Reports", ev)

    degree: Counter[str] = Counter()
    for s, t, _r in g.edges:
        degree[s] += 1
        degree[t] += 1
    nodes = [
        n | {"degree": degree[n["id"]]}
        for n in g.nodes.values()
        if degree[n["id"]] or n["kind"] == "document"
    ]
    return {"nodes": nodes, "edges": list(g.edges.values())}
