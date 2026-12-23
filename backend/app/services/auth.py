"""Account service: registration, credential checks, and refresh-token rotation with reuse detection.

Every refresh token belongs to a *family* started at login. Rotating a token revokes it and issues
a successor in the same family. Presenting an already-revoked token means it was stolen or replayed,
so the whole family is revoked and the user must sign in again.
"""

from __future__ import annotations

import secrets
import uuid
from dataclasses import dataclass

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AuthenticationError, ConflictError
from app.core.security import (
    IssuedToken,
    create_access_token,
    create_refresh_token,
    decode_token,
    dummy_password_hash,
    hash_password,
    verify_password,
)
from app.db.base import as_utc, utcnow
from app.db.models import RefreshToken, User, Workspace

DEFAULT_WORKSPACE_NAME = "My Archive"


@dataclass(frozen=True)
class SessionTokens:
    user: User
    access: IssuedToken
    refresh: IssuedToken


async def register_user(db: AsyncSession, *, email: str, name: str, password: str) -> User:
    """Create a user plus their default workspace. Raises `ConflictError` if the email is taken."""
    existing = await db.scalar(select(User.id).where(User.email == email))
    if existing is not None:
        raise ConflictError("An account with this email already exists.", code="email_taken")
    user = User(email=email, name=name, password_hash=hash_password(password))
    db.add(user)
    await db.flush()
    db.add(Workspace(owner_id=user.id, name=DEFAULT_WORKSPACE_NAME))
    await db.commit()
    return user


async def get_or_create_local_user(db: AsyncSession, *, email: str, name: str) -> User:
    """The single user every request acts as while sign-in is disabled (development only).

    Its password is random and never stored anywhere, so the account can't be signed into
    once sign-in is switched back on.
    """
    user = await db.scalar(select(User).where(User.email == email))
    if user is not None:
        return user
    try:
        return await register_user(db, email=email, name=name, password=secrets.token_urlsafe(24)[:32])
    except (ConflictError, IntegrityError):
        # Two first requests raced to create it; use the winner's row.
        await db.rollback()
        existing = await db.scalar(select(User).where(User.email == email))
        if existing is None:
            raise
        return existing


async def authenticate(db: AsyncSession, *, email: str, password: str) -> User:
    """Return the user for valid credentials; otherwise raise a deliberately vague error."""
    user = await db.scalar(select(User).where(User.email == email))
    if user is None:
        verify_password(password, dummy_password_hash())  # equalise timing
        raise AuthenticationError("Email or password is incorrect.", code="invalid_credentials")
    if not verify_password(password, user.password_hash):
        raise AuthenticationError("Email or password is incorrect.", code="invalid_credentials")
    return user


async def start_session(db: AsyncSession, user: User) -> SessionTokens:
    """Issue an access token and the first refresh token of a new family."""
    tokens = await _issue(db, user, family_id=uuid.uuid4())
    await db.commit()
    return tokens


async def rotate_session(db: AsyncSession, raw_refresh_token: str) -> SessionTokens:
    """Exchange a valid refresh token for a fresh pair, revoking the old one."""
    claims = decode_token(raw_refresh_token, "refresh")
    record = await db.get(RefreshToken, claims.jti)
    if record is None or record.user_id != claims.sub:
        raise AuthenticationError("Session not recognised.")
    if record.revoked_at is not None:
        await _revoke_family(db, record.family_id)
        await db.commit()
        raise AuthenticationError("Session was already used. Please sign in again.", code="token_reused")
    if as_utc(record.expires_at) <= utcnow():
        raise AuthenticationError("Session expired.", code="token_expired")

    user = await db.get(User, record.user_id)
    if user is None:
        raise AuthenticationError("Session not recognised.")
    record.revoked_at = utcnow()
    tokens = await _issue(db, user, family_id=record.family_id)
    await db.commit()
    return tokens


async def end_session(db: AsyncSession, raw_refresh_token: str | None) -> None:
    """Revoke the token family behind a refresh token. Invalid tokens are ignored (logout is idempotent)."""
    if not raw_refresh_token:
        return
    try:
        claims = decode_token(raw_refresh_token, "refresh")
    except AuthenticationError:
        return
    record = await db.get(RefreshToken, claims.jti)
    if record is not None:
        await _revoke_family(db, record.family_id)
        await db.commit()


async def _issue(db: AsyncSession, user: User, *, family_id: uuid.UUID) -> SessionTokens:
    refresh = create_refresh_token(user.id, family_id)
    db.add(RefreshToken(id=refresh.jti, user_id=user.id, family_id=family_id, expires_at=refresh.expires_at))
    await db.flush()
    return SessionTokens(user=user, access=create_access_token(user.id), refresh=refresh)


async def _revoke_family(db: AsyncSession, family_id: uuid.UUID) -> None:
    await db.execute(
        update(RefreshToken)
        .where(RefreshToken.family_id == family_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )
