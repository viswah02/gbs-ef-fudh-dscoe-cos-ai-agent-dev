import asyncio
from pathlib import Path
from typing import Any

import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import (
    BestAvailableEncryption,
    Encoding,
    NoEncryption,
    PrivateFormat,
)

from app.config import Settings
from app.services.snowflake_client import SnowflakeClient

SERVICE_KEY_PATH = str(
    Path(Path(__file__).resolve().anchor) / "secure" / "service-key.p8"
)


class FakeCursor:
    description = [("PERIOD",), ("VARIANCE",)]

    def __init__(self) -> None:
        self.statement: str | None = None

    def __enter__(self) -> "FakeCursor":
        return self

    def __exit__(self, *args: object) -> None:
        return None

    def execute(self, statement: str, parameters: object = None) -> None:
        self.statement = statement
        self.parameters = parameters

    def fetchall(self) -> list[tuple[str, int]]:
        return [("AP6", 100)]


class FakeConnection:
    def __init__(self, cursor: FakeCursor) -> None:
        self._cursor = cursor
        self.host = "org-account.snowflakecomputing.com"
        self.rest = type("Rest", (), {"token": "session-token"})()
        self.closed = False

    def __enter__(self) -> "FakeConnection":
        return self

    def __exit__(self, *args: object) -> None:
        return None

    def cursor(self) -> FakeCursor:
        return self._cursor

    def close(self) -> None:
        self.closed = True


def snowflake_settings(**overrides: str) -> Settings:
    values = {
        "snowflake_account": "org-account",
        "snowflake_host": "org-account.snowflakecomputing.com",
        "snowflake_user": "service-user",
        "snowflake_warehouse": "COS_WH",
        "snowflake_database": "COS_DB",
        "snowflake_schema": "ANALYTICS",
        "snowflake_role": "COS_READER",
        "snowflake_private_key_path": SERVICE_KEY_PATH,
    }
    values.update(overrides)
    return Settings(**values)


def test_relative_private_key_path_resolves_from_repository_root() -> None:
    settings = snowflake_settings(snowflake_private_key_path=".snowflake/service-key.p8")

    assert settings.snowflake_private_key_path == str(
        Path(__file__).resolve().parents[2] / ".snowflake" / "service-key.p8"
    )


async def oauth_token_provider() -> str:
    return "oauth-access-token"


def test_execute_query_uses_key_pair_connection_settings() -> None:
    cursor = FakeCursor()
    connect_kwargs: dict[str, Any] = {}

    def connect(**kwargs: Any) -> FakeConnection:
        connect_kwargs.update(kwargs)
        return FakeConnection(cursor)

    client = SnowflakeClient(snowflake_settings(), connect=connect)

    result = asyncio.run(client.execute_query("SELECT period, variance FROM anomalies"))

    assert cursor.statement == "SELECT period, variance FROM anomalies"
    assert result.columns == ["PERIOD", "VARIANCE"]
    assert result.rows == [("AP6", 100)]
    assert connect_kwargs == {
        "account": "org-account",
        "host": "org-account.snowflakecomputing.com",
        "user": "service-user",
        "warehouse": "COS_WH",
        "database": "COS_DB",
        "schema": "ANALYTICS",
        "role": "COS_READER",
        "private_key_file": SERVICE_KEY_PATH,
        "authenticator": "SNOWFLAKE_JWT",
    }


def test_execute_query_sends_the_configured_host() -> None:
    connect_kwargs: dict[str, Any] = {}

    def connect(**kwargs: Any) -> FakeConnection:
        connect_kwargs.update(kwargs)
        return FakeConnection(FakeCursor())

    client = SnowflakeClient(
        snowflake_settings(snowflake_host="pfe-amerdev01.snowflakecomputing.com"),
        connect=connect,
    )

    asyncio.run(client.execute_query("SELECT 1"))

    assert connect_kwargs["host"] == "pfe-amerdev01.snowflakecomputing.com"


def test_execute_query_rejects_incomplete_key_pair_configuration() -> None:
    client = SnowflakeClient(snowflake_settings(snowflake_private_key_path=""))

    with pytest.raises(RuntimeError, match="key-pair configuration is incomplete"):
        asyncio.run(client.execute_query("SELECT 1"))


