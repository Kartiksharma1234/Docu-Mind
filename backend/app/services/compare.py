"""Compare two documents clause by clause (deterministic; no model).

Units: numbered clauses ("7.1 …") with their continuation lines merged, headings, paragraphs, and
table rows. Units are aligned on *content*, not numbering, so a clause renumbered from 7.4 to 7.3
is reported as renumbered rather than as a deletion plus an addition. Changed units get a
word-level diff and a list of the numbers that changed ("thirty (30)" → "forty-five (45)").
"""

from __future__ import annotations

import difflib
import itertools
import re
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Document, DocumentElement

_CLAUSE = re.compile(r"^(?P<num>\d{1,2}(?:\.\d{1,2})*)\.?\s+")
_NUM_TOKEN = re.compile(r"\d[\d,]*(?:\.\d+)?")
_MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December"
_DATE = re.compile(rf"\b\d{{1,2}} (?:{_MONTHS}) \d{{4}}\b")
MATCH_THRESHOLD = 0.55  # below this, two units are different clauses, not one clause edited


@dataclass
class Unit:
    text: str
    number: str | None
    page: int
    boxes: list[tuple[float, float, float, float]]
    element_ids: list[str]
    kind: str

    @property
    def body(self) -> str:
        """Text without its clause number, for matching across renumbering."""
        return _CLAUSE.sub("", self.text, count=1) if self.number else self.text

    def ref(self) -> dict[str, Any]:
        b = self.boxes
        bbox = (
            [min(x[0] for x in b), min(x[1] for x in b), max(x[2] for x in b), max(x[3] for x in b)]
            if b
            else None
        )
        return {
            "text": self.text,
            "number": self.number,
            "page": self.page,
            "bbox": bbox,
            "element_ids": self.element_ids,
        }


@dataclass
class Change:
    kind: str  # modified | added | removed | renumbered
    a: Unit | None
    b: Unit | None
    similarity: float = 0.0
    diff: list[dict[str, str]] = field(default_factory=list)
    numbers: list[dict[str, str]] = field(default_factory=list)
    occurrences: int = 1


def _norm(t: str) -> str:
    return re.sub(r"\s+", " ", t.replace("–", "-").replace("—", "-")).strip()


def build_units(elements: list[DocumentElement]) -> list[Unit]:
    units: list[Unit] = []
    current: Unit | None = None

    def flush() -> None:
        nonlocal current
        if current and current.text.strip():
            units.append(current)
        current = None

    for e in elements:
        box = (e.x0, e.y0, e.x1, e.y1)
        if e.kind == "figure":
            continue
        if e.kind == "table":
            flush()
            rows = (e.data or {}).get("rows") or []
            for r in rows[1:]:
                text = " | ".join(c for c in r if c)
                if text:
                    units.append(Unit(_norm(text), None, e.page_no, [box], [str(e.id)], "table_row"))
            continue
        text = _norm(e.text)
        if not text or re.fullmatch(r"[\divx .·]+", text):  # page numbers and similar furniture
            continue
        m = _CLAUSE.match(text)
        if e.kind == "heading":
            flush()
            units.append(Unit(text, m.group("num") if m else None, e.page_no, [box], [str(e.id)], "heading"))
        elif m:
            flush()
            current = Unit(text, m.group("num"), e.page_no, [box], [str(e.id)], "clause")
        elif current is not None and current.kind == "clause" and e.page_no == current.page:
            current.text += " " + text  # continuation line of the open clause
            current.boxes.append(box)
            current.element_ids.append(str(e.id))
        else:
            flush()
            units.append(Unit(text, None, e.page_no, [box], [str(e.id)], "paragraph"))
    flush()
    return units


def word_diff(a: str, b: str) -> list[dict[str, str]]:
    aw, bw = a.split(" "), b.split(" ")
    out: list[dict[str, str]] = []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(a=aw, b=bw, autojunk=False).get_opcodes():
        if op == "equal":
            out.append({"op": "equal", "text": " ".join(aw[i1:i2])})
        else:
            if i2 > i1:
                out.append({"op": "delete", "text": " ".join(aw[i1:i2])})
            if j2 > j1:
                out.append({"op": "insert", "text": " ".join(bw[j1:j2])})
    return out


def number_changes(a: str, b: str) -> list[dict[str, str]]:
    """Dates and numbers that differ, paired in order of appearance within the changed spans."""
    out = []
    da, db = _DATE.findall(a), _DATE.findall(b)
    for x, y in zip(da, db, strict=False):
        if x != y:
            out.append({"from": x, "to": y})
    a, b = _DATE.sub("DATE", a), _DATE.sub("DATE", b)
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(
        a=a.split(" "), b=b.split(" "), autojunk=False
    ).get_opcodes():
        if op != "replace":
            continue
        na = _NUM_TOKEN.findall(" ".join(a.split(" ")[i1:i2]))
        nb = _NUM_TOKEN.findall(" ".join(b.split(" ")[j1:j2]))
        for x, y in zip(na, nb, strict=False):
            if x != y:
                out.append({"from": x, "to": y})
    return out


