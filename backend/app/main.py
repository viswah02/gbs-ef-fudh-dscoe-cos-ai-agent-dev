import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.agent import router as agent_router
from app.api.anomalies import router as anomalies_router
from app.api.auth import router as auth_router
from app.api.developer_live_report import (
    developer_live_report_router,
    service_account_agent_router,
)
from app.api.feedback import router as feedback_router
from app.api.health import router as health_router
from app.api.mcp import create_mcp_server
from app.auth.provider import get_identity_provider
from app.config import settings
from app.services.aws_secrets import apply_aws_backend_secret

logging.basicConfig(level=logging.INFO, format="%(message)s")

mcp_server = create_mcp_server(settings) if settings.mcp_enabled else None
mcp_app = mcp_server.streamable_http_app() if mcp_server else None


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Load worker-local runtime credentials before accepting requests."""
    await asyncio.to_thread(apply_aws_backend_secret, settings)
    # Runs after the secret load because PING_CLIENT_SECRET arrives from Secrets Manager.
    _require_configured_identity_provider()
    if mcp_server:
        async with mcp_server.session_manager.run():
            yield
    else:
        yield


def _require_configured_identity_provider() -> None:
    """Fail startup, not first request, on an unconfigured auth provider."""
    if settings.auth_provider != "pingfederate":
        return
    if not all(
        (
            settings.ping_authorization_endpoint,
            settings.ping_token_endpoint,
            settings.ping_client_id,
            settings.ping_client_secret,
            settings.ping_redirect_uri,
            settings.ping_introspection_endpoint,
        )
    ):
        raise RuntimeError(
            "AUTH_PROVIDER=pingfederate requires the PING_* settings to be configured."
        )
    get_identity_provider()


app = FastAPI(title="Pfizer CoS Agent", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health_router)
app.include_router(agent_router)
app.include_router(developer_live_report_router)
app.include_router(service_account_agent_router)
app.include_router(anomalies_router)
app.include_router(auth_router)
app.include_router(feedback_router)

if mcp_app:
    app.mount("/api/mcp", mcp_app)

    @app.get("/.well-known/oauth-protected-resource/api/mcp", include_in_schema=False)
    @app.get("/.well-known/oauth-protected-resource/api/mcp/", include_in_schema=False)
    async def mcp_resource_metadata() -> dict:
        return {
            "resource": settings.mcp_public_url,
            "authorization_servers": [settings.entra_issuer],
            "scopes_supported": [settings.mcp_required_scope],
        }
