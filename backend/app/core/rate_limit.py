"""Shared slowapi limiter (memory storage locally, Redis under docker compose).

Credential routes are limited per client address. Expensive routes are limited per signed-in user:
the auth dependency runs before the limiter and records the user on `request.state`, so the key can't
be dodged by changing address, and one busy user doesn't throttle everyone behind the same proxy.
"""

from __future__ import annotations

from slowapi import Limiter
from slowapi.util import get_remote_address
from starlette.requests import Request

from app.core.config import get_settings

_settings = get_settings()


def user_or_address(request: Request) -> str:
    user_id = getattr(request.state, "user_id", None)
    return f"user:{user_id}" if user_id else f"ip:{get_remote_address(request)}"


limiter = Limiter(
    key_func=get_remote_address,
    storage_uri=_settings.rate_limit_storage_uri,
    enabled=_settings.rate_limit_enabled,
)


def auth_limit() -> str:
    """Rate limit applied to credential endpoints."""
    return get_settings().auth_rate_limit


def ai_limit() -> str:
    """Routes that call the language model (Ask, Agent, question drafting)."""
    return get_settings().ai_rate_limit


def heavy_limit() -> str:
    """Routes that do heavy local work (uploads, demo load, paper building, Shield rescans)."""
    return get_settings().heavy_rate_limit
