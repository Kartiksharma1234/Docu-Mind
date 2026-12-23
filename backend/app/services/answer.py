"""Answers without a language model: the sentences and table rows in the evidence that answer the question.

Nothing is generated. Each line of an answer is quoted from a passage (a table row is read against its
header, with the table's unit), and carries an [S#] marker for its source, so every answer is checkable
by construction. Three kinds of question are recognised:

- "question 2" / "Q.2": the numbered row itself, from every document that has one (the paper's question
  and the marking scheme's answer);
- "what is this paper about": an overview from the document's own title lines, time and marks, number
  of questions and sections;
- anything else: the best-matching sentences or rows. If none shares enough of the question's words,
  the answer is "not enough evidence" rather than a guess. Questions that ask whether figures agree
  also get Verify's finding, which is computed, not written.
"""

from __future__ import annotations

import math
import re
import uuid
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Chunk, Document, DocumentElement, Fact
from app.services import retrieval, verify
from app.services.facts import parse_period
from app.services.retrieval import Hit, tokenize

MAX_LINES = 3
MAX_PER_HIT = 2
_SPLIT = re.compile(r"(?<=[.!?;])\s+(?=[A-Z₹(\"“\d])")
_QUANTITY = re.compile(
    r"\b(how (much|many|long)|what (was|is|are|were)|rate|price|value|amount|cost|when|until|cap|days|marks"
    r"|ratio)\b",
    re.IGNORECASE,
)
_AGREE = re.compile(
    r"\b(agree|agrees|consistent|match|matches|contradict\w*|same|true|really|accurate|correct)\b", re.I
)
_NUMBER = re.compile(r"\d")
# Exam-paper lines ("5. Calculate … [5]") are questions, not answers, unless the user asks about questions.
_EXAM_LINE = re.compile(r"^\d{1,2}\.\s|\[\d{1,2}\]\s*$|^Q\d{1,2}( answer)?:")
_ABOUT_EXAMS = re.compile(r"\b(question|questions|marks?|exam|paper|test|answer)\b", re.IGNORECASE)
_WHOLE_QUESTION = re.compile(r"^(\d{1,2})\.\s(.*)\[(\d{1,2})\]$")
_MARKS = re.compile(r"\s*\[(\d{1,2})\]\s*$")
# "question 2", "Q.2", "Q2", "ques no 2", "question number 12"
_QNUM = re.compile(r"\b(?:q(?:uestion|ues|n)?s?)\.?\s*(?:no\.?|number|#)?\s*(\d{1,2})\b", re.IGNORECASE)
_OVERVIEW = re.compile(
    r"\b(about|overview|summar\w*|describe|contents?|conclu\w*|gist|kya hai|baare|bare)\b"
    r"|\bwhat (is|are) (this|these|the) (paper|document|file)s?\b",
    re.IGNORECASE,
)
_ROW_NO = re.compile(r"^(?:Q\.?\s*)?(\d{1,2})\.?$", re.IGNORECASE)
_MARK_CELL = re.compile(r"^\(?\d{1,2}(?:\.\d)?(?:\s*[+×x]\s*\d{1,2})*\)?$|^[½¼¾]$|^\d+\s?½$")


@dataclass(eq=False)
class Line:
    text: str
    hit: int
    score: float
    words: frozenset[str]


# ------------------------------------------------------------------ reading passages


def _row_line(cells: list[str], head: list[str] | None, unit: str) -> str | None:
    """One table row as a readable line. Numbered rows of question papers and marking schemes read as
    "Q2: … (1 mark)" / "Q2 answer: … (1 mark)"; other rows as "label: column value; …"."""
    filled = [c for c in cells if c.strip()]
    if not filled:
        return None
    num = _ROW_NO.match(cells[0].strip())
    if num and len(filled) >= 2:
        body_cells = [c for c in cells[1:] if c.strip()]
        marks = body_cells[-1] if len(body_cells) >= 2 and _MARK_CELL.match(body_cells[-1].strip()) else None
        body = " ".join(body_cells[:-1] if marks else body_cells)
        is_answer = bool(head and len(head) > 1 and re.search(r"answer|value point|solution", head[1], re.I))
        label = f"Q{num.group(1)} answer" if is_answer else f"Q{num.group(1)}"
        tail = f" ({marks} mark{'' if marks in {'1', '½', '(½)'} else 's'})" if marks else ""
        return f"{label}: {body}{tail}"
    if len(filled) == 1:
        return filled[0]  # a section title inside the table ("SECTION B")
    if head:
        pairs = [f"{h}: {c}" for h, c in zip(head[1:], cells[1:], strict=False) if c.strip() and h.strip()]
        if pairs:
            return f"{cells[0]}: " + "; ".join(pairs) + (f" ({unit})" if unit else "")
    return " · ".join(filled)