def _similarity(a: Unit, b: Unit) -> float:
    if a.kind != b.kind and {a.kind, b.kind} != {"clause", "paragraph"}:
        return 0.0
    return difflib.SequenceMatcher(a=a.body.split(" "), b=b.body.split(" "), autojunk=False).ratio()


def compare_units(a_units: list[Unit], b_units: list[Unit]) -> tuple[list[Change], int]:
    """Align two unit lists. Returns (changes, unchanged count)."""
    sm = difflib.SequenceMatcher(a=[u.body for u in a_units], b=[u.body for u in b_units], autojunk=False)
    changes: list[Change] = []
    unchanged = 0
    pending_a: list[Unit] = []
    pending_b: list[Unit] = []
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op == "equal":
            for ua, ub in zip(a_units[i1:i2], b_units[j1:j2], strict=True):
                if ua.number and ub.number and ua.number != ub.number:
                    changes.append(Change("renumbered", ua, ub, 1.0))
                else:
                    unchanged += 1
        else:
            pending_a.extend(a_units[i1:i2])
            pending_b.extend(b_units[j1:j2])

    # Pair leftovers greedily by similarity (catches edits and clauses that moved).
    pairs = sorted(
        ((_similarity(ua, ub), ia, ib) for ia, ua in enumerate(pending_a) for ib, ub in enumerate(pending_b)),
        reverse=True,
    )
    used_a: set[int] = set()
    used_b: set[int] = set()
    for score, ia, ib in pairs:
        if score < MATCH_THRESHOLD or ia in used_a or ib in used_b:
            continue
        used_a.add(ia)
        used_b.add(ib)
        ua, ub = pending_a[ia], pending_b[ib]
        if ua.body == ub.body:
            changes.append(Change("renumbered" if ua.number != ub.number else "moved", ua, ub, 1.0))
        else:
            changes.append(
                Change(
                    "modified",
                    ua,
                    ub,
                    round(score, 3),
                    word_diff(ua.body, ub.body),
                    number_changes(ua.body, ub.body),
                )
            )
    changes += [Change("removed", u, None) for i, u in enumerate(pending_a) if i not in used_a]
    changes += [Change("added", None, u) for i, u in enumerate(pending_b) if i not in used_b]

    def position(c: Change) -> tuple[int, float]:
        u = c.b or c.a
        assert u is not None  # noqa: S101
        return (u.page, u.boxes[0][1] if u.boxes else 0.0)

    changes.sort(key=lambda c: (c.b is None, *position(c)))
    # A running page header that changed ("VERSION 3" → "VERSION 4" on every page) is one change.
    unique: list[Change] = []
    seen: dict[tuple[str, str, str], Change] = {}
    for c in changes:
        sig = (c.kind, c.a.text if c.a else "", c.b.text if c.b else "")
        if sig in seen:
            seen[sig].occurrences += 1
            continue
        seen[sig] = c
        unique.append(c)
    return unique, unchanged


async def load_units(db: AsyncSession, doc: Document) -> list[Unit]:
    rows = (
        await db.scalars(
            select(DocumentElement).where(DocumentElement.document_id == doc.id).order_by(DocumentElement.seq)
        )
    ).all()
    return build_units(list(rows))


async def compare_documents(db: AsyncSession, a: Document, b: Document) -> dict[str, Any]:
    changes, unchanged = compare_units(await load_units(db, a), await load_units(db, b))
    counts = {
        k: sum(c.kind == k for c in changes) for k in ("modified", "added", "removed", "renumbered", "moved")
    }
    return {
        "a": {"document_id": str(a.id), "filename": a.filename},
        "b": {"document_id": str(b.id), "filename": b.filename},
        "counts": {**counts, "unchanged": unchanged},
        "changes": [
            {
                "kind": c.kind,
                "a": c.a.ref() if c.a else None,
                "b": c.b.ref() if c.b else None,
                "similarity": c.similarity,
                "diff": c.diff,
                "numbers": c.numbers,
                "occurrences": c.occurrences,
            }
            for c in changes
        ],
    }


_VERSION = re.compile(
    r"(?:[_\-\s]v(?:er(?:sion)?)?[_\-\s]?\d+|[_\-\s]\d{4}-\d{2}-\d{2}|[_\-\s](?:draft|final|signed))",
    re.IGNORECASE,
)


def version_pairs(docs: list[Document]) -> list[tuple[Document, Document]]:
    """Documents whose names differ only by a version marker (…_v3.pdf / …_v4.pdf), oldest first."""
    stems: dict[str, list[Document]] = {}
    for d in docs:
        stem = _VERSION.sub("", d.filename.rsplit(".", 1)[0]).lower()
        if stem != d.filename.rsplit(".", 1)[0].lower():
            stems.setdefault(stem, []).append(d)
    pairs: list[tuple[Document, Document]] = []
    for group in stems.values():
        group.sort(key=lambda d: d.filename)
        pairs.extend(itertools.pairwise(group))
    return pairs
