"""Assessment intelligence: turn question papers into an analysed question bank. Deterministic.

For each question: its marks, an estimated time (from the paper's own time-per-mark), its cognitive
level on Bloom's taxonomy (from the verbs it uses; the most demanding verb wins), its topic, and
whether the answer can be found in the rest of the archive (with the page it lives on).
"""

from __future__ import annotations

import hashlib
import re
import uuid
from collections import Counter
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Document, DocumentElement
from app.services import retrieval

BLOOM = ("remember", "understand", "apply", "analyse", "evaluate", "create")
HIGHER_ORDER = {"apply", "analyse", "evaluate", "create"}
_BLOOM_VERBS: dict[str, tuple[str, ...]] = {
    "remember": ("define", "state", "list", "identify", "name", "recall", "what is", "label"),
    "understand": (
        "explain",
        "describe",
        "distinguish",
        "summarise",
        "summarize",
        "discuss",
        "outline",
        "interpret",
        "why",
    ),
    "apply": ("calculate", "compute", "apply", "prepare", "use", "show your working", "determine", "solve"),
    "analyse": (
        "analyse",
        "analyze",
        "compare",
        "examine",
        "differentiate",
        "reconcile",
        "break down",
        "contrast",
    ),
    "evaluate": ("evaluate", "assess", "justify", "judge", "critique", "recommend", "can be relied", "argue"),
    "create": ("design", "develop", "propose", "construct", "formulate", "draft", "devise", "plan"),
}

TOPICS: list[tuple[str, tuple[str, ...]]] = [
    (
        "Verification & reporting quality",
        (
            "relied",
            "verify",
            "verification",
            "discrepancy",
            "differs",
            "audited",
            "checklist",
            "reconcile",
            "director's statement",
            "director's letter",
        ),
    ),
    (
        "Contracts & terms",
        (
            "contract",
            "clause",
            "agreement",
            "payment term",
            "liability",
            "supplier",
            "suspend",
            "working capital",
        ),
    ),
    ("Growth", ("growth", "cagr", "compound annual", "year-on-year", "grows from", "rises from")),
    ("Ratios & leverage", ("ratio", "debt to equity", "leverage", "lenders", "limitations of ratio")),
    ("Profitability", ("profit", "margin", "net profit", "operating margin")),
    ("Costs & expenses", ("expense", "expenses", "cost", "depreciation", "amortisation", "finance costs")),
    ("Revenue & income", ("revenue", "income", "sales", "turnover")),
]

_Q_START = re.compile(r"^\s*(?:Q\.?\s*)?(\d{1,2})[.)]\s+")
_MARKS = re.compile(r"[\[(]\s*(\d{1,2})\s*(?:marks?)?\s*[\])]\s*$", re.IGNORECASE)
_TIME = re.compile(r"time(?: allowed)?:?\s*(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?)", re.IGNORECASE)
_MAX = re.compile(r"maximum marks:?\s*(\d+)", re.IGNORECASE)


def bloom_level(text: str) -> str:
    t = text.lower()
    level = "remember"
    for lv in BLOOM:  # ascending; the most demanding verb present wins
        if any(re.search(rf"\b{re.escape(v)}\b", t) for v in _BLOOM_VERBS[lv]):
            level = lv
    return level


def topic_of(text: str) -> str:
    t = text.lower()
    # Whole words only: "ratio" must not match inside "operations".
    scores = [
        (sum(len(re.findall(r"\b" + re.escape(k) + r"\b", t)) for k in keys), -i, name)
        for i, (name, keys) in enumerate(TOPICS)
    ]
    best = max(scores)
    return best[2] if best[0] > 0 else "General"


@dataclass
class PaperMeta:
    document_id: str
    filename: str
    title: str
    minutes: int | None
    max_marks: int | None

    @property
    def minutes_per_mark(self) -> Decimal | None:
        if self.minutes and self.max_marks:
            return Decimal(self.minutes) / Decimal(self.max_marks)
        return None


@dataclass
class Question:
    id: str
    document_id: str
    filename: str
    number: int
    text: str
    marks: int | None
    page: int
    element_ids: list[str]
    bbox: list[float]
    bloom: str = "remember"
    topic: str = "General"
    minutes: Decimal | None = None
    evidence: dict[str, Any] | None = None
    extra: dict[str, Any] = field(default_factory=dict)

    @property
    def higher_order(self) -> bool:
        return self.bloom in HIGHER_ORDER

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "document_id": self.document_id,
            "filename": self.filename,
            "number": self.number,
            "text": self.text,
            "marks": self.marks,
            "page": self.page,
            "element_ids": self.element_ids,
            "bbox": self.bbox,
            "bloom": self.bloom,
            "higher_order": self.higher_order,
            "topic": self.topic,
            "minutes": str(self.minutes.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))
            if self.minutes is not None
            else None,
            "evidence": self.evidence,
            **self.extra,
        }


