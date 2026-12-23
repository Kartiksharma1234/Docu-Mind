"""Auth routes. Access token in the JSON body; refresh token in an httpOnly, SameSite=strict cookie."""

from typing import Annotated

from fastapi import APIRouter, Cookie, Request, Response, status

from app.core.config import get_settings
from app.core.deps import CurrentUser, DbSession
from app.core.errors import AuthenticationError
from app.core.rate_limit import auth_limit, limiter
from app.schemas.auth import LoginRequest, RegisterRequest, SessionResponse, UserOut
from app.schemas.common import ERROR_RESPONSES
from app.services import auth as auth_service

router = APIRouter(prefix="/auth", tags=["auth"], responses=ERROR_RESPONSES)

REFRESH_COOKIE = "documind_refresh"
REFRESH_COOKIE_PATH = "/api/v1/auth"
RefreshCookie = Annotated[str | None, Cookie(alias=REFRESH_COOKIE)]


def _session_response(response: Response, tokens: auth_service.SessionTokens) -> SessionResponse:
    settings = get_settings()
    response.set_cookie(
        REFRESH_COOKIE,
        tokens.refresh.token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="strict",
        path=REFRESH_COOKIE_PATH,
        expires=tokens.refresh.expires_at,
    )
    response.headers["Cache-Control"] = "no-store"
    return SessionResponse(
        access_token=tokens.access.token,
        expires_in=settings.access_token_ttl_minutes * 60,
        user=UserOut.model_validate(tokens.user),
    )


@router.post("/register", status_code=status.HTTP_201_CREATED, response_model=SessionResponse)
@limiter.limit(auth_limit)
async def register(
    request: Request, response: Response, payload: RegisterRequest, db: DbSession
) -> SessionResponse:
    """Create an account (with a default workspace) and sign in."""
    user = await auth_service.register_user(
        db, email=payload.email, name=payload.name, password=payload.password
    )
    return _session_response(response, await auth_service.start_session(db, user))


@router.post("/login", response_model=SessionResponse)
@limiter.limit(auth_limit)
async def login(
    request: Request, response: Response, payload: LoginRequest, db: DbSession
) -> SessionResponse:
    """Exchange credentials for a session."""
    user = await auth_service.authenticate(db, email=payload.email, password=payload.password)
    return _session_response(response, await auth_service.start_session(db, user))


@router.post("/refresh", response_model=SessionResponse)
async def refresh(response: Response, db: DbSession, refresh_token: RefreshCookie = None) -> SessionResponse:
    """Rotate the refresh cookie and return a new access token."""
    if not refresh_token:
        raise AuthenticationError("No active session.")
    return _session_response(response, await auth_service.rotate_session(db, refresh_token))


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(db: DbSession, refresh_token: RefreshCookie = None) -> Response:
    """Revoke the current session family and clear the cookie."""
    await auth_service.end_session(db, refresh_token)
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    response.delete_cookie(REFRESH_COOKIE, path=REFRESH_COOKIE_PATH, httponly=True, samesite="strict")
    return response


@router.get("/me", response_model=UserOut)
async def me(user: CurrentUser) -> UserOut:
    """The signed-in user."""
    return UserOut.model_validate(user)
