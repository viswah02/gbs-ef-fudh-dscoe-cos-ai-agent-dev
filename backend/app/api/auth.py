from time import monotonic
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from app.auth.dependencies import AuthenticatedUser, get_authenticated_user
from app.auth.models import SessionRecord
from app.auth.provider import IdentityProvider, get_identity_provider
from app.auth.providers.pingfederate import (
    PingFederateAuthenticationError,
    PingFederateUnavailableError,
)
from app.auth.session_store import login_transaction_store, session_store
from app.config import settings
from app.models.user import UserProfile
from app.services.audit_log import (
    record_login_failed,
    record_session_ended,
    record_session_started,
)
from app.services.rate_limiter import RateLimiter, rate_limit_by_client_ip
from app.services.user_scope import UserScopeDirectory, get_user_scope_directory

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Shared by /login and /callback: both are unauthenticated entry points into the
# PingFederate exchange and are the endpoints a credential-stuffing/DoS attempt would hit.
_login_rate_limiter = RateLimiter(
    settings.rate_limit_login_max_requests, settings.rate_limit_login_window_seconds
)


@router.get("/me", response_model=UserProfile)
async def get_current_user(
    response: Response,
    authenticated_user: Annotated[AuthenticatedUser, Depends(get_authenticated_user)],
) -> UserProfile:
    """Return the profile derived from the validated identity provider session."""
    response.headers["Cache-Control"] = "no-store"
    return authenticated_user.profile


@router.get("/login", dependencies=[Depends(rate_limit_by_client_ip(_login_rate_limiter))])
async def login(provider: Annotated[IdentityProvider, Depends(get_identity_provider)]) -> Response:
    """Start the Authorization Code + PKCE flow against the configured provider."""
    transaction = await login_transaction_store.create(settings.frontend_post_login_redirect)
    authorization_url = provider.build_authorization_url(transaction)
    response = RedirectResponse(authorization_url, status_code=status.HTTP_302_FOUND)
    response.headers["Cache-Control"] = "no-store"
    return response


class CallbackRequest(BaseModel):
    code: str
    state: str


@router.post(
    "/callback",
    response_model=UserProfile,
    dependencies=[Depends(rate_limit_by_client_ip(_login_rate_limiter))],
)
async def callback(
    payload: CallbackRequest,
    response: Response,
    provider: Annotated[IdentityProvider, Depends(get_identity_provider)],
    directory: Annotated[UserScopeDirectory, Depends(get_user_scope_directory)],
) -> UserProfile:
    """Exchange the authorization code the frontend captured from its own redirect URL.

    The OAuth `redirect_uri` is the already-registered frontend origin, not this
    endpoint: PingFederate redirects the browser back to the SPA, the SPA reads
    `code`/`state` off its own URL, and posts them here so the code exchange (which
    needs the confidential client secret) still happens server-side.
    """
    transaction = await login_transaction_store.consume(payload.state)
    if transaction is None:
        record_login_failed("invalid_or_reused_state")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication failed.",
        )

    try:
        tokens = await provider.exchange_code(payload.code, transaction.code_verifier)
        identity = await provider.resolve_identity(tokens)
    except PingFederateUnavailableError as exc:
        record_login_failed("provider_unavailable")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is unavailable.",
        ) from exc
    except PingFederateAuthenticationError as exc:
        record_login_failed("provider_rejected")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication failed.",
        ) from exc

    session = await session_store.create(identity)
    record_session_started(session.session_id, session.ntid, session.provider)
    response.headers["Cache-Control"] = "no-store"
    _set_session_cookies(response, session)
    scope = await directory.resolve(session.ntid)
    return UserProfile(
        ntid=session.ntid,
        name=session.display_name,
        profile_code=scope.profile_code,
        scope_label=scope.label,
        allowed_markets=list(scope.markets),
    )


@router.post("/logout")
async def logout(request: Request, response: Response) -> dict[str, bool]:
    """Delete the backend session and expire its cookies. Requires a matching CSRF token."""
    response.headers["Cache-Control"] = "no-store"
    session_id = request.cookies.get(settings.session_cookie_name)
    if session_id:
        record = await session_store.get(
            session_id,
            settings.session_idle_seconds,
            settings.session_absolute_seconds,
        )
        if record is not None:
            _require_matching_csrf_token(request, record)
            duration_ms = int((monotonic() - record.created_at) * 1000)
            record_session_ended(session_id, record.ntid, duration_ms, "logout")
        await session_store.delete(session_id)
    response.delete_cookie(settings.session_cookie_name, path="/")
    response.delete_cookie(settings.session_csrf_cookie_name, path="/")
    return {"signed_out": True}


def _set_session_cookies(response: Response, session: SessionRecord) -> None:
    response.set_cookie(
        settings.session_cookie_name,
        session.session_id,
        httponly=True,
        secure=settings.session_cookie_secure,
        samesite="lax",
        path="/",
        max_age=settings.session_absolute_seconds,
    )
    # Readable by the frontend so it can echo the value back as a CSRF header.
    response.set_cookie(
        settings.session_csrf_cookie_name,
        session.csrf_token,
        httponly=False,
        secure=settings.session_cookie_secure,
        samesite="lax",
        path="/",
        max_age=settings.session_absolute_seconds,
    )


def _require_matching_csrf_token(request: Request, record: SessionRecord) -> None:
    csrf_header = request.headers.get("X-CSRF-Token")
    if not csrf_header or csrf_header != record.csrf_token:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="CSRF validation failed.")