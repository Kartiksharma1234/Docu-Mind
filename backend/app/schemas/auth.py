from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, EmailStr, Field

from app.db.base import as_utc


def _normalise_email(value: str) -> str:
    return value.strip().lower()


def _password_fits_bcrypt(value: str) -> str:
    if len(value.encode("utf-8")) > 72:
        raise ValueError("Password must be at most 72 bytes.")
    return value


def _not_blank(value: str) -> str:
    value = value.strip()
    if not value:
        raise ValueError("Cannot be blank.")
    return value


Email = Annotated[EmailStr, AfterValidator(_normalise_email)]
Password = Annotated[str, Field(min_length=8, max_length=72), AfterValidator(_password_fits_bcrypt)]
Name = Annotated[str, Field(min_length=1, max_length=120), AfterValidator(_not_blank)]
# Always serialise timestamps with an explicit UTC offset (SQLite hands back naive values).
UtcDatetime = Annotated[datetime, AfterValidator(as_utc)]


class RegisterRequest(BaseModel):
    email: Email
    name: Name
    password: Password


class LoginRequest(BaseModel):
    email: Email
    password: str = Field(min_length=1, max_length=72)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    name: str
    created_at: UtcDatetime


class SessionResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"  # noqa: S105 (OAuth token type, not a secret)
    expires_in: int = Field(description="Access token lifetime in seconds.")
    user: UserOut
