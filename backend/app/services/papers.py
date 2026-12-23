"""Question papers checked against themselves, and broken down for Analyse.

A paper states its own rules: "Maximum Marks: 20", "Section B contains Q.7 to Q.9, 3 questions, each of 2
marks", "Section D … (internal choice)". These are checked against the marks printed beside each question:
plain arithmetic, nothing guessed. An internal-choice section counts once (a candidate answers one of its
questions). A paper whose questions carry no marks, or that states no rules, is simply not checked.
"""

from __future__ import annotations

import re
import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import DocumentElement
from app.services import assessment

_SECTION = re.compile(
    r"Section\s+([A-H])\s+(?:consists of|contains|has|comprises|includes)\s+(.+?)"
    r"(?=Section\s+[A-H]\s+(?:consists|contains|has|comprises|includes)|$)",
    re.IGNORECASE | re.DOTALL,
)
_RANGE = re.compile(r"Q\.?\s*(\d{1,2})\s*(?:to|-|–)\s*Q?\.?\s*(\d{1,2})", re.IGNORECASE)
_LISTED = re.compile(r"Q\.?\s*(\d{1,2})", re.IGNORECASE)
_EACH = re.compile(r"(\d{1,2})\s*marks?\b", re.IGNORECASE)


@dataclass
class Section:
    name: str
    numbers: list[int]
    each: int | None
    internal_choice: bool
    element: DocumentElement


@dataclass
class PaperCheck:
    findings: list[dict[str, Any]] = field(default_factory=list)  # verify.Finding fields
    checked: int = 0
    agreed: int = 0


def sections_of(elements: list[DocumentElement]) -> list[Section]:
    """The section rules a paper's instructions state."""
    out: list[Section] = []
    for el in elements:
        if el.kind not in {"text", "heading"}:
            continue
        for m in _SECTION.finditer(el.text):
            body = m.group(2)
            if r := _RANGE.search(body):
                numbers = list(range(int(r.group(1)), int(r.group(2)) + 1))
            else:
                numbers = [int(n) for n in _LISTED.findall(body)]
            each = _EACH.findall(body)
            if numbers:
                out.append(
                    Section(
                        m.group(1).upper(),
                        numbers,
                        int(each[-1]) if each else None,
                        "internal choice" in body.lower(),
                        el,
                    )
                )
    return out


def _ref(q: Any, filename: str, value: str, context: str) -> dict[str, Any]:
    return {
        "document_id": q.document_id,
        "filename": filename,
        "page": q.page,
        "bbox": q.bbox or [0, 0, 0, 0],
        "element_id": q.element_ids[0] if q.element_ids else None,
        "value": value,
        "comparator": None,
        "raw": value,
        "context": context[:300],
        "source": "table",
    }


def _el_ref(el: DocumentElement, filename: str, value: str) -> dict[str, Any]:
    return {
        "document_id": str(el.document_id),
        "filename": filename,
        "page": el.page_no,
        "bbox": [el.x0, el.y0, el.x1, el.y1],
        "element_id": str(el.id),
        "value": value,
        "comparator": None,
        "raw": value,
        "context": el.text[:300],
        "source": "text",
    }


async def _papers(
    db: AsyncSession, workspace_id: uuid.UUID
) -> list[tuple[assessment.PaperMeta, list[assessment.Question], list[DocumentElement]]]:
    metas, bank = await assessment.question_bank(db, workspace_id, ground=False)
    by_doc: dict[str, list[assessment.Question]] = defaultdict(list)
    for q in bank:
        by_doc[q.document_id].append(q)
    out = []
    for meta in metas:
        qs = sorted(by_doc.get(meta.document_id, []), key=lambda q: q.number)
        if not qs:
            continue  # e.g. a marking scheme: its rows are answers, not questions
        els = list(
            (
                await db.scalars(
                    select(DocumentElement)
                    .where(DocumentElement.document_id == uuid.UUID(meta.document_id))
                    .order_by(DocumentElement.seq)
                )
            ).all()
        )
        out.append((meta, qs, els))
    return out


