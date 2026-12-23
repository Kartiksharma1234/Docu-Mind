"""Figure captions, read from the page (no language model).

Every figure found at parse time starts as `caption_status: "pending"`. In the background, each is
matched with the caption printed next to it: a text line just below (or above) the figure that starts
"Figure", "Fig.", "Chart", "Exhibit", "Graph", "Diagram" or "Table". Found: `caption_status: "printed"`
and `data.caption` holds that text (it is already searchable as page text). Not found: "none".
Nothing is invented: a figure without a printed caption is said to have none.
"""

from __future__ import annotations

import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.db.models import Document, DocumentElement

CAPTION = re.compile(
    r"^(fig(ure)?\.?|chart|exhibit|graph|diagram|table|plate|image)\s*[\dA-Z]", re.IGNORECASE
)
BELOW_PT = 48  # how far under a figure its caption may sit
ABOVE_PT = 36


def find_caption(figure: DocumentElement, page_text: list[DocumentElement]) -> str | None:
    """The printed caption nearest the figure: below it first (the usual place), then above."""
    best: tuple[float, str] | None = None
    for el in page_text:
        text = el.text.strip()
        if not CAPTION.match(text):
            continue
        overlaps = min(el.x1, figure.x1) - max(el.x0, figure.x0) > 0
        if not overlaps:
            continue
        gap_below = el.y0 - figure.y1
        gap_above = figure.y0 - el.y1
        if 0 <= gap_below <= BELOW_PT:
            dist = gap_below
        elif 0 <= gap_above <= ABOVE_PT:
            dist = gap_above + BELOW_PT  # prefer a caption below
        else:
            continue
        if best is None or dist < best[0]:
            best = (dist, text[:600])
    return best[1] if best else None


def _set(el: DocumentElement, **values: Any) -> None:
    el.data = {**(el.data or {}), **values}
    flag_modified(el, "data")


async def caption_pending(db: AsyncSession, limit: int = 50) -> int:
    """Settle up to `limit` pending figures. Returns how many were settled."""
    rows = (
        await db.execute(
            select(DocumentElement, Document)
            .join(Document, Document.id == DocumentElement.document_id)
            .where(DocumentElement.kind == "figure", Document.status == "ready")
            .order_by(Document.created_at, DocumentElement.seq)
        )
    ).all()
    pending = [e for e, _ in rows if (e.data or {}).get("caption_status") == "pending"][:limit]
    for fig in pending:
        page_text = (
            await db.scalars(
                select(DocumentElement).where(
                    DocumentElement.document_id == fig.document_id,
                    DocumentElement.page_no == fig.page_no,
                    DocumentElement.kind.in_(["text", "heading"]),
                )
            )
        ).all()
        caption = find_caption(fig, list(page_text))
        if caption:
            _set(fig, caption_status="printed", caption=caption)
        else:
            _set(fig, caption_status="none")
    if pending:
        await db.commit()
    return len(pending)