def parse_paper(doc: Document, elements: list[DocumentElement]) -> tuple[PaperMeta, list[Question]]:
    # School papers often carry several title lines before "Time Allowed … Maximum Marks …".
    header = " ".join(e.text for e in elements[:12])
    minutes = None
    if m := _TIME.search(header):
        n = Decimal(m.group(1))
        minutes = int(n * 60) if m.group(2).lower().startswith("h") else int(n)
    max_marks = int(m.group(1)) if (m := _MAX.search(header)) else None
    # The heading that names the paper ("Time Bound Practice Paper (2026-27)"), not the school above it, plus
    # its subject line if there is one.
    # Title lines: headings, or short lines at the top when the file has no heading styles.
    headings = [
        e.text.strip()
        for e in elements[:12]
        if e.kind in {"heading", "text"} and e.text.strip() and len(e.text.strip()) <= 120
    ]
    title = next(
        (h for h in headings if re.search(r"paper|exam|test|assessment|marking scheme|worksheet|quiz", h, re.I)),
        headings[0] if headings else doc.filename,
    )
    subject = next((h for h in headings if re.match(r"subject\b", h, re.I)), None)
    if subject and subject != title:
        title = f"{title} · {subject}"
    meta = PaperMeta(str(doc.id), doc.filename, title, minutes, max_marks)

    questions: list[Question] = []
    current: Question | None = None
    answer_tables = False  # a marking scheme's tables hold answers, not questions for the bank
    for e in elements:
        if e.kind == "table":
            found, answer_tables = _table_questions(doc, e, answer_tables)
            questions.extend(found)
            current = None
            continue
        if e.kind not in {"text", "heading"}:
            continue
        text = re.sub(r"\s+", " ", e.text).strip()
        m = _Q_START.match(text)
        if m:
            number = int(m.group(1))
            current = Question(
                f"{doc.id}:{number}",
                str(doc.id),
                doc.filename,
                number,
                text[m.end() :],
                None,
                e.page_no,
                [str(e.id)],
                [e.x0, e.y0, e.x1, e.y1],
            )
            questions.append(current)
        elif current is not None and current.marks is None and e.kind == "text":
            current.text += " " + text  # wrapped onto the next line
            current.element_ids.append(str(e.id))
        else:
            continue
        if current is not None and (mm := _MARKS.search(current.text)):
            current.marks = int(mm.group(1))
            current.text = current.text[: mm.start()].rstrip()
    mpm = meta.minutes_per_mark
    for q in questions:
        q.bloom = bloom_level(q.text)
        q.topic = topic_of(q.text)
        if mpm is not None and q.marks is not None:
            q.minutes = mpm * q.marks
    return meta, questions


_ROW_NO = re.compile(r"^(?:Q\.?\s*)?(\d{1,2})\.?$", re.IGNORECASE)
_ROW_MARKS = re.compile(r"^\(?\s*(\d{1,2})(?:\s*\+\s*(\d{1,2}))?\s*\)?$")


def _table_questions(doc: Document, e: DocumentElement, answer_tables: bool) -> tuple[list[Question], bool]:
    """Numbered rows of a question table ("Q. No | Questions | Marks"). A table continued from an earlier
    page has no header and inherits whether the document's tables are answers (a marking scheme)."""
    rows: list[list[str]] = (e.data or {}).get("rows") or []
    head = next(
        (r for r in rows[:3] if sum(bool(c.strip()) for c in r) >= 2 and not _ROW_NO.match(r[0].strip())),
        None,
    )
    if head is not None and len(head) > 1:
        answer_tables = bool(re.search(r"answer|value point|solution", head[1], re.IGNORECASE))
    if answer_tables:
        return [], answer_tables
    out: list[Question] = []
    for r in rows:
        if not r or not (num := _ROW_NO.match(r[0].strip())):
            continue
        cells = [c.strip() for c in r[1:] if c.strip()]
        if len(cells) < 2 or not (mk := _ROW_MARKS.match(cells[-1])):
            continue
        text = re.sub(r"\s+", " ", " ".join(cells[:-1])).strip()
        marks = int(mk.group(1)) + int(mk.group(2) or 0)  # "2+3" → 5
        number = int(num.group(1))
        out.append(
            Question(
                f"{doc.id}:{number}",
                str(doc.id),
                doc.filename,
                number,
                text,
                marks,
                e.page_no,
                [str(e.id)],
                [e.x0, e.y0, e.x1, e.y1],
            )
        )
    return out, answer_tables


