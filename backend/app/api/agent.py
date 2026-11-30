import json
from collections.abc import AsyncIterator
from time import monotonic
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse

from app.auth.dependencies import AuthenticatedUser, get_authenticated_user
from app.config import settings
from app.models.agent import AgentRunRequest, AgentRunResponse
from app.models.user import UserProfile
from app.services.audit_log import record_agent_request_completed, record_agent_request_failed
from app.services.conversation_log import (
    ConversationTurnRecord,
    conversation_log_writer,
)
from app.services.cortex_agent import (
    CortexAgentClient,
    CortexAgentError,
    CortexAgentStreamResponse,
    parse_cortex_agent_sse,
    token_totals,
)
from app.services.feedback_correlation import feedback_correlation_store
from app.services.rate_limiter import RateLimiter, rate_limit_by_ntid
from app.services.response_shaping import shape_agent_response

router = APIRouter(prefix="/api/agent", tags=["agent"])

# Each call is tens of seconds of Cortex Agent/LLM orchestration; cap per-NTID usage.
_agent_rate_limiter = RateLimiter(
    settings.rate_limit_agent_max_requests, settings.rate_limit_agent_window_seconds
)


def get_cortex_agent_client() -> CortexAgentClient:
    return CortexAgentClient(settings)


@router.post(
    "/run",
    response_model=AgentRunResponse,
    dependencies=[Depends(rate_limit_by_ntid(_agent_rate_limiter))],
)
async def run_agent(
    request: AgentRunRequest,
    agent_client: Annotated[CortexAgentClient, Depends(get_cortex_agent_client)],
    authenticated_user: Annotated[AuthenticatedUser, Depends(get_authenticated_user)],
) -> AgentRunResponse:
    """Run the configured Cortex Agent with browser-provided conversation context."""
    turn_id = str(uuid4())
    started_at = monotonic()
    conversation_id = request.conversation_id or str(uuid4())
    try:
        response = await agent_client.run(
            request.message,
            request.conversation,
            authenticated_user.profile.ntid,
        )
    except (CortexAgentError, RuntimeError) as error:
        record_agent_request_failed(turn_id, _duration_ms(started_at))
        conversation_log_writer.schedule_turn(
            _failed_turn_record(
                turn_id,
                conversation_id,
                request,
                authenticated_user.profile,
                error,
                _duration_ms(started_at),
                streamed=False,
            )
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Agent execution is unavailable.",
        ) from error

    shaped_response = shape_agent_response(
        response,
        conversation_id,
        confidence_routing_enabled=settings.confidence_routing_enabled,
    ).model_copy(update={"turn_id": turn_id})
    feedback_correlation_store.record(
        shaped_response.conversation_id,
        authenticated_user.profile.ntid,
        response.request_id,
    )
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
            authenticated_user.profile,
            response,
            shaped_response,
            _duration_ms(started_at),
            streamed=False,
        )
    )
    return shaped_response


