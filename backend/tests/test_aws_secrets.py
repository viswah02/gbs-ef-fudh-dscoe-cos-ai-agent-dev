import asyncio
import json
from typing import Any

import pytest

from app import main
from app.config import Settings
from app.services.aws_secrets import (
    AwsSecretConfigurationError,
    apply_aws_backend_secret,
    load_backend_secret,
)


class FakeSecretsManagerClient:
    def __init__(self, response: dict[str, Any] | None = None, error: Exception | None = None):
        self.response = response or {}
        self.error = error
        self.secret_ids: list[str] = []

    def get_secret_value(self, *, SecretId: str) -> dict[str, Any]:
        self.secret_ids.append(SecretId)
        if self.error:
            raise self.error
        return self.response


def test_local_configuration_does_not_call_aws() -> None:
    client = FakeSecretsManagerClient(error=AssertionError("AWS must not be called"))
    settings = Settings(secrets_prefix="")

    loaded = apply_aws_backend_secret(settings, client)

    assert loaded is False
    assert client.secret_ids == []


def test_apply_aws_backend_secret_populates_in_memory_credentials() -> None:
    client = FakeSecretsManagerClient(
        {
            "SecretString": json.dumps(
                {
                    "SNOWFLAKE_USER": "service-user",
                    "SNOWFLAKE_PRIVATE_KEY_PEM": "private-key-pem",
                    "SNOWFLAKE_PRIVATE_KEY_PASSPHRASE": "passphrase",
                }
            )
        }
    )
    settings = Settings(
        aws_region="us-east-1",
        secrets_prefix="cos-agent/qa/",
        snowflake_private_key_path="C:/local/key.p8",
    )

    loaded = apply_aws_backend_secret(settings, client)

    assert loaded is True
    assert client.secret_ids == ["cos-agent/qa/backend"]
    assert settings.snowflake_user == "service-user"
    assert settings.snowflake_private_key_pem == "private-key-pem"
    assert settings.snowflake_private_key_passphrase == "passphrase"
    assert settings.snowflake_private_key_path == ""


@pytest.mark.parametrize(
    "response",
    [
        {},
        {"SecretString": "not-json"},
        {"SecretString": "[]"},
        {"SecretString": json.dumps({"SNOWFLAKE_USER": "service-user"})},
        {"SecretString": json.dumps({"SNOWFLAKE_PRIVATE_KEY_PEM": "private-key-pem"})},
    ],
)
def test_load_backend_secret_rejects_missing_or_malformed_values(
    response: dict[str, Any],
) -> None:
    with pytest.raises(
        AwsSecretConfigurationError,
        match="AWS backend secret is unavailable or malformed",
    ):
        load_backend_secret("us-east-1", "cos-agent/qa/backend", FakeSecretsManagerClient(response))


def test_load_backend_secret_sanitizes_provider_errors() -> None:
    sensitive_value = "private-key-and-passphrase"
    client = FakeSecretsManagerClient(error=RuntimeError(sensitive_value))

    with pytest.raises(AwsSecretConfigurationError) as exception_info:
        load_backend_secret("us-east-1", "cos-agent/qa/backend", client)

    assert sensitive_value not in str(exception_info.value)
    assert exception_info.value.__cause__ is None


def test_fastapi_lifespan_applies_runtime_secret(monkeypatch) -> None:
    applied_settings: list[Settings] = []
    monkeypatch.setattr(
        main,
        "apply_aws_backend_secret",
        lambda runtime_settings: applied_settings.append(runtime_settings),
    )

    async def run_lifespan() -> None:
        async with main.lifespan(main.app):
            pass

    asyncio.run(run_lifespan())

    assert applied_settings == [main.settings]