def _table_lines(rows: list[list[str]], unit: str) -> list[str]:
    """Rows read against the real header: the first row with two or more filled, unnumbered cells
    (above it there may be a title row like "SECTION A"). A table continued from an earlier page has
    no header; its numbered rows still read as questions."""
    head_at = next(
        (
            i
            for i, r in enumerate(rows[:3])
            if sum(bool(c.strip()) for c in r) >= 2 and not _ROW_NO.match(r[0].strip())
        ),
        None,
    )
    head = rows[head_at] if head_at is not None else None
    out = [r[0] for r in rows[: head_at or 0] if r and r[0].strip()]
    for r in rows[(head_at + 1) if head_at is not None else 0 :]:
        line = _row_line(r, head, unit)
        if line:
            out.append(line)
    return out


def lines_of(text: str, unit: str = "") -> list[str]:
    """A passage as quotable lines: prose split into sentences, each table row read against its header."""
    out: list[str] = []
    table: list[list[str]] = []
    for raw in [*text.split("\n"), ""]:
        if " | " in raw or raw.rstrip().endswith(" |"):
            table.append([c.strip() for c in raw.split("|")])
            continue
        if table:
            out.extend(_table_lines(table, unit))
            table = []
        if m := _WHOLE_QUESTION.match(raw.strip()):
            # A numbered exam question stays whole and reads like a table row: "Q5: … (5 marks)".
            n, body, marks = m.group(1), m.group(2).strip(), m.group(3)
            out.append(f"Q{n}: {body} ({marks} mark{'' if marks == '1' else 's'})")
        else:
            out.extend(s.strip() for s in _SPLIT.split(raw) if len(s.strip()) > 3)
    return out


async def _units(db: AsyncSession, hits: list[Hit]) -> dict[int, str]:
    """The unit of each hit's table(s), from the facts read out of them ("₹ crore")."""
    ids = {uuid.UUID(s.element_id) for h in hits for s in h.spans if s.kind == "table"}
    if not ids:
        return {}
    by_el: dict[str, str] = {}
    for f in (await db.scalars(select(Fact).where(Fact.element_id.in_(ids)))).all():
        if f.unit and f.unit not in {"%", "people"}:
            by_el.setdefault(str(f.element_id), f"₹ {f.unit}" if f.currency == "INR" else f.unit)
    return {
        i: next((by_el[s.element_id] for s in h.spans if s.element_id in by_el), "")
        for i, h in enumerate(hits)
    }


async def _workspace_chunks(
    db: AsyncSession, workspace_id: uuid.UUID, document_id: uuid.UUID | None = None
) -> list[tuple[Chunk, Document]]:
    stmt = (
        select(Chunk, Document)
        .join(Document, Document.id == Chunk.document_id)
        .where(Chunk.workspace_id == workspace_id, Document.status == "ready")
        .order_by(Document.created_at, Chunk.seq)
    )
    if document_id is not None:
        stmt = stmt.where(Chunk.document_id == document_id)
    rows = (await db.execute(stmt)).all()
    # Passages the Injection Shield quarantined are never quoted.
    return [(c, d) for c, d in rows if (c.risk or 0) < 0.6]


# ------------------------------------------------------------------ "question 2"


