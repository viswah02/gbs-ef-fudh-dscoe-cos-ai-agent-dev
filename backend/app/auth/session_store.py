"""In-memory login-transaction and session stores for the PoC's single-process
backend. A shared environment with multiple replicas requires an approved
server-side store (for example Redis); this module is the local proof.
"""

import asyncio
import secrets
from time import monotonic

from app.auth.models import ApplicationIdentity, LoginTransaction, SessionRecord

LOGIN_TRANSACTION_TTL_SECONDS = 300


class LoginTransactionStore:
    """Tracks one-time OAuth `state` and PKCE verifiers between login and callback."""

    def __init__(self) -> None:
        self._transactions: dict[str, LoginTransaction] = {}
        self._lock = asyncio.Lock()

    async def create(self, redirect_to: str) -> LoginTransaction:
        async with self._lock:
            self._purge_expired()
            transaction = LoginTransaction(
                transaction_id=secrets.token_urlsafe(16),
                state=secrets.token_urlsafe(32),
                code_verifier=secrets.token_urlsafe(64),
                redirect_to=redirect_to,
                created_at=monotonic(),
            )
            self._transactions[transaction.state] = transaction
            return transaction

    async def consume(self, state: str) -> LoginTransaction | None:
        """Atomically retrieve and invalidate a transaction. Rejects reuse and expiry."""
        async with self._lock:
            self._purge_expired()
            transaction = self._transactions.pop(state, None)
            if transaction is None or transaction.consumed:
                return None
            transaction.consumed = True
            return transaction

    def _purge_expired(self) -> None:
        expired_states = [
            state
            for state, transaction in self._transactions.items()
            if transaction.is_expired(LOGIN_TRANSACTION_TTL_SECONDS)
        ]
        for state in expired_states:
            del self._transactions[state]


class SessionStore:
    """Backend-owned application sessions. The browser holds only the opaque id."""

    def __init__(self) -> None:
        self._sessions: dict[str, SessionRecord] = {}
        self._lock = asyncio.Lock()

    async def create(
        self,
        identity: ApplicationIdentity,
    ) -> SessionRecord:
        async with self._lock:
            now = monotonic()
            record = SessionRecord(
                session_id=secrets.token_urlsafe(32),
                ntid=identity.ntid,
                display_name=identity.display_name,
                email=identity.email,
                provider=identity.provider,
                csrf_token=secrets.token_urlsafe(32),
                created_at=now,
                last_used_at=now,
            )
            self._sessions[record.session_id] = record
            return record

    async def get(
        self,
        session_id: str,
        idle_seconds: int,
        absolute_seconds: int,
    ) -> SessionRecord | None:
        async with self._lock:
            record = self._sessions.get(session_id)
            if record is None:
                return None
            if record.is_expired(idle_seconds, absolute_seconds):
                del self._sessions[session_id]
                return None
            record.last_used_at = monotonic()
            return record

    async def delete(self, session_id: str) -> None:
        async with self._lock:
            self._sessions.pop(session_id, None)


login_transaction_store = LoginTransactionStore()
session_store = SessionStore()
