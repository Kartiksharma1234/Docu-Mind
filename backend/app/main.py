"""FastAPI application factory."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.health import router as health_router
from app.api.v1 import api_router
from app.core.config import get_settings
from app.core.errors import register_exception_handlers
from app.core.logging import configure_logging
from app.core.middleware import RequestContextMiddleware, SecurityMiddleware
from app.core.rate_limit import limiter
from app.db.session import get_engine
from app.workers.ingest import worker

logger = logging.getLogger("documind")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    logger.info("startup", extra={"fields": {"environment": settings.environment}})
    if settings.auth_disabled:
        logger.warning(
            "AUTH_DISABLED is on: sign-in is skipped and every request acts as the local user",
            extra={"fields": {"local_user": settings.local_user_email}},
        )
    if settings.ingest_worker_enabled:
        await worker.start()
    try:
        yield
    finally:
        await worker.stop()
        await get_engine().dispose()


def create_app() -> FastAPI:
    """Build the ASGI app with middleware, error handlers and routers."""
    settings = get_settings()
    configure_logging(settings.log_level)

    app = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        lifespan=lifespan,
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
    )
    app.state.limiter = limiter
    register_exception_handlers(app)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
        expose_headers=["X-Request-ID"],
    )
    # Multipart overhead on top of the largest allowed upload.
    app.add_middleware(SecurityMiddleware, max_body_bytes=(settings.max_upload_mb + 1) * 1024 * 1024)
    app.add_middleware(RequestContextMiddleware)

    app.include_router(health_router)
    app.include_router(api_router)
    return app


app = create_app()
