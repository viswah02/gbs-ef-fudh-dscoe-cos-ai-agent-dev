"""The identity-provider boundary. Shared authentication code depends only on
`IdentityProvider`; it must never branch on provider names.
"""

from functools import lru_cache
from typing import Protocol

from app.auth.models import ApplicationIdentity, LoginTransaction, ProviderTokens
from app.config import Settings, settings


class IdentityProvider(Protocol):
    """A single OAuth/OIDC identity provider adapter."""

    name: str

    def build_authorization_url(self, transaction: LoginTransaction) -> str: ...

    async def exchange_code(self, code: str, code_verifier: str) -> ProviderTokens: ...

    async def resolve_identity(self, tokens: ProviderTokens) -> ApplicationIdentity: ...

    async def revoke(self, tokens: ProviderTokens) -> None: ...


def build_identity_provider(app_settings: Settings) -> IdentityProvider:
    """Construct exactly one configured adapter. Fails closed on unknown providers."""
    if app_settings.auth_provider == "pingfederate":
        from app.auth.providers.pingfederate import PingFederateIdentityProvider

        return PingFederateIdentityProvider(app_settings)
    raise RuntimeError(
        f"Unsupported AUTH_PROVIDER {app_settings.auth_provider!r} for session-based login. "
        "The 'entra' provider continues to use bearer-token validation, not this boundary."
    )


@lru_cache
def get_identity_provider() -> IdentityProvider:
    """Return the shared adapter instance selected by startup-only configuration."""
    return build_identity_provider(settings)
