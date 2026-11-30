"""Per-user OAuth MCP bridge to the existing governed CoS Agent execution path."""

from urllib.parse import urlsplit

from fastapi import HTTPException
from jose import jwt
from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.auth.provider import AccessToken
from mcp.server.auth.settings import AuthSettings
from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from pydantic import Field

from app.api.agent import _agent_rate_limiter, get_cortex_agent_client, run_agent
from app.auth.dependencies import AuthenticatedUser, EntraTokenValidator, with_market_scope
from app.config import Settings
from app.models.agent import AgentRunRequest
from app.models.user import UserProfile
from app.services.user_scope import get_user_scope_directory


class CoSAccessToken(AccessToken):
    profile: UserProfile = Field(exclude=True, repr=False)


class CoSTokenVerifier:
    def __init__(self, app_settings: Settings) -> None:
        self._settings = app_settings
        self._validator = EntraTokenValidator(app_settings)

    async def verify_token(self, token: str) -> CoSAccessToken | None:
        try:
            user = await self._validator.validate(token)
        except HTTPException:
            return None
        claims = jwt.get_unverified_claims(token)
        delegated_scopes = claims.get("scp")
        if not isinstance(delegated_scopes, str):
            return None
        scopes = delegated_scopes.split()
        if self._settings.mcp_required_scope not in scopes:
            return None
        client_id = claims.get("azp") or claims.get("appid")
        if not isinstance(client_id, str) or not client_id:
            return None
        return CoSAccessToken(
            token=token,
            client_id=client_id,
            scopes=scopes,
            expires_at=claims.get("exp"),
            resource=self._settings.mcp_public_url,
            profile=user.profile,
        )


def create_mcp_server(app_settings: Settings) -> FastMCP:
    public_url = urlsplit(app_settings.mcp_public_url)
    if (
        public_url.scheme != "https"
        or not public_url.hostname
        or public_url.username
        or public_url.password
        or public_url.path != "/api/mcp/"
        or public_url.query
        or public_url.fragment
        or not app_settings.mcp_required_scope.strip()
        or not all(
            (
                app_settings.entra_audience,
                app_settings.entra_issuer,
                app_settings.entra_jwks_uri,
            )
        )
    ):
        raise RuntimeError("MCP requires an HTTPS /api/mcp/ URL and Entra API configuration.")
    server = FastMCP(
        "Pfizer CoS",
        stateless_http=True,
        json_response=True,
        streamable_http_path="/",
        token_verifier=CoSTokenVerifier(app_settings),
        auth=AuthSettings(
            issuer_url=app_settings.entra_issuer,
            resource_server_url=app_settings.mcp_public_url,
            required_scopes=[app_settings.mcp_required_scope],
            validate_token_resource=False,
        ),
        transport_security=TransportSecuritySettings(
            enable_dns_rebinding_protection=True,
            allowed_hosts=[public_url.netloc],
            allowed_origins=[f"{public_url.scheme}://{public_url.netloc}"],
        ),
    )

    @server.tool(
        name="cos-analysis",
        title="Cost of Sales analysis",
        description=(
            "Ask Pfizer CoS questions about actual versus budget, MPG/product performance, "
            "unit costs, price-versus-volume drivers, or governed anomalies and tickets. "
            "Returns only the authenticated caller's governed market data. "
            "Not for non-CoS questions or raw-data exports."
        ),
        annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False),
    )
    async def analyze_cost_of_sales(request: AgentRunRequest) -> dict:
        access = get_access_token()
        if not isinstance(access, CoSAccessToken):
            raise ToolError("Authentication required.")
        try:
            user = await with_market_scope(
                AuthenticatedUser(profile=access.profile, access_token=""),
                get_user_scope_directory(),
            )
            if not user.profile.allowed_markets:
                raise ToolError("No active market entitlement is available for this account.")
            await _agent_rate_limiter.check(user.profile.ntid)
            response = await run_agent(request, get_cortex_agent_client(), user)
        except HTTPException as error:
            if error.status_code == 429:
                raise ToolError("Too many requests. Please try again shortly.") from None
            raise ToolError("CoS analysis is unavailable.") from None
        except RuntimeError:
            raise ToolError("CoS analysis is unavailable.") from None
        return {
            "conversation_id": response.conversation_id,
            "turn_id": response.turn_id,
            "outcome": response.outcome,
            "summary": response.summary,
            "table": response.table.model_dump(mode="json") if response.table else None,
            "sources": response.traceability.sources,
            "query_ids": response.traceability.query_ids,
        }

    return server