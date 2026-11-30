from math import isfinite
from numbers import Real
from typing import Any

from app.models.agent import (
    AgentPresentation,
    AgentRunResponse,
    AgentTraceability,
    ChartPayload,
    TablePayload,
)
from app.services.cortex_agent import CortexAgentStreamResponse

_PERIOD_COLUMNS = {"PERIOD", "PERIOD_NAME", "FISCAL_PERIOD"}
_MARKET_COLUMNS = {"MARKET", "MARKET_NAME"}
_ANSWER_CONFIDENCE_THRESHOLD = 0.80
_CLARIFY_CONFIDENCE_THRESHOLD = 0.50


def shape_agent_response(
    response: CortexAgentStreamResponse,
    conversation_id: str,
    confidence_routing_enabled: bool = False,
) -> AgentRunResponse:
    """Turn parsed Agent events into the stable browser response contract."""
    outcome = _outcome_for(response, confidence_routing_enabled)
    traceability = AgentTraceability(
        confidence=response.confidence,
        verified_query=response.verified_query,
    )
    presentation = AgentPresentation(
        status=response.status,
        run_id=response.run_id,
        request_id=response.request_id,
        is_elicitation=response.is_elicitation,
        reasoning_available=response.reasoning_available,
        citations=response.citations,
        warnings=response.warnings,
        tools=response.tools,
        chart_specs=response.chart_specs,
    )
    if outcome != "answer":
        return AgentRunResponse(
            conversation_id=conversation_id,
            outcome=outcome,
            summary=_routing_message(outcome),
            traceability=traceability,
            presentation=presentation,
        )

    table = _latest_valid_table(response.results)
    return AgentRunResponse(
        conversation_id=conversation_id,
        outcome=outcome,
        summary=response.transcript,
        table=table,
        chart=_chart_for(table),
        traceability=traceability.model_copy(
            update={
                "query": "\n\n".join(response.sql) or None,
                "sources": response.sources,
                "query_ids": response.query_ids,
            }
        ),
        presentation=presentation,
    )


def _outcome_for(
    response: CortexAgentStreamResponse,
    confidence_routing_enabled: bool,
) -> str:
    if not confidence_routing_enabled:
        return "answer"
    if response.verified_query or (
        response.confidence is not None and response.confidence >= _ANSWER_CONFIDENCE_THRESHOLD
    ):
        return "answer"
    if response.confidence is not None and response.confidence >= _CLARIFY_CONFIDENCE_THRESHOLD:
        return "clarify"
    return "abstain"


def _routing_message(outcome: str) -> str:
    if outcome == "clarify":
        return (
            "I need a little more detail to answer reliably. "
            "Please clarify the market, period, or metric."
        )
    return (
        "I cannot provide a reliable answer for this request. "
        "Please rephrase it with a specific market, period, and metric."
    )


def _latest_valid_table(results: list[dict[str, Any]]) -> TablePayload | None:
    for result in reversed(results):
        columns = result.get("columns")
        rows = result.get("rows")
        if not isinstance(columns, list) or not isinstance(rows, list):
            continue
        if not all(isinstance(column, str) and column for column in columns):
            continue
        if not all(_is_valid_row(row, len(columns)) for row in rows):
            continue
        return TablePayload(columns=columns, rows=rows)
    return None


def _is_valid_row(row: object, column_count: int) -> bool:
    return (
        isinstance(row, list)
        and len(row) == column_count
        and all(_is_valid_cell(cell) for cell in row)
    )


def _is_valid_cell(cell: object) -> bool:
    if cell is None or isinstance(cell, str):
        return True
    return isinstance(cell, Real) and not isinstance(cell, bool) and isfinite(cell)


def _chart_for(table: TablePayload | None) -> ChartPayload | None:
    if table is None:
        return None
    normalized_columns = [column.upper() for column in table.columns]
    has_period = any(column in _PERIOD_COLUMNS for column in normalized_columns)
    has_market = any(column in _MARKET_COLUMNS for column in normalized_columns)
    if not has_period or not _has_numeric_measure(table):
        return None

    chart_type = "heatmap" if has_market else "monthly_tracking"
    title = "Variance by market and period" if has_market else "Monthly tracking"
    return ChartPayload(
        chart_type=chart_type,
        title=title,
        data=[dict(zip(table.columns, row, strict=True)) for row in table.rows],
    )


def _has_numeric_measure(table: TablePayload) -> bool:
    return any(
        any(isinstance(row[index], Real) and not isinstance(row[index], bool) for row in table.rows)
        for index in range(len(table.columns))
    )