async def _question_lookup(db: AsyncSession, workspace_id: uuid.UUID, n: int) -> tuple[str, list[Hit]] | None:
    """Every document's row numbered `n`: the paper's question and the marking scheme's answer."""
    found: list[tuple[uuid.UUID, str]] = []
    for chunk, doc in await _workspace_chunks(db, workspace_id):
        if not re.search(rf"(^|\n|\| ?)(?:Q\.?\s*)?{n}\.? ?\||(^|\n){n}\. ", chunk.text):
            continue
        for line in lines_of(chunk.text):
            if re.match(rf"Q{n}( answer)?: ", line):
                label, _, rest = line.partition(": ")
                tagged = f"{label} ({doc.filename}): {rest}"
                if all(tagged != f for _, f in found):
                    found.append((chunk.id, tagged))
    if not found:
        return None
    found.sort(key=lambda item: " answer (" in item[1])  # the question first, then its answer
    hits = await retrieval.hits_for_chunks(db, list(dict.fromkeys(cid for cid, _ in found)))
    index = {h.chunk_id: i for i, h in enumerate(hits)}
    lines = [f"{line.rstrip('.')}. [S{index[cid] + 1}]" for cid, line in found[:4]]
    return "\n".join(lines), hits


# ------------------------------------------------------------------ "what is this paper about"


async def _overview(
    db: AsyncSession, workspace_id: uuid.UUID, question: str, hits: list[Hit]
) -> tuple[str, list[Hit]] | None:
    """What one document is: its title lines, time and marks, how many questions, and its sections."""
    docs = (
        await db.scalars(
            select(Document).where(Document.workspace_id == workspace_id, Document.status == "ready")
        )
    ).all()
    if not docs:
        return None
    low = question.lower()
    named = [
        d for d in docs if any(len(w) > 3 and w in low for w in re.split(r"[_\-. ]+", d.filename.lower()))
    ]
    doc = (
        named[0]
        if len(named) == 1
        else next((d for d in docs if hits and d.id == hits[0].document_id), None)
        or max(docs, key=lambda d: d.created_at)
    )
    chunks = await _workspace_chunks(db, workspace_id, doc.id)
    if not chunks:
        return None
    headings = (
        await db.scalars(
            select(DocumentElement.text)
            .where(
                DocumentElement.document_id == doc.id,
                DocumentElement.kind == "heading",
                DocumentElement.page_no == 1,
            )
            .order_by(DocumentElement.seq)
            .limit(7)
        )
    ).all()
    all_lines = [(c, line) for c, _ in chunks for line in lines_of(c.text)]
    questions = sorted({int(m.group(1)) for _, line in all_lines if (m := re.match(r"Q(\d{1,2}): ", line))})
    answers = sorted(
        {int(m.group(1)) for _, line in all_lines if (m := re.match(r"Q(\d{1,2}) answer: ", line))}
    )
    sections = [
        (c, line)
        for c, line in all_lines
        if re.search(r"section [a-e]\b.{0,80}\b(q\.|question|mark)", line, re.I)
    ]
    first = chunks[0][0]
    cite_ids = [first.id] + [c.id for c, _ in sections[:1] if c.id != first.id]
    hits_used = await retrieval.hits_for_chunks(db, cite_ids)
    index = {h.chunk_id: i + 1 for i, h in enumerate(hits_used)}
    pages = f"{doc.pages} page{'s' if doc.pages != 1 else ''}" if doc.pages else ""
    kind = doc.doc_type_guess or "document"
    out = [f"{doc.filename} is a {kind}{f' of {pages}' if pages else ''}."]
    title = " · ".join(h for h in headings if h.strip() and not re.fullmatch(r"date:?", h.strip(), re.I))
    if title:
        out.append(f"{title}. [S1]")
    elif first.text.strip():
        out.append(f"{lines_of(first.text)[0].rstrip('.')}. [S1]")
    if answers:
        out.append(
            f"It is a marking scheme: answers and value points for Q{answers[0]}–Q{answers[-1]} "
            f"({len(answers)} questions). [S1]"
        )
    elif questions:
        out.append(f"It has {len(questions)} numbered questions, Q{questions[0]}–Q{questions[-1]}. [S1]")
    for c, line in sections[:4]:
        out.append(f"{line.rstrip('.')}. [S{index.get(c.id, 1)}]")
    if len(docs) > 1:
        others = ", ".join(d.filename for d in docs if d.id != doc.id)
        out.append(f"Other documents in this archive: {others}. Ask about one by name, or use Compare.")
    return "\n".join(out), hits_used


# ------------------------------------------------------------------ everything else


