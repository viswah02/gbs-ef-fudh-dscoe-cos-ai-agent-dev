"""Provider-neutral identity, transaction, and session contracts.

Every `IdentityProvider` adapter must resolve to the same `ApplicationIdentity`
shape before any application session or Cortex request is created.
"""

from dataclasses import dataclass
from time import monotonic


@dataclass(frozen=True)
class ApplicationIdentity:
    """The normalized, authoritative identity produced by an identity provider."""

    subject: str
    ntid: str
    display_name: str | None
    email: str | None
    provider: str


@dataclass(frozen=True)
class ProviderTokens:
    """Provider tokens. These never leave the backend."""

    access_token: str
    refresh_token: str | None
    id_token: str | None
    expires_at: float | None


@dataclass
class LoginTransaction:
    """A short-lived, one-time login attempt: OAuth `state` plus PKCE verifier."""

    transaction_id: str
    state: str
    code_verifier: str
    redirect_to: str
    created_at: float
    consumed: bool = False

    def is_expired(self, ttl_seconds: int) -> bool:
        return monotonic() - self.created_at > ttl_seconds


@dataclass
class SessionRecord:
    """An authenticated, backend-owned application session."""

    session_id: str
    ntid: str
    display_name: str | None
    email: str | None
    provider: str
    csrf_token: str
    created_at: float
    last_used_at: float

    def is_expired(self, idle_seconds: int, absolute_seconds: int) -> bool:
        now = monotonic()
        return now - self.last_used_at > idle_seconds or now - self.created_at > absolute_seconds
