"""FastAPI dependencies: database session and the authenticated user."""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AuthenticationError
from app.core.security import decode_token
from app.db.models import User
from app.db.session import session_scope
from app.services.auth import get_or_create_local_user

_bearer = HTTPBearer(auto_error=False)


get_db: Callable[[], AsyncIterator[AsyncSession]] = session_scope


DbSession = Annotated[AsyncSession, Depends(get_db)]


async def get_current_user(
    request: Request,
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> User:
    """Resolve the user from a Bearer access token (or the local user while sign-in is disabled).
    The user id is kept on `request.state` so per-user rate limits can key on it."""
    user = await _resolve_user(db, credentials)
    request.state.user_id = str(user.id)
    return user


async def _resolve_user(db: AsyncSession, credentials: HTTPAuthorizationCredentials | None) -> User:
    settings = get_settings()
    if settings.auth_disabled:
        return await get_or_create_local_user(
            db, email=settings.local_user_email, name=settings.local_user_name
        )
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise AuthenticationError()
    claims = decode_token(credentials.credentials, "access")
    user = await db.get(User, claims.sub)
    if user is None:
        raise AuthenticationError("Account no longer exists.")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]
