"""Figure captions come from the page: the caption printed beside a figure, or none. Nothing is invented."""

from __future__ import annotations

import uuid

import httpx
from sqlalchemy import select

from app.db.models import DocumentElement
from app.db.session import get_session_factory
from app.services import captions
from tests.conftest import Register
from tests.test_phase6 import _ingest, _ws


def _el(kind: str, text: str, box: tuple[float, float, float, float]) -> DocumentElement:
    return DocumentElement(kind=kind, text=text, x0=box[0], y0=box[1], x1=box[2], y1=box[3], page_no=1, seq=0)


def test_the_printed_caption_nearest_below_wins() -> None:
    fig = _el("figure", "", (100, 100, 400, 300))
    page = [
        _el("text", "Figure 3: Revenue by segment, FY2024-25", (100, 310, 400, 322)),  # just below
        _el("text", "Figure 9: something far away", (100, 600, 400, 612)),
        _el("text", "Revenue grew in every segment.", (100, 80, 400, 92)),  # above, but not a caption
    ]
    assert captions.find_caption(fig, page) == "Figure 3: Revenue by segment, FY2024-25"
    above = [_el("text", "Chart 2 · Headcount", (100, 70, 400, 90))]
    assert captions.find_caption(fig, above) == "Chart 2 · Headcount"
    beside = [_el("text", "Figure 4: off to the side", (500, 310, 700, 322))]  # doesn't overlap horizontally
    assert captions.find_caption(fig, beside) is None


async def test_a_figure_without_a_printed_caption_is_said_to_have_none(
    client: httpx.AsyncClient, register: Register
) -> None:
    token = (await register())["access_token"]
    ws = await _ws(client, token)
    doc = await _ingest(client, token, ws, "kestrel_invoice_scanned.pdf")
    async with get_session_factory()() as db:
        assert await captions.caption_pending(db) == 1
        assert await captions.caption_pending(db) == 0  # settled once
        fig = await db.scalar(
            select(DocumentElement).where(
                DocumentElement.document_id == uuid.UUID(doc), DocumentElement.kind == "figure"
            )
        )
    assert fig is not None and fig.data is not None and fig.data["caption_status"] == "none"
    assert fig.text == ""
