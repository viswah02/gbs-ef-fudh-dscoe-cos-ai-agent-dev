from collections.abc import AsyncIterator

from fastapi.testclient import TestClient

from app.api.agent import _safe_progress_event, get_cortex_agent_client
from app.api.anomalies import get_anomaly_report_service
from app.api.developer_live_report import get_developer_service_account_agent_client
from app.auth.dependencies import AuthenticatedUser, get_authenticated_user
from app.config import settings
from app.main import app
from app.models.anomaly import AnomalyReportRequest, AnomalyReportResponse
from app.models.user import UserProfile
from app.services.cortex_agent import CortexAgentStreamResponse
from app.services.feedback_correlation import feedback_correlation_store

client = TestClient(app)


async def authenticated_user() -> AuthenticatedUser:
    return AuthenticatedUser(
        profile=UserProfile(
            ntid="TEST01",
            profile_code="DSCOE",
            scope_label="Global · all markets",
            allowed_markets=["Argentina", "Uruguay", "Paraguay", "France"],
        ),
        access_token="api-token",
    )


async def france_only_user() -> AuthenticatedUser:
    return AuthenticatedUser(
        profile=UserProfile(
            ntid="TEST02",
            profile_code="FRANCE",
            scope_label="France",
            allowed_markets=["France"],
        ),
        access_token="api-token",
    )


class SuccessfulAgentClient:
    async def run(
        self,
        message: str,
        conversation: list[object],
        ntid: str,
    ) -> CortexAgentStreamResponse:
        del message, conversation, ntid
        return CortexAgentStreamResponse(
            transcript="France is favorable in AP6.",
            confidence=0.9,
            sql=["SELECT period, market, variance FROM cos"],
            sources=["FUDH_DEV.CORTEX_AI.COS_MAJOR70_ANALYSIS"],
            query_ids=["query-1"],
            results=[
                {
                    "columns": ["PERIOD", "MARKET", "VARIANCE"],
                    "rows": [["AP6", "France", -100]],
                }
            ],
        )


class CapturingDeveloperAgentClient(SuccessfulAgentClient):
    def __init__(self) -> None:
        self.ntid: str | None = None

    async def run(
        self,
        message: str,
        conversation: list[object],
        ntid: str,
    ) -> CortexAgentStreamResponse:
        self.ntid = ntid
        return await super().run(message, conversation, ntid)


class SuccessfulStreamingAgentClient:
    async def iter_sse_lines(
        self,
        message: str,
        conversation: list[object],
        ntid: str,
    ) -> AsyncIterator[str]:
        del message, conversation, ntid
        yield "event: response.status"
        yield 'data: {"status":"in_progress"}'
        yield ""
        yield "event: response.thinking.delta"
        yield 'data: {"text":"Internal reasoning must not be displayed."}'
        yield ""
        yield "event: response.tool_use"
        yield 'data: {"tool_use_id":"tool-1","name":"analyst"}'
        yield ""
        yield "event: response.text.delta"
        yield 'data: {"text":"France is favorable in AP6."}'
        yield ""
        yield "event: response"
        yield (
            'data: {"status":"completed","content":[{"type":"text",'
            '"text":"France is favorable in AP6."}]}'
        )
        yield ""


class CapturingDeveloperStreamingAgentClient(SuccessfulStreamingAgentClient):
    def __init__(self) -> None:
        self.ntid: str | None = None

    async def iter_sse_lines(
        self,
        message: str,
        conversation: list[object],
        ntid: str,
    ) -> AsyncIterator[str]:
        self.ntid = ntid
        async for line in super().iter_sse_lines(message, conversation, ntid):
            yield line


class FeedbackAgentClient:
    def __init__(self) -> None:
        self.submission: dict[str, object] | None = None

    async def submit_feedback(
        self,
        positive: bool,
        categories: list[str],
        orig_request_id: str | None,
    ) -> None:
        self.submission = {
            "positive": positive,
            "categories": categories,
            "orig_request_id": orig_request_id,
        }


def test_agent_contract_requires_a_bearer_token() -> None:
    response = client.post("/api/agent/run", json={"message": "Show the AP6 variance."})

    assert response.status_code == 401
    assert response.json() == {"detail": "Authentication required."}


