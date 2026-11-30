"""PingFederate OAuth 2.0 Authorization Code + PKCE identity provider adapter.

The dev client issues opaque access tokens, so identity is resolved via token
introspection only; JWT/JWKS validation is not supported.
"""

import base64
import hashlib
from time import monotonic
from typing import Any
from urllib.parse import urlencode

import httpx
from jose import JWTError, jwt

from app.auth.models import ApplicationIdentity, LoginTransaction, ProviderTokens
from app.config import Settings


class PingFederateAuthenticationError(Exception):
    """Raised when PingFederate rejects a login attempt or its identity fails validation."""


class PingFederateUnavailableError(Exception):
    """Raised when PingFederate cannot be reached or is not configured."""


class PingFederateIdentityProvider:
    """Target `IdentityProvider` adapter for Pfizer PingFederate."""

    name = "pingfederate"

    def __init__(self, app_settings: Settings) -> None:
        self._settings = app_settings

    def build_authorization_url(self, transaction: LoginTransaction) -> str:
        self._require_client_configuration()
        params = {
            "response_type": "code",
            "client_id": self._settings.ping_client_id,
            "redirect_uri": self._settings.ping_redirect_uri,
            "scope": self._settings.ping_scopes,
            "state": transaction.state,
            "code_challenge": _pkce_challenge(transaction.code_verifier),
            "code_challenge_method": "S256",
        }
        return f"{self._settings.ping_authorization_endpoint}?{urlencode(params)}"

    async def exchange_code(self, code: str, code_verifier: str) -> ProviderTokens:
        self._require_client_configuration()
        request_data = {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": self._settings.ping_redirect_uri,
            "client_id": self._settings.ping_client_id,
            "client_secret": self._settings.ping_client_secret,
            "code_verifier": code_verifier,
        }
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                response = await client.post(
                    self._settings.ping_token_endpoint,
                    data=request_data,
                    headers={"Accept": "application/json"},
                )
        except httpx.HTTPError as error:
            raise PingFederateUnavailableError(
                "The PingFederate token endpoint is unavailable."
            ) from error

        if response.status_code != httpx.codes.OK:
            raise PingFederateAuthenticationError(
                "PingFederate rejected the authorization code."
            )

        body = response.json()
        access_token = body.get("access_token")
        if not isinstance(access_token, str) or not access_token:
            raise PingFederateAuthenticationError(
                "The PingFederate token response is missing an access token."
            )

        expires_in = body.get("expires_in")
        return ProviderTokens(
            access_token=access_token,
            refresh_token=_as_optional_str(body.get("refresh_token")),
            id_token=_as_optional_str(body.get("id_token")),
            expires_at=monotonic() + expires_in if isinstance(expires_in, int | float) else None,
        )

    async def resolve_identity(self, tokens: ProviderTokens) -> ApplicationIdentity:
        claims = await self._introspect(tokens.access_token)
        raw_ntid = _claim_as_optional_string(claims, self._settings.ping_ntid_claim)
        if not raw_ntid:
            raise PingFederateAuthenticationError(
                "The PingFederate identity is missing the configured NTID claim."
            )
        return ApplicationIdentity(
            subject=str(claims.get("sub") or raw_ntid),
            ntid=raw_ntid.split("@", maxsplit=1)[0].upper(),
            display_name=self._display_name(claims, tokens.id_token),
            email=_claim_as_optional_string(claims, "email"),
            provider=self.name,
        )

    def _display_name(self, claims: dict[str, Any], id_token: str | None) -> str | None:
        """Resolve a first and last name for display only; never for authorization."""
        for source in (claims, _id_token_profile_claims(id_token)):
            given = _claim_as_optional_string(source, "given_name")
            family = _claim_as_optional_string(source, "family_name")
            composed = " ".join(part for part in (given, family) if part)
            name = (
                composed
                or _claim_as_optional_string(source, self._settings.ping_name_claim)
                or _claim_as_optional_string(source, "name")
            )
            if name:
                return name
        return None

    async def revoke(self, tokens: ProviderTokens) -> None:
        if not self._settings.ping_revocation_endpoint:
            return
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                await client.post(
                    self._settings.ping_revocation_endpoint,
                    data={
                        "token": tokens.access_token,
                        "client_id": self._settings.ping_client_id,
                        "client_secret": self._settings.ping_client_secret,
                    },
                )
        except httpx.HTTPError:
            # Logout still proceeds locally; PingFederate revocation is best-effort.
            return

    async def _introspect(self, access_token: str) -> dict[str, Any]:
        if not self._settings.ping_introspection_endpoint:
            raise PingFederateUnavailableError(
                "The PingFederate introspection endpoint is not configured."
            )
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                response = await client.post(
                    self._settings.ping_introspection_endpoint,
                    data={"token": access_token},
                    auth=(self._settings.ping_client_id, self._settings.ping_client_secret),
                )
        except httpx.HTTPError as error:
            raise PingFederateUnavailableError(
                "The PingFederate introspection endpoint is unavailable."
            ) from error
        if response.status_code != httpx.codes.OK:
            raise PingFederateAuthenticationError("The PingFederate introspection request failed.")
        body = response.json()
        if not isinstance(body, dict) or not body.get("active"):
            raise PingFederateAuthenticationError("The PingFederate access token is not active.")
        return body

    def _require_client_configuration(self) -> None:
        if not all(
            (
                self._settings.ping_authorization_endpoint,
                self._settings.ping_token_endpoint,
                self._settings.ping_client_id,
                self._settings.ping_client_secret,
                self._settings.ping_redirect_uri,
            )
        ):
            raise PingFederateUnavailableError("PingFederate is not configured.")


def _pkce_challenge(code_verifier: str) -> str:
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def _claim_as_optional_string(claims: dict[str, Any], claim_name: str) -> str | None:
    value = claims.get(claim_name)
    return value.strip() if isinstance(value, str) and value.strip() else None


def _id_token_profile_claims(id_token: str | None) -> dict[str, Any]:
    """Read display claims from the ID token received over the confidential back channel.

    The token arrives directly from PingFederate's TLS-protected token endpoint, never
    from the browser, and is used for presentation fields only.
    """
    if not id_token:
        return {}
    try:
        claims = jwt.get_unverified_claims(id_token)
    except JWTError:
        return {}
    return claims if isinstance(claims, dict) else {}


def _as_optional_str(value: Any) -> str | None:
    return value if isinstance(value, str) and value else None
