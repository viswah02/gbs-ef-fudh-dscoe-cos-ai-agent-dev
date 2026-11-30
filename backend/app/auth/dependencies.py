import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from functools import lru_cache
from time import monotonic
from typing import Annotated, Any

import httpx
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import ExpiredSignatureError, JWTError, jwt

from app.auth.session_store import session_store
from app.config import Settings, settings
from app.models.user import UserProfile
from app.services.user_scope import UserScopeDirectory, get_user_scope_directory

JwksFetcher = Callable[[str], Awaitable[dict[str, Any]]]
bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class AuthenticatedUser:
    """A validated API caller and the short-lived token used to authenticate it."""

    profile: UserProfile
    access_token: str


class EntraTokenValidator:
    """Validates Microsoft Entra ID API access tokens against cached issuer JWKS keys."""

    def __init__(self, app_settings: Settings, fetch_jwks: JwksFetcher | None = None) -> None:
        self._settings = app_settings
        self._fetch_jwks = fetch_jwks or self._fetch_jwks_from_issuer
        self._keys_by_id: dict[str, dict[str, Any]] = {}
        self._expires_at = 0.0
        self._lock = asyncio.Lock()

    async def validate(self, access_token: str) -> AuthenticatedUser:
        """Validate an Entra ID access token and derive the server-side user profile."""
        self._validate_configuration()
        try:
            key_id = jwt.get_unverified_header(access_token)["kid"]
            if not isinstance(key_id, str):
                raise JWTError("The token key identifier is invalid.")
            key = await self._get_key(key_id)
            claims = jwt.decode(
                access_token,
                key,
                algorithms=["RS256"],
                audience=self._settings.entra_audience,
                issuer=self._settings.entra_issuer,
            )
        except httpx.HTTPError as error:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication is unavailable.",
            ) from error
        except (JWTError, ExpiredSignatureError, KeyError, TypeError, ValueError) as error:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication failed.",
                headers={"WWW-Authenticate": "Bearer"},
            ) from error

        return AuthenticatedUser(
            profile=UserProfile(
                ntid=self._derive_ntid(claims),
                name=self._claim_as_optional_string(claims, self._settings.entra_name_claim),
            ),
            access_token=access_token,
        )

    async def _get_key(self, key_id: str) -> dict[str, Any]:
        if monotonic() >= self._expires_at:
            await self._refresh_keys()
        elif key_id not in self._keys_by_id:
            await self._refresh_keys(force=True)
        try:
            return self._keys_by_id[key_id]
        except KeyError as error:
            raise JWTError("The token signing key is unknown.") from error

    async def _refresh_keys(self, force: bool = False) -> None:
        async with self._lock:
            if not force and monotonic() < self._expires_at and self._keys_by_id:
                return
            document = await self._fetch_jwks(self._settings.entra_jwks_uri)
            keys = document.get("keys")
            if not isinstance(keys, list):
                raise JWTError("The issuer JWKS response is invalid.")
            self._keys_by_id = {
                key_id: key
                for key in keys
                if isinstance(key, dict) and isinstance((key_id := key.get("kid")), str)
            }
            if not self._keys_by_id:
                raise JWTError("The issuer JWKS response contains no usable keys.")
            self._expires_at = monotonic() + self._settings.entra_jwks_cache_seconds

    def _validate_configuration(self) -> None:
        if not all(
            (
                self._settings.entra_audience,
                self._settings.entra_jwks_uri,
                self._settings.entra_issuer,
                self._settings.entra_ntid_claim,
            )
        ):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication is unavailable.",
            )

    def _derive_ntid(self, claims: dict[str, Any]) -> str:
        raw_ntid = self._claim_as_optional_string(claims, self._settings.entra_ntid_claim)
        if not raw_ntid:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication failed.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        return raw_ntid.split("@", maxsplit=1)[0].upper()

    @staticmethod
    def _claim_as_optional_string(claims: dict[str, Any], claim_name: str) -> str | None:
        value = claims.get(claim_name)
        return value.strip() if isinstance(value, str) and value.strip() else None

    @staticmethod
    async def _fetch_jwks_from_issuer(uri: str) -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(uri)
            response.raise_for_status()
            body = response.json()
        if not isinstance(body, dict):
            raise JWTError("The issuer JWKS response is invalid.")
        return body


@lru_cache
def get_entra_token_validator() -> EntraTokenValidator:
    """Return the shared validator so issuer keys are reused between requests."""
    return EntraTokenValidator(settings)


async def get_authenticated_user(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    validator: Annotated[EntraTokenValidator, Depends(get_entra_token_validator)],
    directory: Annotated[UserScopeDirectory, Depends(get_user_scope_directory)],
) -> AuthenticatedUser:
    """Resolve the caller's validated identity using the configured auth provider."""
    if settings.auth_provider == "pingfederate":
        user = await get_session_authenticated_user(request)
    else:
        if (
            credentials is None
            or credentials.scheme.lower() != "bearer"
            or not credentials.credentials
        ):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        user = await validator.validate(credentials.credentials)
    return await with_market_scope(user, directory)


async def with_market_scope(
    user: AuthenticatedUser,
    directory: UserScopeDirectory,
) -> AuthenticatedUser:
    """Attach the Snowflake-governed market entitlement to a validated identity."""
    scope = await directory.resolve(user.profile.ntid)
    profile = user.profile.model_copy(
        update={
            "profile_code": scope.profile_code,
            "scope_label": scope.label,
            "allowed_markets": list(scope.markets),
        }
    )
    return AuthenticatedUser(profile=profile, access_token=user.access_token)


async def get_session_authenticated_user(request: Request) -> AuthenticatedUser:
    """Resolve the caller's identity from the backend-owned session cookie."""
    session_id = request.cookies.get(settings.session_cookie_name)
    if not session_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    record = await session_store.get(
        session_id,
        settings.session_idle_seconds,
        settings.session_absolute_seconds,
    )
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    return AuthenticatedUser(
        profile=UserProfile(
            ntid=record.ntid,
            name=record.display_name,
        ),
        access_token="",
    )