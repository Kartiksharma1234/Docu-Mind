"""In-process ingestion worker: one asyncio task that drains the queue.

The queue is the `documents` table itself, so nothing is lost on restart. Uploads call `wake()` so a
new file starts parsing immediately instead of on the next poll.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging

from app.core.config import get_settings
from app.db.session import get_session_factory
from app.services import captions, embeddings, ingestion, shield

logger = logging.getLogger("documind.worker")


class IngestWorker:
    def __init__(self) -> None:
        self._task: asyncio.Task[None] | None = None
        self._wake = asyncio.Event()

    def wake(self) -> None:
        self._wake.set()

    async def start(self) -> None:
        async with get_session_factory()() as db:
            n = await ingestion.requeue_interrupted(db)
        if n:
            logger.info("requeued interrupted documents", extra={"fields": {"count": n}})
        self._task = asyncio.create_task(self._run(), name="ingest-worker")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task

    async def _run(self) -> None:
        poll = get_settings().ingest_poll_seconds
        while True:
            try:
                async with get_session_factory()() as db:
                    doc_id = await ingestion.claim_next(db)
                    if doc_id is not None:
                        await ingestion.ingest_document(db, doc_id)
                        continue
                    # Idle: give vectors to any chunks that don't have one yet.
                    if await embeddings.backfill(db):
                        continue
                    if await ingestion.backfill_facts(db):
                        continue
                    if await shield.backfill(db):
                        continue
                    if await captions.caption_pending(db):
                        continue
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("ingest worker iteration failed")
            self._wake.clear()
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(self._wake.wait(), timeout=poll)


worker = IngestWorker()
