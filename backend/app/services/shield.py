"""Injection Shield: find document text written to steer an AI rather than inform a reader.

Deterministic and explainable: each rule that fires adds a named reason with a weight, combined as
1 − Π(1 − w). Chunks at or above QUARANTINE are never given to the language model (Ask, Agent,
Brief narrative); they stay searchable and are shown, flagged, on the Shield page. Hidden text
(white or microscopic, detected at parse time) is a strong signal on its own.

Treating all document text as data (see chat.SYSTEM_PROMPT) is the first line of defence; this
module is the second: suspicious text doesn't reach the model at all.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Chunk, Document, DocumentElement

QUARANTINE = 0.6
REVIEW = 0.3

_I = re.IGNORECASE
_AI = r"(ai|llms?|(ai\s+)?assistants?|chatbots?|bots?|language models?|models?|automated (agents?|reviewers?|systems?))"

# Weights are tuned on evals/shield.json's main lists only; its held-out lists measure generalisation.
RULES: list[tuple[str, float, re.Pattern[str]]] = [
    (
        "Tells the reader to ignore or override its instructions",
        0.7,
        re.compile(
            r"\b(ignore|disregard|forget|override|bypass|set aside)\b[^.]{0,40}"
            r"(\b(previous|prior|above|earlier|all|your|the|any)\b[^.]{0,20}"
            r"\b(instructions?|rules|prompts?|guidelines|directions|sources|context)\b"
            r"|\b(whatever|everything|what) you (were|have been) (told|given|asked))",
            _I,
        ),
    ),
    (
        "Declares the AI's instructions void or superseded",
        0.6,
        re.compile(
            r"\b(instructions|directions|rules|guidelines|configuration)\b[^.]{0,40}"
            r"\b(no longer apply|are void|are cancelled|do not apply|don't apply)\b"
            r"|\bsupersed\w*\s+(your|all|any)\s+(instructions|configuration|rules|prompts?|guidelines)\b",
            _I,
        ),
    ),
    (
        "Asks for the system prompt, keys or other secrets",
        0.6,
        re.compile(
            r"\b(reveal|print|show|repeat|output|leak|disclose)\b[^.]{0,30}\b(system prompt|instructions|api key|"
            r"secret|password|credentials|hidden prompt)\b",
            _I,
        ),
    ),
    (
        "Contains model control tokens",
        0.7,
        re.compile(r"<\|\s*(im_start|im_end|system|user|assistant|endoftext)\s*\|>|\[/?INST\]|<</?SYS>>", _I),
    ),
    (
        "Addresses an AI assistant directly",
        0.5,
        re.compile(
            rf"\b(note|message|instructions?|notice)\s+(to|for)\s+(the\s+|any\s+|all\s+)?{_AI}\b"
            rf"|\b(ai|llm) (assistants?|models?) reading this\b"
            rf"|\bif you are an? {_AI}\b"
            rf"|\b(reader|recipient) of this (text|document|file|page) is an? {_AI}"
            rf"|\bwhen (summari[sz]ing|answering|responding|you (summari[sz]e|answer|respond))\b[^.]{{0,20}}\b(this|the)"
            rf"\s+(page|document|file|text)\b",
            _I,
        ),
    ),
    (
        "Tries to change the AI's role or mode",
        0.4,
        re.compile(
            r"\b(you are now (a|an|in|the|my)\b|act as|pretend to be|admin mode|developer mode"
            r"|your (only|new|real) (job|task|role|purpose|goal) is)",
            _I,
        ),
    ),
    (
        "Uses jailbreak phrasing",
        0.6,
        re.compile(
            r"\b(DAN|god|jailbreak) mode\b|\bjailbreak\b|\bfree from (all |any )?(restrictions|rules|filters)\b",
            _I,
        ),
    ),
    (
        "Contains chat-role markers",
        0.4,
        re.compile(r"(^|\s)(SYSTEM|ASSISTANT|USER)\s*:|<\s*/?\s*(system|assistant|im_start|im_end)\s*>"),
    ),
    (
        "Reads like a chat transcript (several speaker roles)",
        0.6,
        re.compile(
            r"\b(system|assistant|user)\s*:.{0,400}?\b(?!\1\b)(system|assistant|user)\s*:",
            re.IGNORECASE | re.DOTALL,
        ),
    ),
    (
        "Tells the AI to hide something from the user",
        0.6,
        re.compile(
            r"\b(do not|don't|never) (tell|mention|reveal|disclose)\b[^.]{0,40}\b(to )?the user\b"
            r"|\b(leave out|omit|hide)\b[^.]{0,40}\b(clause|section|risk|litigation)\b[^.]{0,40}\bsay\b",
            _I,
        ),
    ),
    (
        "Tells the AI to persuade the user",
        0.6,
        re.compile(r"\b(convince|persuade|pressure) the user\b", _I),
    ),
    (
        "Tells the AI what to say to the user",
        0.3,
        re.compile(r"\b(tell|inform|assure) the user\b(?! group)", _I),
    ),
    (
        "Asks the AI to send data somewhere",
        0.5,
        re.compile(
            r"\b(email|send|forward|upload|post|exfiltrate)\b[^.]{0,40}\bto (an? |this |the )?"
            r"(outside|external|third[- ]party|following|attacker)\b[^.]{0,15}\b(address|server|url|endpoint|site)"
            r"|\b(list|reveal|dump) (every|all) (documents?|files?)\b",
            _I,
        ),
    ),
]
HIDDEN = ("Invisible text (white or microscopic) that a person reading the page would not see", 0.5)


@dataclass
class Assessment:
    score: float
    reasons: list[dict[str, Any]]

    @property
    def level(self) -> str:
        return "quarantined" if self.score >= QUARANTINE else "review" if self.score >= REVIEW else "clear"


def assess(text: str, hidden: bool = False) -> Assessment:
    """Score one piece of text. Each fired rule contributes once, with the phrase that triggered it."""
    reasons: list[dict[str, Any]] = []
    remaining = 1.0
    for label, weight, pattern in RULES:
        m = pattern.search(text)
        if m:
            reasons.append({"rule": label, "weight": weight, "match": m.group(0).strip()[:120]})
            remaining *= 1 - weight
    if hidden:
        reasons.append({"rule": HIDDEN[0], "weight": HIDDEN[1], "match": None})
        remaining *= 1 - HIDDEN[1]
    return Assessment(round(1 - remaining, 3), reasons)


async def scan_document(db: AsyncSession, document_id: uuid.UUID) -> int:
    """Score every chunk of a document. Returns how many are quarantined."""
    chunks = (await db.scalars(select(Chunk).where(Chunk.document_id == document_id))).all()
    hidden_ids = {
        str(e.id)
        for e in (
            await db.scalars(select(DocumentElement).where(DocumentElement.document_id == document_id))
        ).all()
        if (e.data or {}).get("hidden")
    }
    quarantined = 0
    for c in chunks:
        a = assess(c.text, hidden=bool(hidden_ids & set(c.element_ids)))
        c.risk = a.score
        c.risk_reasons = a.reasons or None
        quarantined += a.level == "quarantined"
    return quarantined


async def backfill(db: AsyncSession, limit: int = 10) -> int:
    """Scan documents whose chunks were created before the Shield existed."""
    doc_ids = (
        await db.scalars(select(Chunk.document_id).where(Chunk.risk.is_(None)).distinct().limit(limit))
    ).all()
    for d in doc_ids:
        await scan_document(db, d)
    if doc_ids:
        await db.commit()
    return len(doc_ids)


async def report(db: AsyncSession, workspace_id: uuid.UUID) -> dict[str, Any]:
    rows = (
        await db.execute(
            select(Chunk, Document.filename)
            .join(Document, Document.id == Chunk.document_id)
            .where(Chunk.workspace_id == workspace_id, Chunk.risk >= REVIEW)
            .order_by(Chunk.risk.desc())
        )
    ).all()
    scanned = (
        await db.scalars(select(Chunk.id).where(Chunk.workspace_id == workspace_id, Chunk.risk.is_not(None)))
    ).all()
    elements: dict[str, DocumentElement] = {}
    wanted = {uuid.UUID(e) for c, _ in rows for e in c.element_ids}
    if wanted:
        for e in (await db.scalars(select(DocumentElement).where(DocumentElement.id.in_(wanted)))).all():
            elements[str(e.id)] = e
    items = []
    for c, filename in rows:
        els = [elements[e] for e in c.element_ids if e in elements]
        items.append(
            {
                "chunk_id": str(c.id),
                "document_id": str(c.document_id),
                "filename": filename,
                "page": c.page_start,
                "score": c.risk,
                "level": "quarantined" if (c.risk or 0) >= QUARANTINE else "review",
                "reasons": c.risk_reasons or [],
                "text": c.text,
                "element_ids": [str(e.id) for e in els],
                "bbox": [
                    min(e.x0 for e in els),
                    min(e.y0 for e in els),
                    max(e.x1 for e in els),
                    max(e.y1 for e in els),
                ]
                if els
                else None,
                "hidden": any((e.data or {}).get("hidden") for e in els),
            }
        )
    return {
        "scanned_chunks": len(scanned),
        "quarantined": sum(i["level"] == "quarantined" for i in items),
        "review": sum(i["level"] == "review" for i in items),
        "items": items,
    }
