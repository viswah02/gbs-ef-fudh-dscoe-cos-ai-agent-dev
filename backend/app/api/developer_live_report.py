"""Loopback-only service-account endpoints for local UI development."""

from collections.abc import AsyncIterator
from functools import lru_cache
from time import monotonic
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse

from app.api.agent import (
    _failed_turn_record,
    _safe_progress_event,
    _safe_text_delta,
    _sse_event,
    _turn_record,
)
from app.config import settings
from app.models.agent import AgentRunRequest, AgentRunResponse
from app.models.anomaly import AnomalyReportRequest, AnomalyReportResponse
from app.models.user import UserProfile
from app.services.anomaly_report import AnomalyReportService, get_anomaly_report_service
from app.services.audit_log import record_agent_request_completed, record_agent_request_failed
from app.services.conversation_log import conversation_log_writer
from app.services.cortex_agent import CortexAgentClient, CortexAgentError, parse_cortex_agent_sse
from app.services.response_shaping import shape_agent_response
from app.services.user_scope import get_user_scope_directory

developer_live_report_router = APIRouter(prefix="/api/development", tags=["development"])
service_account_agent_router = APIRouter(
    prefix="/api/dev-service-agent", tags=["development"]
)
_LOOPBACK_HOSTS = {"127.0.0.1", "::1"}


def require_loopback_live_report(request: Request) -> None:
    """Allow the local report reader only when explicitly enabled on loopback."""
    client_host = request.client.host if request.client else ""
    if not settings.developer_live_report_enabled or client_host not in _LOOPBACK_HOSTS:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")


@developer_live_report_router.post(
    "/anomalies/report",
    response_model=AnomalyReportResponse,
    dependencies=[Depends(require_loopback_live_report)],
)
async def get_development_anomaly_report(
    request: AnomalyReportRequest,
    report_service: Annotated[AnomalyReportService, Depends(get_anomaly_report_service)],
) -> AnomalyReportResponse:
    """Read published snapshots through the configured local service account."""
    return await report_service.get_report(request)


@lru_cache
def get_developer_service_account_agent_client() -> CortexAgentClient:
    """Build the same key-pair client used by the authenticated Agent route."""
    from app.api.agent import get_cortex_agent_client

    return get_cortex_agent_client()


def require_loopback_service_account_agent(request: Request) -> None:
    """Allow a server-identified Agent call only when explicitly enabled."""
    client_host = request.client.host if request.client else ""
    if (
        not settings.developer_service_account_enabled
        or not settings.developer_service_account_ntid
        or client_host not in _LOOPBACK_HOSTS
    ):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found.")


@service_account_agent_router.post(
    "/run",
    response_model=AgentRunResponse,
    dependencies=[Depends(require_loopback_service_account_agent)],
)
async def run_development_service_account_agent(
    request: AgentRunRequest,
    agent_client: Annotated[
        CortexAgentClient, Depends(get_developer_service_account_agent_client)
    ],
) -> AgentRunResponse:
    """Run Cortex Agent through the service account with a server-set NTID."""
    turn_id = str(uuid4())
    started_at = monotonic()
    conversation_id = request.conversation_id or str(uuid4())
    profile = await _developer_profile()
    try:
        response = await agent_client.run(
            request.message,
            request.conversation,
            settings.developer_service_account_ntid,
        )
    except (CortexAgentError, RuntimeError) as error:
        record_agent_request_failed(turn_id, _duration_ms(started_at))
        conversation_log_writer.schedule_turn(
            _failed_turn_record(
                turn_id,
                conversation_id,
                request,
                profile,
                error,
                _duration_ms(started_at),
                streamed=False,
            )
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Developer service-account Agent is unavailable.",
        ) from error

    shaped_response = shape_agent_response(
        response,
        conversation_id,
        confidence_routing_enabled=settings.confidence_routing_enabled,
    ).model_copy(update={"turn_id": turn_id})
    record_agent_request_completed(
        turn_id,
        shaped_response.outcome,
        status.HTTP_200_OK,
        _duration_ms(started_at),
    )
    conversation_log_writer.schedule_turn(
        _turn_record(
            turn_id,
            request,
            profile,
            response,
            shaped_response,
            _duration_ms(started_at),
            streamed=False,
        )
    )
    return shaped_response


@service_account_agent_router.post(
    "/run/stream",
    dependencies=[Depends(require_loopback_service_account_agent)],
)
async def run_development_service_account_agent_stream(
    request: AgentRunRequest,
    agent_client: Annotated[
        CortexAgentClient, Depends(get_developer_service_account_agent_client)
    ],
) -> StreamingResponse:
    """Stream a loopback-only Agent response with the server-configured NTID."""
    turn_id = str(uuid4())
    started_at = monotonic()
    conversation_id = request.conversation_id or str(uuid4())
    profile = await _developer_profile()

    async def events() -> AsyncIterator[str]:
        lines: list[str] = []
        event_name = ""
        data_lines: list[str] = []
        try:
            async for line in agent_client.iter_sse_lines(
                request.message,
                request.conversation,
                settings.developer_service_account_ntid,
            ):
                lines.append(line)
                if not line:
                    text_delta = _safe_text_delta(event_name, data_lines)
                    if text_delta:
                        yield _sse_event("delta", {"text": text_delta})
                    progress = _safe_progress_event(event_name, data_lines)
                    if progress:
                        yield _sse_event("progress", progress)
                    event_name = ""
                    data_lines = []
                elif line.startswith("event:"):
                    event_name = line.removeprefix("event:").strip()
                elif line.startswith("data:"):
                    data_lines.append(line.removeprefix("data:").lstrip())

            parsed = parse_cortex_agent_sse(lines)
            shaped_response = shape_agent_response(
                parsed,
                conversation_id,
                confidence_routing_enabled=settings.confidence_routing_enabled,
            ).model_copy(update={"turn_id": turn_id})
            record_agent_request_completed(
                turn_id,
                shaped_response.outcome,
                status.HTTP_200_OK,
                _duration_ms(started_at),
            )
            conversation_log_writer.schedule_turn(
                _turn_record(
                    turn_id,
                    request,
                    profile,
                    parsed,
                    shaped_response,
                    _duration_ms(started_at),
                    streamed=True,
                )
            )
            yield _sse_event("final", shaped_response.model_dump(mode="json"))
        except (CortexAgentError, RuntimeError) as error:
            record_agent_request_failed(turn_id, _duration_ms(started_at))
            conversation_log_writer.schedule_turn(
                _failed_turn_record(
                    turn_id,
                    conversation_id,
                    request,
                    profile,
                    error,
                    _duration_ms(started_at),
                    streamed=True,
                )
            )
            yield _sse_event("error", {"kind": "unavailable"})

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def _duration_ms(started_at: float) -> int:
    return round((monotonic() - started_at) * 1_000)


async def _developer_profile() -> UserProfile:
    """Resolve the configured developer NTID's governed scope for the conversation log."""
    scope = await get_user_scope_directory().resolve(settings.developer_service_account_ntid)
    return UserProfile(
        ntid=settings.developer_service_account_ntid,
        profile_code=scope.profile_code,
        scope_label=scope.label,
        allowed_markets=list(scope.markets),
    )