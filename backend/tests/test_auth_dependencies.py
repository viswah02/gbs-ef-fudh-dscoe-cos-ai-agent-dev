import asyncio
from typing import Any
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from httpx import ConnectError

from app.auth.dependencies import EntraTokenValidator
from app.config import Settings

TEST_ACCESS_TOKEN = "eyJraWQiOiJ0ZXN0LWtleSJ9.eyJ9.c2ln"


def auth_settings(**overrides: Any) -> Settings:
    values = {
        "entra_audience": "api://cos-agent",
        "entra_issuer": "https://login.microsoftonline.com/example/v2.0",
        "entra_jwks_uri": "https://login.microsoftonline.com/example/discovery/v2.0/keys",
    }
    values.update(overrides)
    return Settings(**values)


async def jwks_fetcher(_: str) -> dict[str, Any]:
    return {"keys": [{"kid": "test-key", "kty": "RSA"}]}


def test_validator_derives_ntid_from_the_configured_claim() -> None:
    validator = EntraTokenValidator(auth_settings(), fetch_jwks=jwks_fetcher)
    with patch("app.auth.dependencies.jwt.decode") as decode:
        decode.return_value = {"preferred_username": "test01@example.com", "name": "Test User"}
        user = asyncio.run(validator.validate(TEST_ACCESS_TOKEN))

    assert user.profile.ntid == "TEST01"
    assert user.profile.name == "Test User"
    decode.assert_called_once_with(
        TEST_ACCESS_TOKEN,
        {"kid": "test-key", "kty": "RSA"},
        algorithms=["RS256"],
        audience="api://cos-agent",
        issuer="https://login.microsoftonline.com/example/v2.0",
    )


def test_validator_rejects_missing_ntid_claim() -> None:
    validator = EntraTokenValidator(auth_settings(), fetch_jwks=jwks_fetcher)
    with patch("app.auth.dependencies.jwt.decode", return_value={"name": "Test User"}):
        with pytest.raises(HTTPException) as error:
            asyncio.run(validator.validate(TEST_ACCESS_TOKEN))

    assert error.value.status_code == 401
    assert error.value.detail == "Authentication failed."


def test_validator_refreshes_keys_for_an_unknown_kid() -> None:
    calls = 0

    async def rotating_jwks_fetcher(_: str) -> dict[str, Any]:
        nonlocal calls
        calls += 1
        key_id = "old-key" if calls == 1 else "new-key"
        return {"keys": [{"kid": key_id, "kty": "RSA"}]}

    validator = EntraTokenValidator(auth_settings(), fetch_jwks=rotating_jwks_fetcher)
    with patch("app.auth.dependencies.jwt.decode", return_value={"preferred_username": "test01"}):
        asyncio.run(validator.validate("eyJraWQiOiJvbGQta2V5In0.eyJ9.c2ln"))
        asyncio.run(validator.validate("eyJraWQiOiJuZXcta2V5In0.eyJ9.c2ln"))

    assert calls == 2


def test_validator_returns_service_unavailable_when_jwks_cannot_be_retrieved() -> None:
    async def unavailable_jwks_fetcher(_: str) -> dict[str, Any]:
        raise ConnectError("Issuer unavailable")

    validator = EntraTokenValidator(auth_settings(), fetch_jwks=unavailable_jwks_fetcher)
    with pytest.raises(HTTPException) as error:
        asyncio.run(validator.validate(TEST_ACCESS_TOKEN))

    assert error.value.status_code == 503
    assert error.value.detail == "Authentication is unavailable."