async def compose(
    db: AsyncSession, workspace_id: uuid.UUID, question: str, hits: list[Hit]
) -> tuple[str | None, list[Hit]]:
    """The answer with [S#] markers and the passages they refer to; (None, hits) when nothing answers."""
    if qn := _QNUM.search(question):
        found = await _question_lookup(db, workspace_id, int(qn.group(1)))
        if found:
            return found
    if _OVERVIEW.search(question) and re.search(r"\b(paper|document|file|pdf|doc|this|it)\b", question, re.I):
        overview = await _overview(db, workspace_id, question, hits)
        if overview:
            return overview
    return await _best_lines(db, workspace_id, question, hits), hits


async def _best_lines(
    db: AsyncSession, workspace_id: uuid.UUID, question: str, hits: list[Hit]
) -> str | None:
    q_words, typed = retrieval.query_words(question)
    if not q_words or not hits:
        return None
    need = max(1, min(2, math.ceil(max(typed, 1) / 2)))
    asked_period = parse_period(question)
    about_exams = bool(_ABOUT_EXAMS.search(question))
    wants_number = bool(_QUANTITY.search(question))
    units = await _units(db, hits)
    candidates: list[Line] = []
    for i, h in enumerate(hits):
        # The passage as context: "From the Managing Director" over a sentence that doesn't repeat it.
        context = 0.06 * len(q_words & frozenset(tokenize(h.text)))
        for text in lines_of(h.text, units.get(i, "")):
            words = frozenset(tokenize(text))
            shared = len(q_words & words)
            if shared < need or len(words) < 3:
                continue
            letters = [c for c in text if c.isalpha()]
            if letters and sum(c.isupper() for c in letters) > 0.7 * len(letters):
                continue  # a running header or banner ("NILGIRI PACKAGING CO · QUOTATION")
            if _EXAM_LINE.search(text) and not about_exams:
                continue
            score = shared / math.sqrt(len(words) + 6) + 0.15 / (i + 1) + context
            if len(words) < 6:
                score *= 0.6  # a heading names the subject; the sentence under it answers
            if wants_number and _NUMBER.search(text):
                score += 0.25
            if asked_period:
                line_period = parse_period(text)
                score += 0.5 if line_period == asked_period else -0.3 if line_period else 0
            candidates.append(Line(_MARKS.sub(lambda m: f" ({m.group(1)} marks)", text), i, score, words))
    if not candidates:
        return None
    if not asked_period:
        # No year asked: the latest year's figures answer it ("what was revenue?" means this year's).
        periods = {c: parse_period(c.text) for c in candidates}
        latest = max((p for p in periods.values() if p), default=None)
        for c in candidates:
            if periods[c] and latest:
                c.score += 0.3 if periods[c] == latest else -0.2
    candidates.sort(key=lambda c: -c.score)
    chosen: list[Line] = []
    for c in candidates:
        if len(chosen) == MAX_LINES or c.score < 0.7 * candidates[0].score:
            break
        if sum(x.hit == c.hit for x in chosen) >= MAX_PER_HIT:
            continue
        if any(len(c.words & x.words) >= 0.8 * min(len(c.words), len(x.words)) for x in chosen):
            continue  # the same statement again (e.g. a running header, or v3 and v4 of one clause)
        chosen.append(c)
    out = [f"{c.text.rstrip('.;')}. [S{c.hit + 1}]" for c in chosen]
    if _AGREE.search(question):
        note = await _verify_note(db, workspace_id, hits, chosen)
        if note:
            out.append(note)
    return "\n".join(out)


async def _verify_note(
    db: AsyncSession, workspace_id: uuid.UUID, hits: list[Hit], chosen: list[Line]
) -> str | None:
    """Verify's computed verdict on the figures the answer quotes, if it found them in conflict."""
    docs = {str(hits[c.hit].document_id) for c in chosen}
    report = await verify.run(db, workspace_id)
    for f in report.findings:
        if f.kind == "contradiction" and docs & {x["document_id"] for x in f.facts}:
            marker = next(
                (
                    f" [S{c.hit + 1}]"
                    for c in chosen
                    if str(hits[c.hit].document_id) in {x["document_id"] for x in f.facts}
                ),
                "",
            )
            return f"Verify finds these don't agree: {f.summary}{marker}"
    return None
