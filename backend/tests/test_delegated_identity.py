import asyncio

import httpx
import pytest

from app.config import Settings
from app.services.delegated_identity import (
    ON_BEHALF_OF_GRANT_TYPE,
    ON_BEHALF_OF_TOKEN_USE,
    exchange_snowflake_token,
)


def exchange_settings(**overrides: str) -> Settings:
    values = {
        "snowflake_exchange_token_endpoint": "https://login.microsoftonline.com/example/oauth2/v2.0/token",
        "snowflake_exchange_client_id": "cos-backend",
        "snowflake_exchange_client_secret": "secret",
        "snowflake_exchange_scope": "SESSION:ROLE-ANY",
    }
    values.update(overrides)
    return Settings(**values)


def test_exchange_snowflake_token_uses_the_entra_on_behalf_of_contract(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    request: dict[str, object] = {}

    class FakeClient:
        async def __aenter__(self) -> "FakeClient":
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        async def post(self, url: str, **kwargs: object) -> httpx.Response:
            request.update(url=url, **kwargs)
            return httpx.Response(
                200,
                json={"access_token": "snowflake-user-token"},
                request=httpx.Request("POST", url),
            )

    monkeypatch.setattr(
        "app.services.delegated_identity.httpx.AsyncClient", lambda **_: FakeClient()
    )

    token = asyncio.run(exchange_snowflake_token(exchange_settings(), "api-access-token"))

    assert token == "snowflake-user-token"
    assert request == {
        "url": "https://login.microsoftonline.com/example/oauth2/v2.0/token",
        "data": {
            "grant_type": ON_BEHALF_OF_GRANT_TYPE,
            "client_id": "cos-backend",
            "client_secret": "secret",
            "assertion": "api-access-token",
            "requested_token_use": ON_BEHALF_OF_TOKEN_USE,
            "scope": "SESSION:ROLE-ANY",
        },
    }


def test_exchange_snowflake_token_requires_complete_configuration() -> None:
    with pytest.raises(RuntimeError, match="not configured"):
        asyncio.run(
            exchange_snowflake_token(exchange_settings(snowflake_exchange_scope=""), "token")
        )


def test_exchange_snowflake_token_rejects_missing_access_token(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class FakeClient:
        async def __aenter__(self) -> "FakeClient":
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        async def post(self, url: str, **_: object) -> httpx.Response:
            return httpx.Response(200, json={}, request=httpx.Request("POST", url))

    monkeypatch.setattr(
        "app.services.delegated_identity.httpx.AsyncClient", lambda **_: FakeClient()
    )

    with pytest.raises(RuntimeError, match="no access token"):
        asyncio.run(exchange_snowflake_token(exchange_settings(), "api-access-token"))


def test_exchange_snowflake_token_rejects_an_invalid_response(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class FakeClient:
        async def __aenter__(self) -> "FakeClient":
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        async def post(self, url: str, **_: object) -> httpx.Response:
            return httpx.Response(200, content="not-json", request=httpx.Request("POST", url))

    monkeypatch.setattr(
        "app.services.delegated_identity.httpx.AsyncClient", lambda **_: FakeClient()
    )

    with pytest.raises(RuntimeError, match="invalid response"):
        asyncio.run(exchange_snowflake_token(exchange_settings(), "api-access-token"))