@router.post("/run/stream", dependencies=[Depends(rate_limit_by_ntid(_agent_rate_limiter))])
async def run_agent_stream(
    request: AgentRunRequest,
    agent_client: Annotated[CortexAgentClient, Depends(get_cortex_agent_client)],
    authenticated_user: Annotated[AuthenticatedUser, Depends(get_authenticated_user)],
) -> StreamingResponse:
    """Stream safe Agent progress events followed by one shaped final response."""
    turn_id = str(uuid4())
    started_at = monotonic()
    conversation_id = request.conversation_id or str(uuid4())

    async def events() -> AsyncIterator[str]:
        lines: list[str] = []
        event_name = ""
        data_lines: list[str] = []
        try:
            async for line in agent_client.iter_sse_lines(
                request.message,
                request.conversation,
                authenticated_user.profile.ntid,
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
            feedback_correlation_store.record(
                conversation_id,
                authenticated_user.profile.ntid,
                parsed.request_id,
            )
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
                    authenticated_user.profile,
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
                    authenticated_user.profile,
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


def _safe_progress_event(event_name: str, data_lines: list[str]) -> dict[str, str] | None:
    """Project Agent SSE events into bounded activity updates for the chat UI.

    This is an internal tool for a small pool of users, so the Agent's own
    thinking text is relayed verbatim to make execution progress legible
    rather than collapsed into a generic "Analyzing" placeholder.
    """
    if event_name == "response.status":
        return {"phase": "planning", "message": "Planning the analysis."}
    if event_name == "response.thinking.delta":
        thinking_text = _extract_text(data_lines)
        # Whitespace-only chunks (common between thinking sentences) carry no
        # displayable content and would fail the client's non-blank-message check.
        if not thinking_text or not thinking_text.strip():
            return None
        return {"phase": "analysis", "message": thinking_text}
    if event_name == "response.tool_use":
        return {
            "phase": "tool",
            "message": f"Using {_safe_tool_label(data_lines)}.",
        }
    if event_name == "response.tool_result.status":
        return {"phase": "query", "message": "Executing the governed query."}
    if event_name == "response.tool_result.analyst.delta":
        return {"phase": "query", "message": "Preparing the governed result."}
    if event_name == "response.table":
        return {"phase": "result", "message": "Preparing the result table."}
    if event_name == "response.chart":
        return {"phase": "result", "message": "Preparing the chart."}
    if event_name == "response.text.delta":
        return {"phase": "answer", "message": "Drafting the answer."}
    if event_name == "response.warning":
        return {"phase": "warning", "message": "The Agent reported a non-fatal warning."}
    return None


def _safe_text_delta(event_name: str, data_lines: list[str]) -> str | None:
    """Return only the documented user-visible Agent answer delta."""
    if event_name != "response.text.delta":
        return None
    return _extract_text(data_lines)


def _extract_text(data_lines: list[str]) -> str | None:
    try:
        payload = json.loads("\n".join(data_lines))
    except json.JSONDecodeError:
        return None
    if not isinstance(payload, dict):
        return None
    text = payload.get("text")
    if not isinstance(text, str) or not text or len(text) > 8_000:
        return None
    return text


def _safe_tool_label(data_lines: list[str]) -> str:
    try:
        payload = json.loads("\n".join(data_lines))
    except json.JSONDecodeError:
        return "a governed Agent tool"
    if not isinstance(payload, dict):
        return "a governed Agent tool"
    tool_type = payload.get("tool_type") or payload.get("type")
    if tool_type == "cortex_analyst_text_to_sql":
        return "Cortex Analyst"
    if tool_type == "cortex_search":
        return "Cortex Search"
    return "a governed Agent tool"


def _sse_event(event_name: str, payload: object) -> str:
    return f"event: {event_name}\ndata: {json.dumps(payload)}\n\n"


def _duration_ms(started_at: float) -> int:
    return round((monotonic() - started_at) * 1_000)


def _turn_record(
    turn_id: str,
    request: AgentRunRequest,
    profile: UserProfile,
    response: CortexAgentStreamResponse,
    shaped_response: AgentRunResponse,
    duration_ms: int,
    streamed: bool,
) -> ConversationTurnRecord:
    """Capture the full Agent turn, including evidence a routed answer does not show."""
    table = shaped_response.table
    tokens = token_totals(response.usage)
    return ConversationTurnRecord(
        turn_id=turn_id,
        conversation_id=shaped_response.conversation_id,
        turn_index=_turn_index(request),
        duration_ms=duration_ms,
        streamed=streamed,
        outcome=shaped_response.outcome,
        question_text=request.message,
        answer_text=response.transcript,
        reasoning_text=response.reasoning,
        generated_sql=list(response.sql),
        semantic_sources=list(response.sources),
        snowflake_query_ids=list(response.query_ids),
        snowflake_request_id=response.request_id,
        run_id=response.run_id,
        agent_version=settings.cortex_agent_version,
        confidence=response.confidence,
        verified_query=response.verified_query,
        is_elicitation=response.is_elicitation,
        result_row_count=len(table.rows) if table else None,
        result_column_count=len(table.columns) if table else None,
        had_table=table is not None,
        had_chart=shaped_response.chart is not None,
        warnings=[dict(warning) for warning in response.warnings],
        tools=[dict(tool) for tool in response.tools],
        citations=[dict(citation) for citation in response.citations],
        input_tokens=tokens.input_tokens,
        cached_input_tokens=tokens.cached_input_tokens,
        output_tokens=tokens.output_tokens,
        total_tokens=tokens.total_tokens,
        models=tokens.models,
        token_usage=response.usage,
        **_scope_fields(profile),
    )


def _failed_turn_record(
    turn_id: str,
    conversation_id: str,
    request: AgentRunRequest,
    profile: UserProfile,
    error: Exception,
    duration_ms: int,
    streamed: bool,
) -> ConversationTurnRecord:
    return ConversationTurnRecord(
        turn_id=turn_id,
        conversation_id=conversation_id,
        turn_index=_turn_index(request),
        duration_ms=duration_ms,
        streamed=streamed,
        outcome="error",
        error_kind=type(error).__name__,
        http_status=status.HTTP_503_SERVICE_UNAVAILABLE,
        question_text=request.message,
        agent_version=settings.cortex_agent_version,
        **_scope_fields(profile),
    )


def _scope_fields(profile: UserProfile) -> dict[str, object]:
    """The caller's governed entitlement. Deliberately never the NTID."""
    return {
        "profile_code": profile.profile_code,
        "scope_label": profile.scope_label,
        "allowed_markets": list(profile.allowed_markets),
    }


def _turn_index(request: AgentRunRequest) -> int:
    return sum(1 for message in request.conversation if message.role == "user")