def test_execute_query_uses_in_memory_private_key() -> None:
    cursor = FakeCursor()
    connect_kwargs: dict[str, Any] = {}

    def connect(**kwargs: Any) -> FakeConnection:
        connect_kwargs.update(kwargs)
        return FakeConnection(cursor)

    client = SnowflakeClient(
        snowflake_settings(
            snowflake_private_key_path="",
            snowflake_private_key_pem=_private_key_pem(),
        ),
        connect=connect,
    )

    asyncio.run(client.execute_query("SELECT 1"))

    assert isinstance(connect_kwargs["private_key"], bytes)
    assert "private_key_file" not in connect_kwargs
    assert connect_kwargs["authenticator"] == "SNOWFLAKE_JWT"


def test_execute_query_supports_encrypted_in_memory_private_key() -> None:
    passphrase = "test-passphrase"
    connect_kwargs: dict[str, Any] = {}
    client = SnowflakeClient(
        snowflake_settings(
            snowflake_private_key_path="",
            snowflake_private_key_pem=_private_key_pem(passphrase),
            snowflake_private_key_passphrase=passphrase,
        ),
        connect=lambda **kwargs: connect_kwargs.update(kwargs) or FakeConnection(FakeCursor()),
    )

    asyncio.run(client.execute_query("SELECT 1"))

    assert isinstance(connect_kwargs["private_key"], bytes)


def test_execute_query_sanitizes_invalid_in_memory_private_key() -> None:
    sensitive_value = "not-a-private-key"
    client = SnowflakeClient(
        snowflake_settings(
            snowflake_private_key_path="",
            snowflake_private_key_pem=sensitive_value,
        )
    )

    with pytest.raises(RuntimeError, match="private key is invalid or unavailable") as error:
        asyncio.run(client.execute_query("SELECT 1"))

    assert sensitive_value not in str(error.value)


def test_cortex_session_remains_open_until_async_call_completes() -> None:
    connection = FakeConnection(FakeCursor())
    client = SnowflakeClient(snowflake_settings(), connect=lambda **_: connection)

    async def inspect_session() -> None:
        async with client.cortex_session() as session:
            assert session.host == "org-account.snowflakecomputing.com"
            assert session.token == "session-token"
            assert connection.closed is False
        assert connection.closed is True

    asyncio.run(inspect_session())


def test_create_key_pair_jwt_rejects_non_key_pair_mode() -> None:
    client = SnowflakeClient(snowflake_settings(snowflake_auth_mode="pat"))

    with pytest.raises(RuntimeError, match="key-pair authentication is required"):
        asyncio.run(client.create_key_pair_jwt())


def test_execute_query_uses_pat_connection_settings() -> None:
    cursor = FakeCursor()
    connect_kwargs: dict[str, Any] = {}

    def connect(**kwargs: Any) -> FakeConnection:
        connect_kwargs.update(kwargs)
        return FakeConnection(cursor)

    client = SnowflakeClient(
        snowflake_settings(
            snowflake_auth_mode="pat",
            snowflake_pat_token_secret="service-token",
        ),
        connect=connect,
    )

    asyncio.run(client.execute_query("SELECT 1"))

    assert connect_kwargs == {
        "account": "org-account",
        "host": "org-account.snowflakecomputing.com",
        "user": "service-user",
        "password": "service-token",
        "warehouse": "COS_WH",
        "database": "COS_DB",
        "schema": "ANALYTICS",
        "role": "COS_READER",
    }


def test_execute_query_uses_external_oauth_connection_settings() -> None:
    cursor = FakeCursor()
    connect_kwargs: dict[str, Any] = {}

    def connect(**kwargs: Any) -> FakeConnection:
        connect_kwargs.update(kwargs)
        return FakeConnection(cursor)

    client = SnowflakeClient(
        snowflake_settings(snowflake_auth_mode="external_oauth"),
        connect=connect,
        oauth_token_provider=oauth_token_provider,
    )

    asyncio.run(client.execute_query("SELECT 1"))

    assert connect_kwargs == {
        "account": "org-account",
        "host": "org-account.snowflakecomputing.com",
        "warehouse": "COS_WH",
        "database": "COS_DB",
        "schema": "ANALYTICS",
        "role": "COS_READER",
        "authenticator": "oauth",
        "token": "oauth-access-token",
    }


def _private_key_pem(passphrase: str = "") -> str:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    encryption = (
        BestAvailableEncryption(passphrase.encode("utf-8"))
        if passphrase
        else NoEncryption()
    )
    return private_key.private_bytes(
        Encoding.PEM,
        PrivateFormat.PKCS8,
        encryption,
    ).decode("utf-8")