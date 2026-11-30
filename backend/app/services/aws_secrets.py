import json
from dataclasses import dataclass
from typing import Any, Protocol

import boto3

from app.config import Settings


class AwsSecretConfigurationError(RuntimeError):
    """Raised when the AWS backend secret cannot be loaded safely."""


class SecretsManagerClient(Protocol):
    def get_secret_value(self, *, SecretId: str) -> dict[str, Any]: ...


@dataclass(frozen=True)
class BackendSecret:
    snowflake_user: str
    snowflake_private_key_pem: str
    snowflake_private_key_passphrase: str
    ping_client_secret: str = ""


def apply_aws_backend_secret(
    settings: Settings,
    client: SecretsManagerClient | None = None,
) -> bool:
    """Load AWS-only Snowflake and identity-provider credentials into runtime settings."""
    if not settings.secrets_prefix:
        return False

    secret_id = f"{settings.secrets_prefix.rstrip('/')}/backend"
    secret = load_backend_secret(settings.aws_region, secret_id, client)
    settings.snowflake_user = secret.snowflake_user
    settings.snowflake_private_key_pem = secret.snowflake_private_key_pem
    settings.snowflake_private_key_passphrase = secret.snowflake_private_key_passphrase
    settings.snowflake_private_key_path = ""
    if secret.ping_client_secret:
        settings.ping_client_secret = secret.ping_client_secret
    return True


def load_backend_secret(
    region: str,
    secret_id: str,
    client: SecretsManagerClient | None = None,
) -> BackendSecret:
    """Retrieve and validate the environment-specific backend secret."""
    try:
        secrets_client = client or boto3.client("secretsmanager", region_name=region)
        response = secrets_client.get_secret_value(SecretId=secret_id)
        secret_string = response.get("SecretString")
        if not isinstance(secret_string, str):
            raise ValueError("SecretString is missing")
        payload = json.loads(secret_string)
        if not isinstance(payload, dict):
            raise ValueError("Secret payload is not an object")

        user = _required_string(payload, "SNOWFLAKE_USER")
        private_key = _required_string(payload, "SNOWFLAKE_PRIVATE_KEY_PEM")
        passphrase = payload.get("SNOWFLAKE_PRIVATE_KEY_PASSPHRASE", "")
        if not isinstance(passphrase, str):
            raise ValueError("Passphrase must be a string")
        ping_client_secret = payload.get("PING_CLIENT_SECRET", "")
        if not isinstance(ping_client_secret, str):
            raise ValueError("PING_CLIENT_SECRET must be a string")
        return BackendSecret(user, private_key, passphrase, ping_client_secret)
    except Exception:
        raise AwsSecretConfigurationError(
            "AWS backend secret is unavailable or malformed."
        ) from None


def _required_string(payload: dict[str, Any], key: str) -> str:
    value = payload.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{key} is missing")
    return value