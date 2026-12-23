"""Hybrid retrieval over a workspace's chunks: BM25 keywords + embedding similarity, fused by rank.

Keyword search catches exact figures and terms ("₹550", "clause 7.1"); embeddings catch paraphrase
("how much did sales grow"). Reciprocal-rank fusion combines them without tuning score scales.
Every hit is returned with the located elements behind it (document, page, bbox).
"""

from __future__ import annotations

import asyncio
import logging
import math
import re
import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass, field

import numpy as np
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Chunk, Document, DocumentElement
from app.services import embeddings
from app.services.shield import QUARANTINE

logger = logging.getLogger("documind.retrieval")

RRF_K = 60
# A hit counts as evidence only if it shares a meaningful keyword with the question, or is
# semantically close. Below both, the honest answer is "not in your documents".
MIN_COSINE = 0.62
MIN_SHARED_WORDS = 2  # half the question's words, capped at two: one stray word is coincidence
SUPPORT_COSINE = 0.5  # a partial keyword match also counts when the meaning is this close

_STOP = {
    "a",
    "an",
    "the",
    "of",
    "and",
    "or",
    "to",
    "in",
    "on",
    "for",
    "with",
    "by",
    "at",
    "from",
    "is",
    "are",
    "was",
    "were",
    "be",
    "been",
    "this",
    "that",
    "these",
    "those",
    "it",
    "its",
    "as",
    "what",
    "which",
    "who",
    "whom",
    "how",
    "why",
    "when",
    "where",
    "does",
    "do",
    "did",
    "can",
    "could",
    "should",
    "would",
    "will",
    "shall",
    "may",
    "might",
    "than",
    "then",
    "there",
    "their",
    "our",
    "your",
    "my",
    "me",
    "we",
    "you",
    "i",
    "he",
    "she",
    "they",
    "them",
    "about",
    "into",
    "over",
    "under",
    "any",
    "all",
    "some",
    "more",
    "most",
    "much",
    "many",
    "tell",
    "show",
    "give",
    "list",
    "please",
    "document",
    "documents",
}
_TOKEN = re.compile(r"\d+(?:[.,]\d+)*|[a-z]+(?:'[a-z]+)?", re.IGNORECASE)


# Words that carry no subject in a question, and abbreviations people use for what documents spell out.
GENERIC = {
    "say",
    "said",
    "agree",
    "consistent",
    "match",
    "true",
    "really",
    "accurate",
    "correct",
    "face",
    "mention",
    "explain",
    "describe",
    "state",
    "check",
    "verify",
    "document",
    "about",
    "regarding",
}
EXPAND = {
    "md": {"managing", "director"},
    "ceo": {"chief", "executive"},
    "cfo": {"chief", "financial"},
    "capex": {"capital", "expenditure"},
    "pbt": {"profit", "before", "tax"},
    "pat": {"profit", "after", "tax"},
    "exam": {"paper"},
    "salary": {"employee", "benefit"},
    "staff": {"employee"},
    "headcount": {"employee"},
}
_TIME_WORDS = {"time", "allowed", "minute", "hour", "month", "year", "day", "term", "period", "duration"}


def query_words(question: str) -> tuple[set[str], int]:
    """The words a passage should share with the question, and how many of them the user typed
    (expansions add ways to match; only typed words set how many must match)."""
    words = {t for t in tokenize(question) if not t[0].isdigit()} - GENERIC
    typed = len(words)
    for w in list(words):
        words |= EXPAND.get(w, set())
    if re.search(r"\bp\s?&\s?l\b|\bpnl\b", question, re.IGNORECASE):
        words |= {"profit", "loss", "statement"}
        typed += 1
    if re.search(r"\bhow long\b|\bduration\b", question, re.IGNORECASE):
        words |= _TIME_WORDS
    return words, typed


def tokenize(text: str) -> list[str]:
    out = []
    for raw in _TOKEN.findall(text.lower()):
        tok = raw.replace(",", "")
        if tok in _STOP or (len(tok) == 1 and not tok.isdigit()):
            continue
        # Light stemming so "revenues"/"revenue", "payments"/"payment" meet.
        if len(tok) > 4 and tok.endswith("s") and not tok.endswith("ss") and not tok[0].isdigit():
            tok = tok[:-1]
        out.append(tok)
    return out


@dataclass
class Span:
    """One located element backing a hit."""

    element_id: str
    page: int
    bbox: tuple[float, float, float, float]
    kind: str


@dataclass
class Hit:
    chunk_id: uuid.UUID
    document_id: uuid.UUID
    filename: str
    page_start: int
    page_end: int
    text: str
    score: float
    keyword_score: float
    cosine: float | None
    spans: list[Span] = field(default_factory=list)

    @property
    def primary_page(self) -> int:
        return self.spans[0].page if self.spans else self.page_start


def _bm25(query: list[str], docs: list[list[str]], k1: float = 1.5, b: float = 0.75) -> list[float]:
    n = len(docs)
    if not n or not query:
        return [0.0] * n
    avgdl = sum(len(d) for d in docs) / n or 1.0
    df: Counter[str] = Counter()
    for d in docs:
        df.update(set(d))
    scores = []
    for d in docs:
        tf = Counter(d)
        s = 0.0
        for q in set(query):
            if q not in tf:
                continue
            idf = math.log(1 + (n - df[q] + 0.5) / (df[q] + 0.5))
            s += idf * tf[q] * (k1 + 1) / (tf[q] + k1 * (1 - b + b * len(d) / avgdl))
        scores.append(s)
    return scores