def test_developer_service_account_agent_is_hidden_without_explicit_gate(
    monkeypatch,
) -> None:
    monkeypatch.setattr(settings, "developer_service_account_enabled", False)
    loopback_client = TestClient(app, client=("127.0.0.1", 50_000))

    response = loopback_client.post(
        "/api/dev-service-agent/run",
        json={"message": "Show the AP6 variance."},
    )
    stream_response = loopback_client.post(
        "/api/dev-service-agent/run/stream",
        json={"message": "Show the AP6 variance."},
    )

    assert response.status_code == 404
    assert stream_response.status_code == 404


def test_developer_service_account_agent_uses_only_the_server_ntid(monkeypatch) -> None:
    configured_ntid = "SERVER_CONFIGURED_TEST_ID"
    monkeypatch.setattr(settings, "developer_service_account_enabled", True)
    monkeypatch.setattr(settings, "developer_service_account_ntid", configured_ntid)
    agent_client = CapturingDeveloperAgentClient()
    app.dependency_overrides[get_developer_service_account_agent_client] = lambda: agent_client
    loopback_client = TestClient(app, client=("127.0.0.1", 50_000))
    try:
        response = loopback_client.post(
            "/api/dev-service-agent/run",
            json={"message": "Show the AP6 variance."},
        )
        rejected_identity = loopback_client.post(
            "/api/dev-service-agent/run",
            json={"message": "Show the AP6 variance.", "ntid": "BROWSER_ID"},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert agent_client.ntid == configured_ntid
    assert rejected_identity.status_code == 422


def test_developer_service_account_agent_streams_using_only_server_ntid(monkeypatch) -> None:
    configured_ntid = "SERVER_CONFIGURED_TEST_ID"
    monkeypatch.setattr(settings, "developer_service_account_enabled", True)
    monkeypatch.setattr(settings, "developer_service_account_ntid", configured_ntid)
    agent_client = CapturingDeveloperStreamingAgentClient()
    app.dependency_overrides[get_developer_service_account_agent_client] = lambda: agent_client
    loopback_client = TestClient(app, client=("127.0.0.1", 50_000))
    try:
        response = loopback_client.post(
            "/api/dev-service-agent/run/stream",
            json={"message": "How is France performing?"},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert agent_client.ntid == configured_ntid
    assert '"phase": "analysis"' in response.text
    assert "Internal reasoning must not be displayed." in response.text
    assert 'event: delta\ndata: {"text": "France is favorable in AP6."}' in response.text
    assert "event: final" in response.text


def test_agent_contract_returns_unavailable_until_agent_is_configured(monkeypatch) -> None:
    monkeypatch.setattr(settings, "cortex_agent_name", "")
    app.dependency_overrides[get_authenticated_user] = authenticated_user
    try:
        response = client.post("/api/agent/run", json={"message": "Show the AP6 variance."})
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 503
    assert response.json() == {"detail": "Agent execution is unavailable."}


def test_agent_contract_returns_a_shaped_response() -> None:
    app.dependency_overrides[get_authenticated_user] = authenticated_user
    app.dependency_overrides[get_cortex_agent_client] = SuccessfulAgentClient
    try:
        response = client.post(
            "/api/agent/run",
            json={"message": "How is France performing?", "conversation_id": "conversation-1"},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    body = response.json()
    assert body.pop("turn_id")
    assert body == {
        "conversation_id": "conversation-1",
        "outcome": "answer",
        "summary": "France is favorable in AP6.",
        "table": {
            "columns": ["PERIOD", "MARKET", "VARIANCE"],
            "rows": [["AP6", "France", -100]],
        },
        "chart": {
            "chart_type": "heatmap",
            "title": "Variance by market and period",
            "data": [{"PERIOD": "AP6", "MARKET": "France", "VARIANCE": -100}],
        },
        "traceability": {
            "query": "SELECT period, market, variance FROM cos",
            "sources": ["FUDH_DEV.CORTEX_AI.COS_MAJOR70_ANALYSIS"],
            "query_ids": ["query-1"],
            "confidence": 0.9,
            "verified_query": False,
        },
        "presentation": {
            "status": None,
            "run_id": None,
            "request_id": None,
            "is_elicitation": False,
            "reasoning_available": False,
            "citations": [],
            "warnings": [],
            "tools": [],
            "chart_specs": [],
        },
    }


def test_agent_stream_contract_forwards_safe_activity_and_a_final_response() -> None:
    app.dependency_overrides[get_authenticated_user] = authenticated_user
    app.dependency_overrides[get_cortex_agent_client] = SuccessfulStreamingAgentClient
    try:
        response = client.post(
            "/api/agent/run/stream",
            json={"message": "How is France performing?"},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert "event: progress" in response.text
    assert '"phase": "planning"' in response.text
    assert "Planning the analysis." in response.text
    assert '"phase": "analysis"' in response.text
    assert "Internal reasoning must not be displayed." in response.text
    assert '"phase": "tool"' in response.text
    assert "Using a governed Agent tool." in response.text
    assert 'event: delta\ndata: {"text": "France is favorable in AP6."}' in response.text
    assert "event: final" in response.text
    assert '"summary": "France is favorable in AP6."' in response.text


def test_safe_progress_event_skips_whitespace_only_thinking_chunks() -> None:
    assert _safe_progress_event("response.thinking.delta", ['{"text":"\\n"}']) is None
    assert _safe_progress_event("response.thinking.delta", ['{"text":"\\n\\n"}']) is None
    assert _safe_progress_event("response.thinking.delta", ['{"text":""}']) is None
    assert _safe_progress_event("response.thinking.delta", ['{"text":"Let me check."}']) == {
        "phase": "analysis",
        "message": "Let me check.",
    }


def test_agent_contract_rejects_an_empty_message() -> None:
    app.dependency_overrides[get_authenticated_user] = authenticated_user
    try:
        response = client.post("/api/agent/run", json={"message": ""})
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 422


def test_agent_contract_rejects_client_supplied_identity_claims() -> None:
    app.dependency_overrides[get_authenticated_user] = authenticated_user
    try:
        response = client.post(
            "/api/agent/run",
            json={"message": "Show the AP6 variance.", "ntid": "untrusted-user"},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 422


def test_anomalies_contract_requires_a_bearer_token() -> None:
    response = client.post("/api/anomalies/report", json={})

    assert response.status_code == 401
    assert response.json() == {"detail": "Authentication required."}


def test_feedback_contract_requires_a_bearer_token() -> None:
    response = client.post(
        "/api/feedback",
        json={"conversation_id": "conversation-1", "rating": "helpful"},
    )

    assert response.status_code == 401
    assert response.json() == {"detail": "Authentication required."}


def test_feedback_contract_accepts_fixed_code_feedback() -> None:
    agent_client = FeedbackAgentClient()
    feedback_correlation_store.record("conversation-1", "TEST01", "snowflake-request-1")
    app.dependency_overrides[get_authenticated_user] = authenticated_user
    app.dependency_overrides[get_cortex_agent_client] = lambda: agent_client
    try:
        response = client.post(
            "/api/feedback",
            json={
                "conversation_id": "conversation-1",
                "rating": "not_helpful",
                "reason": "incorrect_result",
            },
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    body = response.json()
    assert body["accepted"] is True
    assert body["cortex_submitted"] is True
    assert isinstance(body["feedback_id"], str)
    assert body["feedback_id"]
    assert agent_client.submission == {
        "positive": False,
        "categories": ["Incorrect result"],
        "orig_request_id": "snowflake-request-1",
    }


def test_feedback_contract_rejects_free_text_and_identity_fields() -> None:
    app.dependency_overrides[get_authenticated_user] = authenticated_user
    app.dependency_overrides[get_cortex_agent_client] = FeedbackAgentClient
    try:
        response = client.post(
            "/api/feedback",
            json={
                "conversation_id": "conversation-1",
                "rating": "helpful",
                "comment": "The result includes my personal details.",
                "ntid": "untrusted-user",
            },
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 422


class SuccessfulAnomalyReportService:
    async def get_report(self, request: AnomalyReportRequest) -> AnomalyReportResponse:
        if request.basis == "PTD":
            return AnomalyReportResponse(
                outcome="not_supported",
                period=request.period,
                basis=request.basis,
                scope=request.scope,
                source_mode="live",
                message=(
                    "PTD anomaly reporting is not available yet. The current anomaly "
                    "outcome model classifies YTD variance only."
                ),
            )
        return AnomalyReportResponse(
            outcome="ready",
            period=request.period,
            basis=request.basis,
            scope=request.scope,
            source_mode="live",
            refresh_run_id="refresh-run-1",
            summary="Published AP6 YTD snapshot.",
        )


def test_anomaly_report_contract_returns_a_live_report() -> None:
    app.dependency_overrides[get_authenticated_user] = authenticated_user
    app.dependency_overrides[get_anomaly_report_service] = SuccessfulAnomalyReportService
    try:
        response = client.post(
            "/api/anomalies/report",
            json={
                "period": "AP6",
                "basis": "YTD",
                "scope": {"level": "cluster", "value": "LATAM"},
            },
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.json() == {
        "outcome": "ready",
        "period": "AP6",
        "basis": "YTD",
        "scope": {"level": "cluster", "value": "LATAM"},
        "source_mode": "live",
        "refresh_run_id": "refresh-run-1",
        "last_updated_at": None,
        "materialization_query_id": None,
        "materialization_query_sql": None,
        "message": None,
        "summary": "Published AP6 YTD snapshot.",
        "kpis": None,
        "influences": [],
        "sections": [],
        "traceability": None,
    }


def test_anomaly_report_contract_marks_ptd_as_not_supported() -> None:
    app.dependency_overrides[get_authenticated_user] = authenticated_user
    app.dependency_overrides[get_anomaly_report_service] = SuccessfulAnomalyReportService
    try:
        response = client.post("/api/anomalies/report", json={"basis": "PTD"})
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.json() == {
        "outcome": "not_supported",
        "period": "AP6",
        "basis": "PTD",
        "scope": {"level": "global", "value": None},
        "source_mode": "live",
        "refresh_run_id": None,
        "last_updated_at": None,
        "materialization_query_id": None,
        "materialization_query_sql": None,
        "message": (
            "PTD anomaly reporting is not available yet. The current anomaly "
            "outcome model classifies YTD variance only."
        ),
        "summary": None,
        "kpis": None,
        "influences": [],
        "sections": [],
        "traceability": None,
    }


def test_anomaly_report_contract_rejects_client_identity_fields() -> None:
    app.dependency_overrides[get_authenticated_user] = authenticated_user
    try:
        response = client.post(
            "/api/anomalies/report",
            json={"basis": "YTD", "ntid": "untrusted-user"},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 422


def test_current_user_contract_requires_a_bearer_token() -> None:
    response = client.get("/api/auth/me")

    assert response.status_code == 401
    assert response.json() == {"detail": "Authentication required."}


def test_current_user_contract_returns_the_token_derived_profile() -> None:
    app.dependency_overrides[get_authenticated_user] = authenticated_user
    try:
        response = client.get("/api/auth/me")
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.json() == {
        "ntid": "TEST01",
        "name": None,
        "profile_code": "DSCOE",
        "scope_label": "Global · all markets",
        "allowed_markets": ["Argentina", "Uruguay", "Paraguay", "France"],
        "is_admin": False,
    }


def test_anomaly_report_contract_refuses_an_unauthorized_market_scope() -> None:
    app.dependency_overrides[get_authenticated_user] = france_only_user
    app.dependency_overrides[get_anomaly_report_service] = SuccessfulAnomalyReportService
    try:
        response = client.post(
            "/api/anomalies/report",
            json={
                "period": "AP6",
                "basis": "YTD",
                "scope": {"level": "market", "value": "Argentina"},
            },
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 403
    assert response.json() == {
        "detail": "This reporting scope is outside your authorized markets."
    }


def test_anomaly_report_contract_refuses_an_unauthorized_cluster_scope() -> None:
    """A France-only caller cannot widen a request to the LATAM cluster."""
    app.dependency_overrides[get_authenticated_user] = france_only_user
    app.dependency_overrides[get_anomaly_report_service] = SuccessfulAnomalyReportService
    try:
        response = client.post(
            "/api/anomalies/report",
            json={
                "period": "AP6",
                "basis": "YTD",
                "scope": {"level": "cluster", "value": "LATAM"},
            },
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 403
    assert response.json() == {
        "detail": "This reporting scope is outside your authorized markets."
    }


def test_anomaly_report_contract_refuses_an_unauthorized_global_scope() -> None:
    """A France-only caller cannot request the default global scope."""
    app.dependency_overrides[get_authenticated_user] = france_only_user
    app.dependency_overrides[get_anomaly_report_service] = SuccessfulAnomalyReportService
    try:
        response = client.post(
            "/api/anomalies/report",
            json={"period": "AP6", "basis": "YTD"},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 403
    assert response.json() == {
        "detail": "This reporting scope is outside your authorized markets."
    }