async def check(db: AsyncSession, workspace_id: uuid.UUID) -> PaperCheck:
    """Each question paper's stated marks against the marks printed beside its questions."""
    result = PaperCheck()
    for meta, qs, els in await _papers(db, workspace_id):
        by_no = {q.number: q for q in qs}
        sections = sections_of(els)
        for sec in sections:
            if sec.each is None:
                continue
            present = [by_no[n] for n in sec.numbers if n in by_no]
            if not present:
                continue
            result.checked += 1
            wrong = [q for q in present if q.marks != sec.each]
            if not wrong:
                result.agreed += 1
                continue
            q = wrong[0]
            result.findings.append(
                {
                    "kind": "arithmetic",
                    "metric_key": "section_marks",
                    "metric_label": f"Section {sec.name} marks",
                    "period": None,
                    "severity": abs((q.marks or 0) - sec.each) / max(sec.each, 1),
                    "summary": (
                        f"{meta.filename}: Section {sec.name} says each question carries {sec.each} mark"
                        f"{'s' if sec.each != 1 else ''}, but Q{q.number} is printed with {q.marks}."
                    ),
                    "facts": [
                        _ref(q, meta.filename, f"{q.marks} marks", f"Q{q.number}: {q.text}"),
                        _el_ref(sec.element, meta.filename, f"{sec.each} each"),
                    ],
                    "computed": {
                        "printed": str(q.marks),
                        "recomputed": str(sec.each),
                        "rows": "1",
                        "formula": f"Section {sec.name}: each question = {sec.each}",
                    },
                }
            )
        if meta.max_marks:
            # A candidate answers one question of an internal-choice section, so it counts once.
            choice = [s for s in sections if s.internal_choice and len(s.numbers) > 1]
            skip = {n for s in choice for n in s.numbers[1:]}
            total = sum(q.marks or 0 for q in qs if q.number not in skip)
            result.checked += 1
            if total == meta.max_marks:
                result.agreed += 1
                continue
            parts = " + ".join(str(q.marks) for q in qs if q.number not in skip)
            note = (
                f" (counting one question of each internal choice: {', '.join(s.name for s in choice)})"
                if choice
                else ""
            )
            result.findings.append(
                {
                    "kind": "arithmetic",
                    "metric_key": "paper_total",
                    "metric_label": "Maximum marks",
                    "period": None,
                    "severity": abs(total - meta.max_marks) / meta.max_marks,
                    "summary": (
                        f"{meta.filename}: Maximum Marks is printed as {meta.max_marks}, but the questions "
                        f"add up to {total}{note}."
                    ),
                    "facts": [_ref(qs[0], meta.filename, f"{meta.max_marks} marks", meta.title)],
                    "computed": {
                        "printed": str(meta.max_marks),
                        "recomputed": str(total),
                        "rows": str(len(qs) - len(skip)),
                        "formula": f"total = {parts}"
                        if len(parts) < 120
                        else "total of every question's marks",
                    },
                }
            )
    return result


async def stats(db: AsyncSession, workspace_id: uuid.UUID) -> list[dict[str, Any]]:
    """Each question paper broken down: marks by section, by Bloom level and by topic."""
    out = []
    for meta, qs, els in await _papers(db, workspace_id):
        sections = sections_of(els)
        section_of = {n: s.name for s in sections for n in s.numbers}
        skip = {n for s in sections if s.internal_choice and len(s.numbers) > 1 for n in s.numbers[1:]}
        by_section: Counter[str] = Counter()
        by_bloom: Counter[str] = Counter()
        by_topic: Counter[str] = Counter()
        for q in qs:
            m = q.marks or 0
            by_section[f"Section {section_of[q.number]}" if q.number in section_of else "Unsectioned"] += m
            by_bloom[q.bloom] += m
            by_topic[q.topic] += m
        out.append(
            {
                "document_id": meta.document_id,
                "filename": meta.filename,
                "title": meta.title,
                "minutes": meta.minutes,
                "max_marks": meta.max_marks,
                "questions": len(qs),
                "marks": sum(q.marks or 0 for q in qs),
                # What a candidate attempts: one question of each internal-choice section.
                "attempt_marks": sum(q.marks or 0 for q in qs if q.number not in skip),
                "by_section": dict(sorted(by_section.items())),
                "by_bloom": {lv: by_bloom[lv] for lv in assessment.BLOOM if by_bloom[lv]},
                "by_topic": dict(by_topic.most_common()),
            }
        )
    return out
