import asyncio
from collections.abc import AsyncIterator, Callable, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
import snowflake.connector
from cryptography.hazmat.primitives.serialization import (
    Encoding,
    NoEncryption,
    PrivateFormat,
    load_pem_private_key,
)
from snowflake.connector.auth import AuthByKeyPair

from app.config import Settings


@dataclass(frozen=True)
class QueryResult:
    columns: list[str]
    rows: list[tuple[Any, ...]]


@dataclass(frozen=True)
class CortexSession:
    host: str
    token: str


class SnowflakeClient:
    """Executes CoS queries through the configured Snowflake service-account mode."""

    def __init__(
        self,
        settings: Settings,
        connect: Callable[..., Any] = snowflake.connector.connect,
        oauth_token_provider: Callable[[], Any] | None = None,
    ) -> None:
        self._settings = settings
        self._connect = connect
        self._oauth_token_provider = oauth_token_provider or self._acquire_oauth_token

    async def execute_query(
        self,
        statement: str,
        parameters: Sequence[Any] | None = None,
    ) -> QueryResult:
        """Execute a statement without blocking FastAPI's event loop."""
        if not statement.strip():
            raise ValueError("A Snowflake statement is required.")
        connection_kwargs = await self._connection_kwargs()
        return await asyncio.to_thread(
            self._execute_query, statement, parameters, connection_kwargs
        )

    async def create_key_pair_jwt(self) -> str:
        """Create a short-lived Snowflake JWT for a transient Cortex REST session."""
        settings = self._settings
        if settings.snowflake_auth_mode != "key_pair":
            raise RuntimeError("Snowflake key-pair authentication is required.")
        if not all(
            (
                settings.snowflake_account,
                settings.snowflake_user,
                settings.snowflake_private_key_pem or settings.snowflake_private_key_path,
            )
        ):
            raise RuntimeError("Snowflake key-pair configuration is incomplete.")
        return await asyncio.to_thread(self._create_key_pair_jwt)

    async def call_with_cortex_session(self, callback: Callable[[CortexSession], Any]) -> Any:
        """Run a Cortex REST call while its Snowflake connector session remains valid."""
        connection_kwargs = await self._connection_kwargs()
        return await asyncio.to_thread(self._call_with_cortex_session, callback, connection_kwargs)

    @asynccontextmanager
    async def cortex_session(self) -> AsyncIterator[CortexSession]:
        """Keep a key-pair connector session valid for an asynchronous Cortex REST call."""
        connection_kwargs = await self._connection_kwargs()
        connection = await asyncio.to_thread(self._connect, **connection_kwargs)
        try:
            yield CortexSession(host=connection.host, token=connection.rest.token)
        finally:
            await asyncio.to_thread(connection.close)

    def _execute_query(
        self,
        statement: str,
        parameters: Sequence[Any] | None,
        connection_kwargs: dict[str, str],
    ) -> QueryResult:
        with self._connect(**connection_kwargs) as connection:
            with connection.cursor() as cursor:
                cursor.execute(statement, parameters)
                columns = [column[0] for column in cursor.description or []]
                return QueryResult(columns=columns, rows=cursor.fetchall())

    def _create_key_pair_jwt(self) -> str:
        settings = self._settings
        private_key = self._load_private_key()
        return AuthByKeyPair(private_key).prepare(
            account=settings.snowflake_account,
            user=settings.snowflake_user,
        )

    def _call_with_cortex_session(
        self,
        callback: Callable[[CortexSession], Any],
        connection_kwargs: dict[str, str],
    ) -> Any:
        with self._connect(**connection_kwargs) as connection:
            return callback(CortexSession(host=connection.host, token=connection.rest.token))

    async def _connection_kwargs(self) -> dict[str, Any]:
        settings = self._settings
        required_values = (
            settings.snowflake_account,
            settings.snowflake_warehouse,
            settings.snowflake_database,
            settings.snowflake_schema,
            settings.snowflake_role,
        )
        if not all(required_values):
            raise RuntimeError("Snowflake connection configuration is incomplete.")

        kwargs = {
            "account": settings.snowflake_account,
            "warehouse": settings.snowflake_warehouse,
            "database": settings.snowflake_database,
            "schema": settings.snowflake_schema,
            "role": settings.snowflake_role,
        }
        if settings.snowflake_host:
            # Authoritative: without it the connector derives the URL from the account alone.
            kwargs["host"] = settings.snowflake_host
        if settings.snowflake_auth_mode == "pat":
            if not settings.snowflake_user or not settings.snowflake_pat_token_secret:
                raise RuntimeError("Snowflake PAT configuration is incomplete.")
            return {
                **kwargs,
                "user": settings.snowflake_user,
                "password": settings.snowflake_pat_token_secret,
            }
        if settings.snowflake_auth_mode == "key_pair":
            if not settings.snowflake_user or not (
                settings.snowflake_private_key_pem or settings.snowflake_private_key_path
            ):
                raise RuntimeError("Snowflake key-pair configuration is incomplete.")
            if settings.snowflake_private_key_pem:
                private_key = self._load_private_key()
                return {
                    **kwargs,
                    "user": settings.snowflake_user,
                    "private_key": private_key.private_bytes(
                        Encoding.DER,
                        PrivateFormat.PKCS8,
                        NoEncryption(),
                    ),
                    "authenticator": "SNOWFLAKE_JWT",
                }
            key_pair_kwargs = {
                **kwargs,
                "user": settings.snowflake_user,
                "private_key_file": settings.snowflake_private_key_path,
                "authenticator": "SNOWFLAKE_JWT",
            }
            if settings.snowflake_private_key_passphrase:
                key_pair_kwargs["private_key_file_pwd"] = settings.snowflake_private_key_passphrase
            return key_pair_kwargs

        token = await self._oauth_token_provider()
        return {**kwargs, "authenticator": "oauth", "token": token}

    def _load_private_key(self) -> Any:
        settings = self._settings
        password = (
            settings.snowflake_private_key_passphrase.encode("utf-8")
            if settings.snowflake_private_key_passphrase
            else None
        )
        try:
            pem = (
                settings.snowflake_private_key_pem.encode("utf-8")
                if settings.snowflake_private_key_pem
                else Path(settings.snowflake_private_key_path).read_bytes()
            )
            return load_pem_private_key(pem, password=password)
        except (OSError, TypeError, ValueError):
            raise RuntimeError("Snowflake private key is invalid or unavailable.") from None

    async def _acquire_oauth_token(self) -> str:
        settings = self._settings
        if not all(
            (
                settings.snowflake_oauth_token_endpoint,
                settings.snowflake_oauth_client_id,
                settings.snowflake_oauth_client_secret,
                settings.snowflake_oauth_scope,
            )
        ):
            raise RuntimeError("Snowflake external OAuth configuration is incomplete.")
        async with httpx.AsyncClient() as client:
            response = await client.post(
                settings.snowflake_oauth_token_endpoint,
                data={
                    "grant_type": "client_credentials",
                    "client_id": settings.snowflake_oauth_client_id,
                    "client_secret": settings.snowflake_oauth_client_secret,
                    "scope": settings.snowflake_oauth_scope,
                },
            )
            response.raise_for_status()
        token = response.json().get("access_token")
        if not isinstance(token, str) or not token:
            raise RuntimeError("Snowflake external OAuth response did not include an access token.")
        return token