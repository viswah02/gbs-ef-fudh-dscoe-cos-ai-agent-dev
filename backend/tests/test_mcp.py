import asyncio
import time
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from jose import jwt
from mcp.server.auth.middleware.auth_context import auth_context_var
from mcp.server.auth.middleware.bearer_auth import AuthenticatedUser as MCPUser
from starlette.testclient import TestClient

from app.api import mcp as mcp_api
from app.auth.dependencies import AuthenticatedUser
from app.config import Settings
from app.models.agent import AgentRunRequest
from app.models.user import UserProfile
from app.services.cortex_agent import CortexAgentStreamResponse
from app.services.user_scope import UNRESOLVED_SCOPE, UserScope


def mcp_settings(**overrides) -> Settings:
    return Settings(
        _env_file=None,
        **{
            "mcp_public_url": "https://testserver/api/mcp/",
            "entra_audience": "cos-api",
            "entra_issuer": "https://issuer.example/tenant/v2.0",
            "entra_jwks_uri": "https://issuer.example/keys",
            **overrides,
        },
    )


def test_mcp_rejects_missing_api_configuration():
    with pytest.raises(RuntimeError, match="Entra API configuration"):
        mcp_api.create_mcp_server(mcp_settings(entra_audience=""))


def test_mcp_rejects_non_https_url():
    with pytest.raises(RuntimeError):
        mcp_api.create_mcp_server(mcp_settings(mcp_public_url="http://testserver/api/mcp/"))


@pytest.mark.parametrize("scope", [None, "other.access", "cos.access"])
def test_verifier_requires_validated_delegated_scope(scope):
    async def check():
        verifier = mcp_api.CoSTokenVerifier(mcp_settings())
        verifier._validator.validate = AsyncMock(
            return_value=AuthenticatedUser(profile=UserProfile(ntid="TEST01"), access_token="")
        )
        claims = {"azp": "copilot-client", "exp": int(time.time()) + 600}
        if scope is not None:
            claims["scp"] = scope
        token = jwt.encode(claims, "test-secret", algorithm="HS256")
        result = await verifier.verify_token(token)
        assert bool(result) == (scope == "cos.access")
        verifier._validator.validate.assert_awaited_once_with(token)

    asyncio.run(check())


def test_invalid_token_does_not_get_an_identity():
    async def check():
        verifier = mcp_api.CoSTokenVerifier(mcp_settings())
        verifier._validator.validate = AsyncMock(side_effect=HTTPException(401))
        assert await verifier.verify_token("invalid") is None

    asyncio.run(check())


def test_mcp_transport_requires_bearer_authentication():
    server = mcp_api.create_mcp_server(mcp_settings())
    with TestClient(server.streamable_http_app()) as client:
        response = client.post("/", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        assert response.status_code == 401
        assert "resource_metadata=" in response.headers["WWW-Authenticate"]


def test_tool_propagates_validated_identity_and_blocks_unresolved_scope(monkeypatch):
    async def check():
        server = mcp_api.create_mcp_server(mcp_settings())
        directory = AsyncMock()
        directory.resolve.return_value = UserScope(profile_code="FRANCE", markets=("France",))
        agent = AsyncMock()
        agent.run.return_value = CortexAgentStreamResponse(
            transcript="France result.", sources=["COS_MAJOR70_ANALYSIS"]
        )
        limiter = AsyncMock()
        monkeypatch.setattr(mcp_api, "get_user_scope_directory", lambda: directory)
        monkeypatch.setattr(mcp_api, "get_cortex_agent_client", lambda: agent)
        monkeypatch.setattr(mcp_api, "_agent_rate_limiter", limiter)
        access = mcp_api.CoSAccessToken(
            token="test-token",
            client_id="copilot-client",
            scopes=["cos.access"],
            profile=UserProfile(ntid="TEST01"),
        )
        auth_context = auth_context_var.set(MCPUser(access))
        try:
            result = await server.call_tool(
                "cos-analysis", {"request": {"message": "Show CoS performance"}}
            )
            assert "France result." in str(result)
            agent.run.assert_awaited_once_with("Show CoS performance", [], "TEST01")
            limiter.check.assert_awaited_once_with("TEST01")
            assert "test-token" not in str(result)
            directory.resolve.return_value = UNRESOLVED_SCOPE
            with pytest.raises(Exception, match="No active market entitlement"):
                await server.call_tool("cos-analysis", {"request": {"message": "Try again"}})
            assert agent.run.await_count == 1
        finally:
            auth_context_var.reset(auth_context)

    asyncio.run(check())


def test_tool_schema_excludes_authorization_inputs():
    async def check():
        tools = await mcp_api.create_mcp_server(mcp_settings()).list_tools()
        assert [tool.name for tool in tools] == ["cos-analysis"]
        schema = tools[0].inputSchema
        assert "ntid" not in str(schema)
        assert "allowed_markets" not in str(schema)
        with pytest.raises(ValueError):
            AgentRunRequest(message="Question", ntid="SOMEONEELSE")

    asyncio.run(check())


def test_authenticated_http_tool_call_keeps_user_context(monkeypatch):
    server = mcp_api.create_mcp_server(mcp_settings())
    access = mcp_api.CoSAccessToken(
        token="test-token",
        client_id="copilot-client",
        scopes=["cos.access"],
        profile=UserProfile(ntid="TESTHTTP"),
    )
    monkeypatch.setattr(server._token_verifier, "verify_token", AsyncMock(return_value=access))
    directory = AsyncMock()
    directory.resolve.return_value = UserScope(profile_code="FRANCE", markets=("France",))
    agent = AsyncMock()
    agent.run.return_value = CortexAgentStreamResponse(transcript="Authorized HTTP result.")
    monkeypatch.setattr(mcp_api, "get_user_scope_directory", lambda: directory)
    monkeypatch.setattr(mcp_api, "get_cortex_agent_client", lambda: agent)
    monkeypatch.setattr(mcp_api, "_agent_rate_limiter", AsyncMock())
    with TestClient(server.streamable_http_app(), base_url="https://testserver") as client:
        response = client.post(
            "/",
            headers={
                "Authorization": "Bearer test-token",
                "Accept": "application/json, text/event-stream",
            },
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "cos-analysis",
                    "arguments": {"request": {"message": "Show CoS performance"}},
                },
            },
        )
        assert response.status_code == 200
        result = response.json()["result"]
        assert not result.get("isError", False)
        assert "Authorized HTTP result." in str(result)
        assert "test-token" not in str(result)
        agent.run.assert_awaited_once_with("Show CoS performance", [], "TESTHTTP")
        directory.resolve.assert_awaited_once_with("TESTHTTP")