from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

_REPOSITORY_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Application settings loaded from environment variables. See .env.example."""

    model_config = SettingsConfigDict(
        env_file=_REPOSITORY_ROOT / ".env",
        extra="ignore",
    )

    backend_port: int = 8000
    aws_region: str = "us-east-1"
    secrets_prefix: str = ""
    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
        # HTTPS variant: local Vite dev server run behind @vitejs/plugin-basic-ssl
        # to match a PingFederate redirect_uri registered with an https scheme.
        "https://localhost:5173",
        "https://127.0.0.1:5173",
    ]

    # Snowflake service account for user-visible Agent calls and administrative work.
    snowflake_account: str = ""
    snowflake_host: str = ""
    snowflake_user: str = ""
    snowflake_warehouse: str = ""
    snowflake_database: str = ""
    snowflake_schema: str = ""
    snowflake_role: str = ""
    snowflake_auth_mode: Literal["pat", "key_pair", "external_oauth"] = "key_pair"
    snowflake_pat_token_secret: str = ""
    snowflake_private_key_path: str = ""
    snowflake_private_key_pem: str = ""
    snowflake_private_key_passphrase: str = ""
    snowflake_oauth_token_endpoint: str = ""
    snowflake_oauth_client_id: str = ""
    snowflake_oauth_client_secret: str = ""
    snowflake_oauth_scope: str = ""

    # DEFERRED: Microsoft Entra ID on-behalf-of exchange for delegated Snowflake
    # identity. Not used by the PoC; retained for the higher-assurance upgrade.
    snowflake_exchange_token_endpoint: str = ""
    snowflake_exchange_client_id: str = ""
    snowflake_exchange_client_secret: str = ""
    snowflake_exchange_scope: str = ""

    # Cortex Analyst
    cortex_agent_database: str = ""
    cortex_agent_schema: str = ""
    cortex_agent_name: str = ""
    cortex_agent_version: str = "DEFAULT"
    cortex_semantic_view: str = ""
    cortex_analyst_model: str = ""
    confidence_routing_enabled: bool = False

    # UAT conversation logging in the configured schema. Records market scope, never NTID.
    conversation_logging_enabled: bool = False

    # Microsoft Entra ID OIDC API token validation
    entra_audience: str = ""
    entra_jwks_uri: str = ""
    entra_issuer: str = ""
    entra_ntid_claim: str = "preferred_username"
    entra_name_claim: str = "name"
    entra_jwks_cache_seconds: int = 3600

    # Application identity provider selection. Startup-only; never selected from
    # browser input. "entra" is the current default; "pingfederate" is the target.
    auth_provider: Literal["entra", "pingfederate"] = "entra"

    # PingFederate OAuth 2.0 Authorization Code + PKCE (target identity provider).
    # The dev client issues opaque access tokens, resolved via introspection only.
    ping_authorization_endpoint: str = ""
    ping_token_endpoint: str = ""
    ping_revocation_endpoint: str = ""
    ping_client_id: str = ""
    ping_client_secret: str = ""
    ping_redirect_uri: str = ""
    ping_scopes: str = "openid"
    ping_introspection_endpoint: str = ""
    ping_ntid_claim: str = "sub"
    ping_name_claim: str = "name"

    # Provider-neutral backend-owned session cookie (opaque identifier only;
    # provider tokens are never sent to the browser).
    session_cookie_name: str = "cos_session"
    session_csrf_cookie_name: str = "cos_csrf"
    session_idle_seconds: int = 1800
    session_absolute_seconds: int = 28800
    # Local-only: disable the Secure cookie flag for plain http://localhost testing.
    session_cookie_secure: bool = True
    frontend_post_login_redirect: str = "http://localhost:5173/"

    mcp_enabled: bool = False
    mcp_public_url: str = ""
    mcp_required_scope: str = "cos.access"

    # DEFERRED: enables delegated Snowflake identity only after the documented
    # validation succeeds. The PoC runs on the service account instead.
    snowflake_external_oauth_enabled: bool = False

    # Local development only. Enables a loopback route that reads published
    # snapshots through the service account without an Entra user token.
    developer_live_report_enabled: bool = False

    # Local development only. Runs the Agent through the service account on
    # loopback with this server-configured synthetic/test identity.
    developer_service_account_enabled: bool = False
    developer_service_account_ntid: str = ""

    # In-memory, per-process rate limits (fixed window). See app/services/rate_limiter.py.
    rate_limit_login_max_requests: int = 10
    rate_limit_login_window_seconds: int = 60
    rate_limit_agent_max_requests: int = 20
    rate_limit_agent_window_seconds: int = 300

    def model_post_init(self, __context: object) -> None:
        """Resolve local key files consistently regardless of the launch directory."""
        if not self.snowflake_private_key_path:
            return
        key_path = Path(self.snowflake_private_key_path).expanduser()
        if not key_path.is_absolute():
            self.snowflake_private_key_path = str(_REPOSITORY_ROOT / key_path)


settings = Settings()
