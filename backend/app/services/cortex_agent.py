import asyncio
import json
import re
from collections.abc import AsyncIterator, Awaitable, Callable, Iterable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from math import isfinite
from numbers import Real
from typing import Any
from urllib.parse import quote

import httpx

from app.config import Settings
from app.models.agent import ConversationMessage
from app.services.snowflake_client import CortexSession, SnowflakeClient


class CortexAgentError(RuntimeError):
    """Raised when Snowflake Cortex Agent execution is unavailable."""


_SEMANTIC_VIEW_PATTERN = re.compile(
    r"\bSEMANTIC_VIEW\s*\(\s*([A-Za-z_][A-Za-z0-9_$]*(?:\s*\.\s*[A-Za-z_][A-Za-z0-9_$]*){0,2})",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class CortexAgentStreamResponse:
    """Useful Agent output assembled from its server-sent events."""

    transcript: str
    sql: list[str] = field(default_factory=list)
    results: list[dict[str, Any]] = field(default_factory=list)
    sources: list[str] = field(default_factory=list)
    query_ids: list[str] = field(default_factory=list)
    confidence: float | None = None
    verified_query: bool = False
    citations: list[dict[str, str]] = field(default_factory=list)
    warnings: list[dict[str, str]] = field(default_factory=list)
    tools: list[dict[str, str | bool]] = field(default_factory=list)
    chart_specs: list[dict[str, str]] = field(default_factory=list)
    status: str | None = None
    run_id: str | None = None
    request_id: str | None = None
    is_elicitation: bool = False
    reasoning_available: bool = False
    reasoning: str = ""
    usage: list[dict[str, Any]] = field(default_factory=list)


def parse_cortex_agent_sse(lines: Iterable[str]) -> CortexAgentStreamResponse:
    """Parse a Cortex Agent SSE response without trusting unknown event shapes."""
    transcript: list[str] = []
    sql: list[str] = []
    results: list[dict[str, Any]] = []
    sources: list[str] = []
    query_ids: list[str] = []
    confidence: float | None = None
    verified_query = False
    citations: list[dict[str, str]] = []
    warnings: list[dict[str, str]] = []
    tools: list[dict[str, str | bool]] = []
    chart_specs: list[dict[str, str]] = []
    status: str | None = None
    reasoning_available = False
    reasoning: list[str] = []
    request_id: str | None = None
    final_response: CortexAgentStreamResponse | None = None
    event_name = ""
    data_lines: list[str] = []

    def process_event() -> None:
        nonlocal confidence, data_lines, event_name, final_response
        nonlocal reasoning_available, request_id, status, verified_query
        if not data_lines:
            event_name = ""
            return
        try:
            payload = json.loads("\n".join(data_lines))
        except json.JSONDecodeError:
            event_name = ""
            data_lines = []
            return

        if isinstance(payload, dict):
            event = event_name or str(payload.get("type", ""))
            if event == "response":
                final_response = parse_cortex_agent_response(payload)
            elif event == "response.warning":
                _append_warning(warnings, payload)
            elif event == "response.status":
                status = _first_string(payload, ("status",)) or status
            elif event == "response.request_metadata":
                request_id = _first_string(payload, ("request_id",)) or request_id
            elif event == "response.thinking.delta":
                reasoning_available = True
                thinking = _first_string(payload, ("text",))
                if thinking:
                    reasoning.append(thinking)
            elif event == "response.text.annotation":
                _append_annotation(citations, payload.get("annotation"))
            elif event == "response.text.delta":
                text = _first_string(payload, ("text",))
                if text:
                    transcript.append(text)
            elif event == "response.tool_use":
                _append_tool(tools, payload)
                tool_input = payload.get("input")
                if isinstance(tool_input, dict):
                    _append_statement_metadata(
                        sql,
                        sources,
                        _first_string(tool_input, ("sql",)),
                    )
            elif event == "response.tool_result.analyst.delta":
                _append_tool(tools, payload)
                delta = payload.get("delta")
                if isinstance(delta, dict):
                    confidence, verified_query = _merge_confidence_signal(
                        confidence,
                        verified_query,
                        delta,
                    )
                    _append_statement_metadata(
                        sql,
                        sources,
                        _first_string(delta, ("sql",)),
                    )
                    query_id = _first_string(delta, ("query_id",))
                    if query_id:
                        _append_unique(query_ids, query_id)
                    result = _table_result(delta.get("result_set"))
                    if result:
                        results.append(result)
            elif event.startswith("response.tool_result.analyst"):
                _append_tool(tools, payload)
                confidence, verified_query = _merge_confidence_signal(
                    confidence,
                    verified_query,
                    payload,
                )
            elif event == "response.tool_result":
                _append_tool(tools, payload)
                for content in _tool_result_jsons(payload):
                    confidence, verified_query = _merge_confidence_signal(
                        confidence,
                        verified_query,
                        content,
                    )
                    _append_statement_metadata(
                        sql,
                        sources,
                        _first_string(content, ("sql",)),
                    )
                    semantic_model_path = _first_string(content, ("semantic_model_path",))
                    if semantic_model_path:
                        _append_unique(sources, semantic_model_path)
                    query_id = _first_string(content, ("query_id",))
                    if query_id:
                        _append_unique(query_ids, query_id)
            elif event == "response.table":
                query_id = _first_string(payload, ("query_id",))
                if query_id:
                    _append_unique(query_ids, query_id)
                result = _table_result(payload.get("result_set"))
                if result:
                    results.append(result)
            elif event == "response.chart":
                _append_chart_spec(chart_specs, payload)

        event_name = ""
        data_lines = []

    for line in lines:
        if not line:
            process_event()
        elif line.startswith("event:"):
            event_name = line.removeprefix("event:").strip()
        elif line.startswith("data:"):
            data_lines.append(line.removeprefix("data:").lstrip())
    process_event()
    if final_response is not None:
        return CortexAgentStreamResponse(
            transcript=final_response.transcript,
            sql=final_response.sql,
            results=final_response.results,
            sources=final_response.sources,
            query_ids=final_response.query_ids,
            confidence=(
                final_response.confidence
                if final_response.confidence is not None
                else confidence
            ),
            verified_query=final_response.verified_query or verified_query,
            citations=_merge_unique_dicts(final_response.citations, citations),
            warnings=_merge_unique_dicts(final_response.warnings, warnings),
            tools=_merge_unique_dicts(final_response.tools, tools),
            chart_specs=_merge_unique_dicts(final_response.chart_specs, chart_specs),
            status=final_response.status or status,
            run_id=final_response.run_id,
            request_id=request_id,
            is_elicitation=final_response.is_elicitation,
            reasoning_available=final_response.reasoning_available or reasoning_available,
            reasoning=final_response.reasoning or "".join(reasoning),
            usage=final_response.usage,
        )
    return CortexAgentStreamResponse(
        transcript="".join(transcript),
        sql=sql,
        results=results,
        sources=sources,
        query_ids=query_ids,
        confidence=confidence,
        verified_query=verified_query,
        citations=citations,
        warnings=warnings,
        tools=tools,
        chart_specs=chart_specs,
        status=status,
        request_id=request_id,
        reasoning_available=reasoning_available,
        reasoning="".join(reasoning),
    )


def parse_cortex_agent_response(payload: dict[str, Any]) -> CortexAgentStreamResponse | None:
    """Parse the documented final response payload from streaming or non-streaming runs."""
    content = payload.get("content")
    if not isinstance(content, list):
        return None

    transcript: list[str] = []
    sql: list[str] = []
    results: list[dict[str, Any]] = []
    sources: list[str] = []
    query_ids: list[str] = []
    confidence: float | None = None
    verified_query = False
    citations: list[dict[str, str]] = []
    tools: list[dict[str, str | bool]] = []
    chart_specs: list[dict[str, str]] = []
    is_elicitation = False
    reasoning_available = False
    reasoning: list[str] = []

    for item in content:
        if not isinstance(item, dict):
            continue
        item_type = item.get("type")
        if item_type == "text":
            text = _first_string(item, ("text",))
            if text:
                transcript.append(text)
            is_elicitation = is_elicitation or item.get("is_elicitation") is True
            annotations = item.get("annotations")
            if isinstance(annotations, list):
                for annotation in annotations:
                    _append_annotation(citations, annotation)
        elif item_type == "thinking":
            reasoning_available = True
            thinking = item.get("thinking")
            if isinstance(thinking, dict):
                thinking_text = _first_string(thinking, ("text",))
                if thinking_text:
                    reasoning.append(thinking_text)
        elif item_type == "tool_use":
            tool_use = item.get("tool_use")
            if isinstance(tool_use, dict):
                _append_tool(tools, tool_use)
                if isinstance(tool_use.get("input"), dict):
                    _append_statement_metadata(
                        sql,
                        sources,
                        _first_string(tool_use["input"], ("sql",)),
                    )
        elif item_type == "tool_result":
            tool_result = item.get("tool_result")
            if isinstance(tool_result, dict):
                _append_tool(tools, tool_result)
                for result_content in _tool_result_jsons(tool_result):
                    confidence, verified_query = _merge_confidence_signal(
                        confidence,
                        verified_query,
                        result_content,
                    )
                    _append_statement_metadata(
                        sql,
                        sources,
                        _first_string(result_content, ("sql",)),
                    )
                    semantic_model_path = _first_string(
                        result_content, ("semantic_model_path",)
                    )
                    if semantic_model_path:
                        _append_unique(sources, semantic_model_path)
                    query_id = _first_string(result_content, ("query_id",))
                    if query_id:
                        _append_unique(query_ids, query_id)
                    result = _table_result(result_content.get("result_set"))
                    if result:
                        results.append(result)
        elif item_type == "table":
            table = item.get("table")
            if isinstance(table, dict):
                query_id = _first_string(table, ("query_id",))
                if query_id:
                    _append_unique(query_ids, query_id)
                result = _table_result(table.get("result_set"))
                if result:
                    results.append(result)
        elif item_type == "chart":
            chart = item.get("chart")
            if isinstance(chart, dict):
                _append_chart_spec(chart_specs, chart)

    warnings: list[dict[str, str]] = []
    response_warnings = payload.get("warnings")
    if isinstance(response_warnings, list):
        for warning in response_warnings:
            _append_warning(warnings, warning)
    metadata = payload.get("metadata")
    run_id = _first_string(metadata, ("run_id",)) if isinstance(metadata, dict) else None
    usage = _tokens_consumed(metadata)

    return CortexAgentStreamResponse(
        transcript=_join_text_blocks(transcript),
        sql=sql,
        results=results,
        sources=sources,
        query_ids=query_ids,
        confidence=confidence,
        verified_query=verified_query,
        citations=citations,
        warnings=warnings,
        tools=tools,
        chart_specs=chart_specs,
        status=_first_string(payload, ("status",)),
        run_id=run_id,
        is_elicitation=is_elicitation,
        reasoning_available=reasoning_available,
        reasoning="".join(reasoning),
        usage=usage,
    )


def _tokens_consumed(metadata: object) -> list[dict[str, Any]]:
    """Read the per-model token counts Snowflake reports on the final response."""
    if not isinstance(metadata, dict):
        return []
    usage = metadata.get("usage")
    if not isinstance(usage, dict):
        return []
    tokens_consumed = usage.get("tokens_consumed")
    if not isinstance(tokens_consumed, list):
        return []
    return [entry for entry in tokens_consumed if isinstance(entry, dict)]


@dataclass(frozen=True)
class TokenTotals:
    """Token counts summed across every model that served one turn."""

    input_tokens: int | None = None
    cached_input_tokens: int | None = None
    output_tokens: int | None = None
    models: list[str] = field(default_factory=list)

    @property
    def total_tokens(self) -> int | None:
        if self.input_tokens is None and self.output_tokens is None:
            return None
        return (self.input_tokens or 0) + (self.output_tokens or 0)


def token_totals(usage: list[dict[str, Any]]) -> TokenTotals:
    """Sum the per-model token counts into the figures a UAT cost report needs."""
    if not usage:
        return TokenTotals()
    input_tokens = 0
    cached_input_tokens = 0
    output_tokens = 0
    models: list[str] = []
    for entry in usage:
        input_tokens += _token_count(entry.get("input_tokens"), "total")
        cached_input_tokens += _token_count(entry.get("input_tokens"), "cache_read")
        output_tokens += _token_count(entry.get("output_tokens"), "total")
        model_name = _first_string(entry, ("model_name",))
        if model_name:
            _append_unique(models, model_name)
    return TokenTotals(
        input_tokens=input_tokens,
        cached_input_tokens=cached_input_tokens,
        output_tokens=output_tokens,
        models=models,
    )


def _token_count(value: object, key: str) -> int:
    if not isinstance(value, dict):
        return 0
    count = value.get(key)
    return count if isinstance(count, int) and not isinstance(count, bool) else 0


def _first_string(payload: dict[str, Any], keys: tuple[str, ...]) -> str | None:
    for key in keys:
        value = payload.get(key)
        if isinstance(value, str) and value:
            return value
    return None


def _join_text_blocks(blocks: list[str]) -> str:
    """Join whole `text` content blocks as paragraphs.

    Streaming deltas are mid-sentence fragments and must stay concatenated, but each
    final-response block is a complete paragraph: joining those with "" ran sentences
    together and collapsed the Agent's markdown structure into one block.
    """
    return "\n\n".join(block.strip() for block in blocks if block.strip())


def _append_statement_metadata(
    sql: list[str],
    sources: list[str],
    statement: str | None,
) -> None:
    if statement:
        _append_unique(sql, statement)
        _append_unique_values(sources, _semantic_views(statement))


def _tool_result_jsons(payload: dict[str, Any]) -> list[dict[str, Any]]:
    content = payload.get("content")
    if not isinstance(content, list):
        return []
    return [
        item["json"]
        for item in content
        if isinstance(item, dict) and isinstance(item.get("json"), dict)
    ]


def _merge_confidence_signal(
    current_confidence: float | None,
    current_verified_query: bool,
    payload: dict[str, Any],
) -> tuple[float | None, bool]:
    confidence = _confidence_value(payload.get("confidence"))
    if confidence is None:
        confidence = _confidence_value(payload.get("confidence_score"))
    if confidence is None and isinstance(payload.get("confidence"), dict):
        confidence = _confidence_value(payload["confidence"].get("score"))

    verified_query = _is_verified_query(payload)
    nested_confidence = payload.get("confidence")
    if isinstance(nested_confidence, dict):
        verified_query = verified_query or _is_verified_query(nested_confidence)

    return confidence if confidence is not None else current_confidence, (
        current_verified_query or verified_query
    )


def _confidence_value(value: object) -> float | None:
    if isinstance(value, Real) and not isinstance(value, bool) and isfinite(value):
        score = float(value)
        return score if 0.0 <= score <= 1.0 else None
    return None


def _is_verified_query(payload: dict[str, Any]) -> bool:
    return any(
        payload.get(key) is True
        for key in ("verified_query", "is_verified_query", "verified_query_used")
    )


def _append_unique(values: list[str], value: str) -> None:
    if value not in values:
        values.append(value)


def _append_unique_values(values: list[str], additions: list[str]) -> None:
    for addition in additions:
        _append_unique(values, addition)


def _append_annotation(citations: list[dict[str, str]], value: object) -> None:
    if not isinstance(value, dict) or value.get("type") != "cortex_search_citation":
        return
    citation = _compact_strings(
        {
            "title": value.get("doc_title"),
            "excerpt": value.get("text"),
            "source_id": value.get("doc_id"),
        }
    )
    if citation:
        _append_unique_dict(citations, citation)


def _append_warning(warnings: list[dict[str, str]], value: object) -> None:
    if not isinstance(value, dict):
        return
    message = value.get("message")
    if not isinstance(message, str) or not message:
        return
    _append_unique_dict(
        warnings,
        _compact_strings({"message": message, "code": value.get("code")}),
    )


def _append_tool(tools: list[dict[str, str | bool]], value: object) -> None:
    if not isinstance(value, dict):
        return
    tool_use_id = value.get("tool_use_id")
    if not isinstance(tool_use_id, str) or not tool_use_id:
        return
    permission = value.get("permission")
    options = permission.get("options") if isinstance(permission, dict) else None
    tool = _compact_strings(
        {
            "tool_use_id": tool_use_id,
            "name": value.get("name") or value.get("tool_name"),
            "tool_type": value.get("tool_type") or value.get("type"),
            "status": value.get("status"),
        }
    )
    tool["requires_permission"] = isinstance(options, list) and bool(options)
    for existing in tools:
        if existing["tool_use_id"] == tool_use_id:
            tool["requires_permission"] = bool(existing["requires_permission"]) or bool(
                tool["requires_permission"]
            )
            existing.update(
                {key: item for key, item in tool.items() if item or key == "requires_permission"}
            )
            return
    tools.append(tool)


def _append_chart_spec(chart_specs: list[dict[str, str]], value: object) -> None:
    if not isinstance(value, dict):
        return
    chart_spec = value.get("chart_spec")
    if not isinstance(chart_spec, str) or not _is_chart_spec(chart_spec):
        return
    _append_unique_dict(
        chart_specs,
        _compact_strings(
            {"chart_spec": chart_spec, "tool_use_id": value.get("tool_use_id")}
        ),
    )


def _is_chart_spec(value: str) -> bool:
    if not value or len(value) > 100_000:
        return False
    try:
        spec = json.loads(value)
    except json.JSONDecodeError:
        return False
    return isinstance(spec, dict) and isinstance(spec.get("$schema"), str)


def _compact_strings(values: dict[str, object]) -> dict[str, str]:
    return {
        key: value
        for key, value in values.items()
        if isinstance(value, str) and value
    }


def _append_unique_dict(values: list[dict[str, str]], value: dict[str, str]) -> None:
    if value not in values:
        values.append(value)


def _merge_unique_dicts(
    primary: list[dict[str, str]] | list[dict[str, str | bool]],
    additions: list[dict[str, str]] | list[dict[str, str | bool]],
) -> list[dict[str, str]] | list[dict[str, str | bool]]:
    merged = list(primary)
    for addition in additions:
        if addition not in merged:
            merged.append(addition)
    return merged


def _semantic_views(sql: str) -> list[str]:
    return [match.group(1).replace(" ", "") for match in _SEMANTIC_VIEW_PATTERN.finditer(sql)]


def _table_result(value: object) -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None
    metadata = value.get("resultSetMetaData")
    rows = value.get("data")
    if not isinstance(metadata, dict) or not isinstance(rows, list):
        return None
    row_type = metadata.get("rowType")
    if not isinstance(row_type, list):
        return None
    columns = [
        column["name"]
        for column in row_type
        if isinstance(column, dict) and "name" in column
    ]
    if len(columns) != len(row_type):
        return None
    return {"columns": columns, "rows": rows}


_AGENT_VERSION_ALIASES = frozenset({"live", "staging", "production"})


class CortexAgentClient:
    """Calls the Cortex Agent :run endpoint as the service account.

    The service identity authenticates to Snowflake with the configured key pair
    and asserts the server-derived NTID as an immutable Cortex Agent session
    attribute, so the Snowflake row-access policy resolves the caller's permitted
    markets. The browser never supplies an NTID or market as an authorization
    value.
    """

    def __init__(
        self,
        settings: Settings,
        session_provider: Callable[[], Awaitable[CortexSession]] | None = None,
        stream: Callable[[str, dict[str, str], dict[str, Any]], Iterable[str]] | None = None,
    ) -> None:
        self._settings = settings
        self._session_provider = session_provider
        self._stream = stream or self._stream_request

    async def run(
        self,
        message: str,
        conversation: list[ConversationMessage],
        ntid: str,
    ) -> CortexAgentStreamResponse:
        """Submit prior context plus the latest message to the configured agent."""
        self._validate_configuration()
        payload = self._run_payload(message, conversation, ntid)
        async with self._cortex_session() as session:
            lines = await asyncio.to_thread(
                self._stream,
                self._agent_url(session.host),
                self._session_headers(session.token),
                payload,
            )
        return parse_cortex_agent_sse(lines)

    async def iter_sse_lines(
        self,
        message: str,
        conversation: list[ConversationMessage],
        ntid: str,
    ) -> AsyncIterator[str]:
        """Yield Cortex Agent SSE lines for a service-account request that asserts the NTID."""
        self._validate_configuration()
        payload = self._run_payload(message, conversation, ntid)
        try:
            async with self._cortex_session() as session:
                async with httpx.AsyncClient(timeout=60.0) as client:
                    async with client.stream(
                        "POST",
                        self._agent_url(session.host),
                        headers=self._session_headers(session.token),
                        json=payload,
                    ) as response:
                        response.raise_for_status()
                        request_id = response.headers.get("X-Snowflake-Request-ID")
                        if request_id:
                            yield "event: response.request_metadata"
                            yield f'data: {{"request_id": {json.dumps(request_id)}}}'
                            yield ""
                        current_event = ""
                        async for line in response.aiter_lines():
                            yield line
                            if line.startswith("event:"):
                                current_event = line.removeprefix("event:").strip()
                            elif not line:
                                if current_event == "response":
                                    break
                                current_event = ""
        except httpx.HTTPError as error:
            raise CortexAgentError("Cortex Agent request failed.") from error

    def _run_payload(
        self,
        message: str,
        conversation: list[ConversationMessage],
        ntid: str,
    ) -> dict[str, Any]:
        if not ntid or not ntid.strip():
            raise CortexAgentError("A server-derived NTID is required.")
        messages = [self._to_cortex_message(item) for item in conversation]
        messages.append(self._to_cortex_message(ConversationMessage(role="user", message=message)))
        return {
            "messages": messages,
            "stream": True,
            "variables": self._session_attributes(ntid),
        }

    @asynccontextmanager
    async def _cortex_session(self) -> AsyncIterator[CortexSession]:
        try:
            if self._session_provider is not None:
                yield await self._session_provider()
                return
            token = await SnowflakeClient(self._settings).create_key_pair_jwt()
            yield CortexSession(host=self._settings.snowflake_host, token=token)
        except CortexAgentError:
            raise
        except Exception as error:
            raise CortexAgentError("Service-account Snowflake session is unavailable.") from error

    def _agent_url(self, host: str) -> str:
        configured_version = self._settings.cortex_agent_version
        version = (
            configured_version.upper()
            if configured_version.casefold() in _AGENT_VERSION_ALIASES
            else configured_version
        )
        return f"{self._agent_base_url(host)}/versions/{quote(version, safe='')}:run"

    async def submit_feedback(
        self,
        positive: bool,
        categories: list[str],
        orig_request_id: str | None,
    ) -> None:
        """Submit fixed-category user feedback to the configured Cortex Agent."""
        self._validate_configuration()
        payload: dict[str, Any] = {"positive": positive, "categories": categories}
        if orig_request_id:
            payload["orig_request_id"] = orig_request_id
        try:
            async with self._cortex_session() as session:
                headers = {
                    "Authorization": f"Bearer {session.token}",
                    "X-Snowflake-Authorization-Token-Type": "KEYPAIR_JWT",
                    "Content-Type": "application/json",
                }
                async with httpx.AsyncClient(timeout=20.0) as client:
                    response = await client.post(
                        self._feedback_url(session.host), headers=headers, json=payload
                    )
                    response.raise_for_status()
        except httpx.HTTPError as error:
            raise CortexAgentError("Cortex Agent feedback submission failed.") from error

    def _feedback_url(self, host: str) -> str:
        return f"{self._agent_base_url(host)}:feedback"

    def _agent_base_url(self, host: str) -> str:
        database = quote(self._settings.cortex_agent_database, safe="")
        schema = quote(self._settings.cortex_agent_schema, safe="")
        agent = quote(self._settings.cortex_agent_name, safe="")
        return (
            f"https://{host}/api/v2/databases/{database}/schemas/{schema}/agents/{agent}"
        )

    def _validate_configuration(self) -> None:
        if self._settings.snowflake_auth_mode != "key_pair":
            raise CortexAgentError("Cortex Agent service-account auth must use key_pair mode.")
        if not all(
            (
                self._settings.cortex_agent_database,
                self._settings.cortex_agent_schema,
                self._settings.cortex_agent_name,
                self._settings.cortex_agent_version,
                self._settings.snowflake_host,
            )
        ):
            raise CortexAgentError("Cortex Agent configuration is incomplete.")

    @staticmethod
    def _session_headers(token: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {token}",
            "X-Snowflake-Authorization-Token-Type": "KEYPAIR_JWT",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        }

    @staticmethod
    def _session_attributes(ntid: str) -> dict[str, Any]:
        return {
            "app_ntid": {
                "value": ntid,
                "type": "string",
                "is_immutable_session_attribute": True,
            }
        }

    @staticmethod
    def _to_cortex_message(message: ConversationMessage) -> dict[str, Any]:
        return {
            "role": message.role,
            "content": [{"type": "text", "text": message.message}],
        }

    @staticmethod
    def _stream_request(
        url: str,
        headers: dict[str, str],
        payload: dict[str, Any],
    ) -> list[str]:
        try:
            with httpx.Client(timeout=60.0) as client:
                with client.stream("POST", url, headers=headers, json=payload) as response:
                    response.raise_for_status()
                    lines: list[str] = []
                    current_event = ""
                    for line in response.iter_lines():
                        lines.append(line)
                        if line.startswith("event:"):
                            current_event = line.removeprefix("event:").strip()
                        elif not line:
                            if current_event == "response":
                                break
                            current_event = ""
                    return lines
        except httpx.HTTPError as error:
            raise CortexAgentError("Cortex Agent request failed.") from error