async def question_bank(
    db: AsyncSession, workspace_id: uuid.UUID, *, ground: bool = True
) -> tuple[list[PaperMeta], list[Question]]:
    papers = (
        await db.scalars(
            select(Document)
            .where(
                Document.workspace_id == workspace_id,
                Document.status == "ready",
                Document.doc_type_guess == "question paper",
            )
            .order_by(Document.filename)
        )
    ).all()
    metas: list[PaperMeta] = []
    bank: list[Question] = []
    for doc in papers:
        els = list(
            (
                await db.scalars(
                    select(DocumentElement)
                    .where(DocumentElement.document_id == doc.id)
                    .order_by(DocumentElement.seq)
                )
            ).all()
        )
        meta, qs = parse_paper(doc, els)
        metas.append(meta)
        bank.extend(q for q in qs if q.marks is not None)
    if ground and bank:
        sources = [
            d
            for d in (
                await db.scalars(
                    select(Document.id).where(
                        Document.workspace_id == workspace_id,
                        Document.status == "ready",
                        Document.doc_type_guess.is_distinct_from("question paper"),
                    )
                )
            ).all()
        ]
        for q in bank:
            if not sources:
                break
            hits = await retrieval.search(db, workspace_id, q.text, k=1, document_ids=sources)
            if hits:
                h = hits[0]
                spans = [s for s in h.spans if s.page == h.primary_page]
                q.evidence = {
                    "document_id": str(h.document_id),
                    "filename": h.filename,
                    "page": h.primary_page,
                    "element_ids": [s.element_id for s in spans],
                    "quote": h.text[:240],
                }
    return metas, bank


