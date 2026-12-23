"""Password hashing (bcrypt) and JWT issuing/validation for access and refresh tokens."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from typing import Literal

import bcrypt
import jwt

from app.core.config import get_settings
from app.core.errors import AuthenticationError

TokenType = Literal["access", "refresh"]


def hash_password(password: str) -> str:
    """Hash a password with bcrypt using the configured work factor."""
    rounds = get_settings().bcrypt_rounds
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=rounds)).decode("ascii")


def verify_password(password: str, password_hash: str) -> bool:
    """Constant-time check of a password against a bcrypt hash; malformed input returns False."""
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("ascii"))
    except ValueError:
        return False


@lru_cache
def dummy_password_hash() -> str:
    """A throwaway hash used to equalise login timing when the email does not exist."""
    return hash_password(uuid.uuid4().hex)


@dataclass(frozen=True)
class IssuedToken:
    token: str
    jti: uuid.UUID
    expires_at: datetime


@dataclass(frozen=True)
class TokenClaims:
    sub: uuid.UUID
    jti: uuid.UUID
    type: TokenType
    family: uuid.UUID | None
    expires_at: datetime


def _encode(
    user_id: uuid.UUID, token_type: TokenType, ttl: timedelta, family: uuid.UUID | None
) -> IssuedToken:
    settings = get_settings()
    now = datetime.now(UTC)
    jti = uuid.uuid4()
    expires_at = now + ttl
    claims: dict[str, object] = {
        "sub": str(user_id),
        "jti": str(jti),
        "type": token_type,
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }
    if family is not None:
        claims["fam"] = str(family)
    token = jwt.encode(claims, settings.jwt_secret.get_secret_value(), algorithm=settings.jwt_algorithm)
    return IssuedToken(token=token, jti=jti, expires_at=expires_at)


def create_access_token(user_id: uuid.UUID) -> IssuedToken:
    """Issue a short-lived access token."""
    ttl = timedelta(minutes=get_settings().access_token_ttl_minutes)
    return _encode(user_id, "access", ttl, None)


def create_refresh_token(user_id: uuid.UUID, family: uuid.UUID) -> IssuedToken:
    """Issue a long-lived refresh token belonging to a rotation family."""
    ttl = timedelta(days=get_settings().refresh_token_ttl_days)
    return _encode(user_id, "refresh", ttl, family)


def decode_token(token: str, expected_type: TokenType) -> TokenClaims:
    """Validate signature, expiry and type; raise `AuthenticationError` on any problem."""
    settings = get_settings()
    try:
        raw = jwt.decode(
            token,
            settings.jwt_secret.get_secret_value(),
            algorithms=[settings.jwt_algorithm],
            options={"require": ["sub", "jti", "exp", "type"]},
        )
        if raw["type"] != expected_type:
            raise AuthenticationError("Wrong token type.")
        return TokenClaims(
            sub=uuid.UUID(raw["sub"]),
            jti=uuid.UUID(raw["jti"]),
            type=raw["type"],
            family=uuid.UUID(raw["fam"]) if "fam" in raw else None,
            expires_at=datetime.fromtimestamp(raw["exp"], tz=UTC),
        )
    except jwt.ExpiredSignatureError as exc:
        raise AuthenticationError("Session expired.", code="token_expired") from exc
    except (jwt.InvalidTokenError, ValueError, KeyError) as exc:
        raise AuthenticationError("Invalid token.") from exc