async def search(
    db: AsyncSession,
    workspace_id: uuid.UUID,
    query: str,
    *,
    k: int = 6,
    document_ids: list[uuid.UUID] | None = None,
    withheld: list[Hit] | None = None,
) -> list[Hit]:
    """Top-k evidence for `query` in a workspace (already ownership-checked by the caller).

    Chunks the Injection Shield quarantined are never returned as evidence; if `withheld` is given,
    the ones that would have ranked are appended to it so callers can say something was held back.
    """
    stmt = (
        select(Chunk, Document.filename)
        .join(Document, Document.id == Chunk.document_id)
        .where(Chunk.workspace_id == workspace_id, Document.status == "ready")
        # A stable order, so equal scores rank the same way on every run (sorted() keeps ties in place).
        .order_by(Document.filename, Document.created_at, Chunk.seq)
    )
    if document_ids:
        stmt = stmt.where(Chunk.document_id.in_(document_ids))
    rows = (await db.execute(stmt)).all()
    if not rows:
        return []
    chunks = [r[0] for r in rows]
    names = {r[0].id: r[1] for r in rows}

    q_tokens = tokenize(query)
    doc_tokens = [tokenize(c.text) for c in chunks]
    kw = _bm25(q_tokens, doc_tokens)
    # Sharing only a number (a year, a page) is not evidence, and neither is one stray word ("boiling
    # point of mercury" vs "the client's point of view"): a keyword match must share two of the
    # question's words, or have the embedding agree (SUPPORT_COSINE) that it's about the same thing.
    q_words, typed = query_words(query)
    need = max(1, min(MIN_SHARED_WORDS, math.ceil(max(typed, 1) / 2)))
    shared = [len(q_words & set(d)) for d in doc_tokens]

    cos: list[float | None] = [None] * len(chunks)
    with_vec = [i for i, c in enumerate(chunks) if c.embedding]
    if embeddings.enabled() and with_vec:
        try:
            qv = await asyncio.to_thread(embeddings.embed_query, query)
            mat = np.stack([embeddings.from_bytes(chunks[i].embedding) for i in with_vec])  # type: ignore[arg-type]
            for i, s in zip(with_vec, (mat @ qv).tolist(), strict=True):
                cos[i] = float(s)
        except Exception:
            logger.exception("vector search failed; falling back to keywords only")

    def ranks(values: list[float | None]) -> dict[int, int]:
        order = sorted((i for i, v in enumerate(values) if v is not None and v > 0), key=lambda i: -values[i])  # type: ignore[operator]
        return {i: r for r, i in enumerate(order)}

    kw_rank = ranks(list(kw))
    vec_rank = ranks(cos)
    fused: dict[int, float] = defaultdict(float)
    for i, r in kw_rank.items():
        fused[i] += 1 / (RRF_K + r)
    for i, r in vec_rank.items():
        fused[i] += 1 / (RRF_K + r)

    quarantined = {i for i, c in enumerate(chunks) if (c.risk or 0) >= QUARANTINE}
    relevant = [
        i
        for i in fused
        if (cos[i] is not None and cos[i] >= MIN_COSINE)  # type: ignore[operator]
        or (kw[i] > 0 and shared[i] >= need)
        or (kw[i] > 0 and shared[i] and cos[i] is not None and cos[i] >= SUPPORT_COSINE)  # type: ignore[operator]
    ]
    ranked = sorted(relevant, key=lambda i: -fused[i])
    top = [i for i in ranked if i not in quarantined][:k]
    held = [i for i in ranked[: k + len(quarantined)] if i in quarantined]
    hits = [
        Hit(
            chunk_id=chunks[i].id,
            document_id=chunks[i].document_id,
            filename=names[chunks[i].id],
            page_start=chunks[i].page_start,
            page_end=chunks[i].page_end,
            text=chunks[i].text,
            score=round(fused[i], 6),
            keyword_score=round(kw[i], 4),
            cosine=None if cos[i] is None else round(cos[i], 4),  # type: ignore[arg-type]
        )
        for i in top
    ]
    await _attach_spans(db, hits, {chunks[i].id: chunks[i].element_ids for i in top})
    if withheld is not None:
        withheld.extend(
            Hit(
                chunks[i].id,
                chunks[i].document_id,
                names[chunks[i].id],
                chunks[i].page_start,
                chunks[i].page_end,
                chunks[i].text,
                round(fused[i], 6),
                round(kw[i], 4),
                None,
            )
            for i in held
        )
    return hits


async def hits_for_chunks(db: AsyncSession, chunk_ids: list[uuid.UUID]) -> list[Hit]:
    """Specific passages as citable hits (in the given order), e.g. a numbered question found by lookup."""
    if not chunk_ids:
        return []
    rows = {
        c.id: (c, name)
        for c, name in (
            await db.execute(
                select(Chunk, Document.filename)
                .join(Document, Document.id == Chunk.document_id)
                .where(Chunk.id.in_(chunk_ids))
            )
        ).all()
    }
    hits = [
        Hit(c.id, c.document_id, name, c.page_start, c.page_end, c.text, 1.0, 0.0, None)
        for cid in chunk_ids
        if cid in rows
        for c, name in [rows[cid]]
    ]
    await _attach_spans(db, hits, {cid: rows[cid][0].element_ids for cid in chunk_ids if cid in rows})
    return hits


async def _attach_spans(db: AsyncSession, hits: list[Hit], element_ids: dict[uuid.UUID, list[str]]) -> None:
    wanted = {uuid.UUID(e) for ids in element_ids.values() for e in ids}
    if not wanted:
        return
    rows = (await db.scalars(select(DocumentElement).where(DocumentElement.id.in_(wanted)))).all()
    by_id = {str(e.id): e for e in rows}
    for hit in hits:
        for eid in element_ids[hit.chunk_id]:
            e = by_id.get(eid)
            if e is not None:
                hit.spans.append(Span(eid, e.page_no, (e.x0, e.y0, e.x1, e.y1), e.kind))