async def generate(
    db: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    topic: str | None,
    count: int,
    marks: int,
) -> list[dict[str, Any]]:
    """New questions built by template from what the archive actually states (no language model): growth
    and margin calculations from extracted figures, judgement on contradictions Verify found, and the
    meaning of reported figures and numbered contract clauses. Each cites the element it is built on."""
    from app.db.models import Fact
    from app.services import verify

    docs = {
        d.id: d
        for d in (
            await db.scalars(
                select(Document).where(
                    Document.workspace_id == workspace_id,
                    Document.status == "ready",
                    Document.doc_type_guess.is_distinct_from("question paper"),
                )
            )
        ).all()
    }
    if not docs:
        return []
    facts = [
        f
        for f in (await db.scalars(select(Fact).where(Fact.workspace_id == workspace_id))).all()
        if f.document_id in docs and f.period and f.comparator == "eq" and not f.is_part
    ]
    drafts: list[tuple[str, Any, str]] = []  # (question, source fact or element, quote)

    def shown(f: Any) -> str:
        return verify.display(Decimal(f.value), f.unit, f.currency, f.kind)

    by_metric: dict[tuple[uuid.UUID, str], dict[str, Any]] = {}
    for f in sorted(facts, key=lambda f: (f.source != "table", f.page_no)):
        by_metric.setdefault((f.document_id, f.metric_key), {}).setdefault(f.period or "", f)
    for (doc_id, _key), periods in by_metric.items():
        ps = sorted(periods)
        if len(ps) >= 2 and periods[ps[-1]].kind == "amount":
            cur, prev = periods[ps[-1]], periods[ps[-2]]
            drafts.append(
                (
                    f"Calculate the year-on-year growth in {cur.metric_label.lower()} from {shown(prev)} in "
                    f"{prev.period} to {shown(cur)} in {cur.period}, as reported by {_owner(docs[doc_id])}. "
                    "Show your working.",
                    cur,
                    cur.context,
                )
            )
    for (doc_id, key), periods in by_metric.items():
        if key != "revenue":
            continue
        profit = by_metric.get((doc_id, "profit_for_year"), {})
        for period in sorted(set(periods) & set(profit), reverse=True)[:1]:
            drafts.append(
                (
                    f"Compute the net profit margin of {_owner(docs[doc_id])} for {period}, given revenue of "
                    f"{shown(periods[period])} and profit for the year of {shown(profit[period])}.",
                    profit[period],
                    profit[period].context,
                )
            )
    report = await verify.run(db, workspace_id)
    for finding in report.findings[:2]:
        if finding.kind == "contradiction" and finding.facts:
            ref = finding.facts[0]
            drafts.append(
                (
                    f"One document states {ref['raw']} for {finding.metric_label.lower()} ({finding.period}) while "
                    "another reports a different figure. Assess which figure should be relied on, and why.",
                    ref,
                    ref["context"],
                )
            )
    seen_metrics: set[str] = set()
    for f in facts:
        if f.metric_key in seen_metrics or f.kind not in {"amount", "percent", "ratio"}:
            continue
        seen_metrics.add(f.metric_key)
        drafts.append(
            (
                f"Explain what {f.metric_label.lower()} measures, and what the figure of {shown(f)} for "
                f"{f.period} tells a reader about {_owner(docs[f.document_id])}.",
                f,
                f.context,
            )
        )
    clauses = (
        await db.scalars(
            select(DocumentElement)
            .where(DocumentElement.document_id.in_(list(docs)), DocumentElement.kind == "text")
            .order_by(DocumentElement.page_no, DocumentElement.seq)
        )
    ).all()
    for el in clauses:
        m = re.match(r"^(\d{1,2}\.\d{1,2})\s+(.{30,})", el.text.strip())
        if m:
            drafts.append(
                (
                    f"Explain the effect of clause {m.group(1)} of the {docs[el.document_id].doc_type_guess or 'agreement'}"
                    f" between the parties: “{m.group(2)[:160].rstrip()}”.",
                    el,
                    el.text,
                )
            )

    # A mixed set: take one of each kind in turn (growth, margin, judgement, meaning, clauses).
    kinds: dict[str, list[tuple[str, Any, str]]] = {}
    for d in drafts:
        kinds.setdefault(d[0].split(" ", 2)[0] + d[0].split(" ", 2)[1], []).append(d)
    queues = list(kinds.values())
    drafts = [q[i] for i in range(max((len(q) for q in queues), default=0)) for q in queues if i < len(q)]
    out: list[dict[str, Any]] = []
    for text, src, quote in drafts:
        if topic and topic_of(text) != topic and topic.lower() not in text.lower():
            continue
        if isinstance(src, dict):
            doc_id, page, element_ids = (
                uuid.UUID(src["document_id"]),
                src["page"],
                [src["element_id"]] if src.get("element_id") else [],
            )
        else:
            doc_id = src.document_id
            page = src.page_no
            el_id = getattr(src, "element_id", None) or getattr(src, "id", None)
            element_ids = [str(el_id)] if el_id else []
        doc = docs.get(doc_id)
        if doc is None:
            continue
        q = Question(
            id="gen:" + hashlib.sha256(text.encode("utf-8")).hexdigest()[:12],  # stable across processes
            document_id=str(doc_id),
            filename=doc.filename,
            number=0,
            text=text,
            marks=marks,
            page=page,
            element_ids=element_ids,
            bbox=[],
            bloom=bloom_level(text),
            topic=topic_of(text),
            evidence={
                "document_id": str(doc_id),
                "filename": doc.filename,
                "page": page,
                "element_ids": element_ids,
                "quote": str(quote)[:240],
            },
            extra={"generated": True},
        )
        out.append(q.as_dict())
        if len(out) == count:
            break
    return out


def _owner(doc: Any) -> str:
    """'Aranya Foods' from 'aranya_annual_report_fy2024-25.pdf', for a question that reads naturally."""
    stem = re.split(r"[_\-]", doc.filename.rsplit(".", 1)[0])[0]
    return stem.capitalize() if stem and not stem[0].isdigit() else "the company"


def from_dict(d: dict[str, Any]) -> Question:
    """Rebuild a (generated) question sent back by the client for the builder."""
    q = Question(
        id=str(d["id"]),
        document_id=str(d.get("document_id", "")),
        filename=str(d.get("filename", "")),
        number=int(d.get("number") or 0),
        text=str(d["text"]),
        marks=int(d["marks"]),
        page=int(d.get("page") or 1),
        element_ids=list(d.get("element_ids") or []),
        bbox=list(d.get("bbox") or []),
        bloom=bloom_level(str(d["text"])),
        topic=topic_of(str(d["text"])),
        evidence=d.get("evidence"),
        extra={"generated": True},
    )
    q.minutes = Decimal(q.marks or 0) * Decimal("3.5")
    return q


def summary(bank: list[Question]) -> dict[str, Any]:
    marks = sum(q.marks or 0 for q in bank)
    by_bloom = Counter(q.bloom for q in bank)
    by_topic = Counter(q.topic for q in bank)
    return {
        "questions": len(bank),
        "marks": marks,
        "grounded": sum(q.evidence is not None for q in bank),
        "bloom": {lv: by_bloom.get(lv, 0) for lv in BLOOM},
        "topics": dict(by_topic.most_common()),
        "higher_order_marks": sum(q.marks or 0 for q in bank if q.higher_order),
    }
