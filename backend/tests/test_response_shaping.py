from app.services.cortex_agent import CortexAgentStreamResponse
from app.services.response_shaping import shape_agent_response


def test_shape_agent_response_returns_summary_table_chart_and_sql_traceability() -> None:
    response = CortexAgentStreamResponse(
        transcript="France is favorable in AP6.",
        confidence=0.85,
        sql=["SELECT period, market, variance FROM cos"],
        results=[
            {
                "columns": ["PERIOD", "MARKET", "VARIANCE"],
                "rows": [["AP6", "France", -100]],
            }
        ],
    )

    shaped = shape_agent_response(response, "conversation-1")

    assert shaped.model_dump() == {
        "conversation_id": "conversation-1",
        "turn_id": None,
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
            "sources": [],
            "query_ids": [],
            "confidence": 0.85,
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


def test_shape_agent_response_omits_invalid_table_and_chart() -> None:
    response = CortexAgentStreamResponse(
        transcript="No table is available.",
        verified_query=True,
        results=[{"columns": ["PERIOD", "VALUE"], "rows": [["AP6"]]}],
    )

    shaped = shape_agent_response(response, "conversation-2")

    assert shaped.table is None
    assert shaped.chart is None
    assert shaped.traceability.query is None


def test_shape_agent_response_creates_a_monthly_tracking_chart() -> None:
    response = CortexAgentStreamResponse(
        transcript="The trend is favorable.",
        confidence=0.9,
        results=[
            {
                "columns": ["FISCAL_PERIOD", "VARIANCE"],
                "rows": [["AP5", 50], ["AP6", -100]],
            }
        ],
    )

    shaped = shape_agent_response(response, "conversation-3")

    assert shaped.chart is not None
    assert shaped.chart.chart_type == "monthly_tracking"
    assert shaped.chart.data == [
        {"FISCAL_PERIOD": "AP5", "VARIANCE": 50},
        {"FISCAL_PERIOD": "AP6", "VARIANCE": -100},
    ]


def test_shape_agent_response_requests_clarification_at_medium_confidence() -> None:
    response = CortexAgentStreamResponse(
        transcript="France may be favorable.",
        confidence=0.6,
        sql=["SELECT market, variance FROM cos"],
        results=[{"columns": ["MARKET", "VARIANCE"], "rows": [["France", -100]]}],
    )

    shaped = shape_agent_response(
        response,
        "conversation-4",
        confidence_routing_enabled=True,
    )

    assert shaped.outcome == "clarify"
    assert shaped.table is None
    assert shaped.chart is None
    assert shaped.traceability.model_dump() == {
        "query": None,
        "sources": [],
        "query_ids": [],
        "confidence": 0.6,
        "verified_query": False,
    }


def test_shape_agent_response_abstains_at_low_or_missing_confidence() -> None:
    response = CortexAgentStreamResponse(transcript="Unreliable answer.", confidence=0.2)

    shaped = shape_agent_response(
        response,
        "conversation-5",
        confidence_routing_enabled=True,
    )

    assert shaped.outcome == "abstain"
    assert shaped.summary.startswith("I cannot provide a reliable answer")

    missing_signal = shape_agent_response(
        CortexAgentStreamResponse(transcript="An answer without a signal."),
        "conversation-6",
        confidence_routing_enabled=True,
    )

    assert missing_signal.outcome == "abstain"


def test_shape_agent_response_returns_an_answer_when_confidence_routing_is_disabled() -> None:
    response = CortexAgentStreamResponse(
        transcript="France is favorable in AP6.",
        results=[
            {
                "columns": ["PERIOD", "MARKET", "VARIANCE"],
                "rows": [["AP6", "France", -100]],
            }
        ],
    )

    shaped = shape_agent_response(response, "conversation-7")

    assert shaped.outcome == "answer"
    assert shaped.summary == "France is favorable in AP6."
    assert shaped.table is not None


def test_shape_agent_response_answers_when_cortex_reports_a_verified_query() -> None:
    response = CortexAgentStreamResponse(
        transcript="France is favorable in AP6.",
        confidence=0.2,
        verified_query=True,
    )

    shaped = shape_agent_response(
        response,
        "conversation-8",
        confidence_routing_enabled=True,
    )

    assert shaped.outcome == "answer"
    assert shaped.summary == "France is favorable in AP6."


def test_shape_agent_response_forwards_safe_presentation_content() -> None:
    shaped = shape_agent_response(
        CortexAgentStreamResponse(
            transcript="Please choose a period.",
            status="completed",
            run_id="run-1",
            request_id="snowflake-request-1",
            is_elicitation=True,
            reasoning_available=True,
            citations=[
                {
                    "title": "CoS glossary",
                    "excerpt": "AP6 is the latest period.",
                    "source_id": "doc-1",
                }
            ],
            warnings=[{"message": "A search source was unavailable.", "code": "003001"}],
            tools=[
                {
                    "tool_use_id": "tool-1",
                    "name": "cos_analyst",
                    "status": "success",
                    "requires_permission": False,
                }
            ],
            chart_specs=[{"tool_use_id": "tool-1", "chart_spec": '{"$schema":"https://vega.github.io/schema/vega-lite/v5.json"}'}],
        ),
        "conversation-9",
    )

    assert shaped.presentation.model_dump() == {
        "status": "completed",
        "run_id": "run-1",
        "request_id": "snowflake-request-1",
        "is_elicitation": True,
        "reasoning_available": True,
        "citations": [
            {
                "title": "CoS glossary",
                "excerpt": "AP6 is the latest period.",
                "source_id": "doc-1",
            }
        ],
        "warnings": [{"message": "A search source was unavailable.", "code": "003001"}],
        "tools": [
            {
                "tool_use_id": "tool-1",
                "name": "cos_analyst",
                "tool_type": None,
                "status": "success",
                "requires_permission": False,
            }
        ],
        "chart_specs": [{"tool_use_id": "tool-1", "chart_spec": '{"$schema":"https://vega.github.io/schema/vega-lite/v5.json"}'}],
    }