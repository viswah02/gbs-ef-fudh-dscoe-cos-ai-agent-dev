import asyncio
from collections.abc import AsyncIterator
from typing import Any

import pytest

from app.config import Settings
from app.models.agent import ConversationMessage
from app.models.anomaly import ReportScope
from app.services.cortex_agent import (
    CortexAgentClient,
    CortexAgentError,
    parse_cortex_agent_sse,
    token_totals,
)
from app.services.published_report_snapshot import PublishedReportSnapshotReader
from app.services.snowflake_client import CortexSession


async def fake_session_provider() -> CortexSession:
    return CortexSession(host="org-account.snowflakecomputing.com", token="session-token")


def agent_settings(**overrides: str) -> Settings:
    values = {
        "snowflake_host": "org-account.snowflakecomputing.com",
        "cortex_agent_database": "COS_DB",
        "cortex_agent_schema": "CORTEX_AI",
        "cortex_agent_name": "COS_AGENT",
        "cortex_agent_version": "production",
    }
    values.update(overrides)
    return Settings(**values)


def test_run_posts_stateless_conversation_to_configured_agent() -> None:
    request: dict[str, Any] = {}

    def stream(url: str, headers: dict[str, str], payload: dict[str, Any]) -> list[str]:
        request.update(url=url, headers=headers, payload=payload)
        return [
            "event: response.text.delta",
            'data: {"text":"AP6 variance is 100."}',
            "",
        ]

    client = CortexAgentClient(
        agent_settings(), session_provider=fake_session_provider, stream=stream
    )

    response = asyncio.run(
        client.run(
            "What is the AP6 variance?",
            [ConversationMessage(role="assistant", message="Which period should I use?")],
            "TEST01",
        )
    )

    assert response.transcript == "AP6 variance is 100."
    assert request == {
        "url": "https://org-account.snowflakecomputing.com/api/v2/databases/COS_DB/"
        "schemas/CORTEX_AI/agents/COS_AGENT/versions/PRODUCTION:run",
        "headers": {
            "Authorization": "Bearer session-token",
            "X-Snowflake-Authorization-Token-Type": "KEYPAIR_JWT",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        },
        "payload": {
            "messages": [
                {
                    "role": "assistant",
                    "content": [{"type": "text", "text": "Which period should I use?"}],
                },
                {
                    "role": "user",
                    "content": [{"type": "text", "text": "What is the AP6 variance?"}],
                },
            ],
            "stream": True,
            "variables": {
                "app_ntid": {
                    "value": "TEST01",
                    "type": "string",
                    "is_immutable_session_attribute": True,
                }
            },
        },
    }


def test_agent_url_preserves_immutable_version_identifier() -> None:
    client = CortexAgentClient(agent_settings(cortex_agent_version="VERSION$4"))

    assert client._agent_url("org-account.snowflakecomputing.com").endswith(
        "/versions/VERSION%244:run"
    )


def test_stream_request_stops_after_the_terminal_response_event(monkeypatch) -> None:
    class FakeResponse:
        def __enter__(self) -> "FakeResponse":
            return self

        def __exit__(self, *args: object) -> None:
            return None

        def raise_for_status(self) -> None:
            return None

        def iter_lines(self):
            yield "event: response"
            yield 'data: {"status":"completed","content":[]}'
            yield ""
            raise AssertionError("The terminal SSE frame must end response consumption.")

    class FakeClient:
        def __init__(self, **_: object) -> None:
            pass

        def __enter__(self) -> "FakeClient":
            return self

        def __exit__(self, *args: object) -> None:
            return None

        def stream(self, *args: object, **kwargs: object) -> FakeResponse:
            return FakeResponse()

    monkeypatch.setattr("app.services.cortex_agent.httpx.Client", FakeClient)

    assert CortexAgentClient._stream_request("https://agent", {}, {}) == [
        "event: response",
        'data: {"status":"completed","content":[]}',
        "",
    ]


def test_iter_sse_lines_uses_the_documented_streaming_request_shape(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    request: dict[str, Any] = {}

    class FakeResponse:
        headers = {"X-Snowflake-Request-ID": "snowflake-request-1"}

        def raise_for_status(self) -> None:
            return None

        async def aiter_lines(self) -> AsyncIterator[str]:
            yield "event: response.status"
            yield 'data: {"status":"in_progress"}'

    class FakeStream:
        async def __aenter__(self) -> FakeResponse:
            return FakeResponse()

        async def __aexit__(self, *args: object) -> None:
            return None

    class FakeClient:
        async def __aenter__(self) -> "FakeClient":
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        def stream(self, method: str, url: str, **kwargs: Any) -> FakeStream:
            request.update(method=method, url=url, **kwargs)
            return FakeStream()

    monkeypatch.setattr("app.services.cortex_agent.httpx.AsyncClient", lambda **_: FakeClient())
    client = CortexAgentClient(agent_settings(), session_provider=fake_session_provider)

    async def collect() -> list[str]:
        return [
            line
            async for line in client.iter_sse_lines(
                "What is the AP6 variance?",
                [ConversationMessage(role="assistant", message="Which period should I use?")],
                "TEST01",
            )
        ]

    assert asyncio.run(collect()) == [
        "event: response.request_metadata",
        'data: {"request_id": "snowflake-request-1"}',
        "",
        "event: response.status",
        'data: {"status":"in_progress"}',
    ]
    assert request["method"] == "POST"
    assert request["headers"]["Authorization"] == "Bearer session-token"
    assert request["headers"]["X-Snowflake-Authorization-Token-Type"] == "KEYPAIR_JWT"
    assert request["json"]["stream"] is True
    assert request["json"]["variables"]["app_ntid"]["value"] == "TEST01"
    assert request["json"]["variables"]["app_ntid"]["is_immutable_session_attribute"] is True


def test_submit_feedback_posts_the_documented_agent_feedback_payload(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    request: dict[str, Any] = {}

    class FakeResponse:
        def raise_for_status(self) -> None:
            return None

    class FakeClient:
        async def __aenter__(self) -> "FakeClient":
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        async def post(self, url: str, **kwargs: Any) -> FakeResponse:
            request.update(url=url, **kwargs)
            return FakeResponse()

    monkeypatch.setattr("app.services.cortex_agent.httpx.AsyncClient", lambda **_: FakeClient())
    client = CortexAgentClient(agent_settings(), session_provider=fake_session_provider)

    asyncio.run(
        client.submit_feedback(
            positive=False,
            categories=["Incorrect result"],
            orig_request_id="snowflake-request-1",
        )
    )

    assert request == {
        "url": "https://org-account.snowflakecomputing.com/api/v2/databases/COS_DB/"
        "schemas/CORTEX_AI/agents/COS_AGENT:feedback",
        "headers": {
            "Authorization": "Bearer session-token",
            "X-Snowflake-Authorization-Token-Type": "KEYPAIR_JWT",
            "Content-Type": "application/json",
        },
        "json": {
            "positive": False,
            "categories": ["Incorrect result"],
            "orig_request_id": "snowflake-request-1",
        },
    }


def test_parse_cortex_agent_sse_collects_transcript_sql_and_table_results() -> None:
    response = parse_cortex_agent_sse(
        [
            "event: response.request_metadata",
            'data: {"request_id":"snowflake-request-1"}',
            "",
            "event: response.text.delta",
            'data: {"text":"France is "}',
            "",
            "event: response.text.delta",
            'data: {"text":"favorable."}',
            "",
            "event: response.tool_result.analyst.delta",
            'data: {"delta":{'
            '"sql":"SELECT * FROM SEMANTIC_VIEW(FUDH_DEV.CORTEX_AI.COS_MAJOR70_ANALYSIS '
            'METRICS variance) -- Generated by Cortex Analyst (request_id: analyst-request-1)",'
            '"query_id":"query-1","confidence":0.92,"verified_query_used":true}}',
            "",
            "event: response.table",
            'data: {"query_id":"query-1","result_set":{'
            '"resultSetMetaData":{"rowType":[{"name":"MARKET"},{"name":"VARIANCE"}]},'
            '"data":[["France",-100]]}}',
            "",
            "event: ping",
            "data: not-json",
            "",
        ]
    )

    assert response.transcript == "France is favorable."
    assert response.sql == [
        "SELECT * FROM SEMANTIC_VIEW(FUDH_DEV.CORTEX_AI.COS_MAJOR70_ANALYSIS "
        "METRICS variance) -- Generated by Cortex Analyst (request_id: analyst-request-1)"
    ]
    assert response.results == [{"columns": ["MARKET", "VARIANCE"], "rows": [["France", -100]]}]
    assert response.sources == ["FUDH_DEV.CORTEX_AI.COS_MAJOR70_ANALYSIS"]
    assert response.query_ids == ["query-1"]
    assert response.confidence == 0.92
    assert response.verified_query is True
    assert response.request_id == "snowflake-request-1"


def test_parse_cortex_agent_sse_collects_sql_and_query_id_from_deployed_events() -> None:
    statement = (
        "SELECT market_name, AGG(gm_variance) FROM COS_MAJOR70_ANALYSIS GROUP BY market_name"
    )

    response = parse_cortex_agent_sse(
        [
            "event: response.text.delta",
            'data: {"text":"France is favorable."}',
            "",
            "event: response.tool_use",
            'data: {"name":"query_builder","input":{"semantic_model":"COS","sql":"'
            + statement
            + '"}}',
            "",
            "event: response.tool_result",
            'data: {"content":[{"type":"json","json":{"sql":"'
            + statement
            + '","query_id":"query-2","semantic_model_path":"'
            'FUDH_DEV.CORTEX_AI.COS_MAJOR70_ANALYSIS","result_set":{}}}]}',
            "",
            "event: response.table",
            'data: {"query_id":"query-2","result_set":{'
            '"resultSetMetaData":{"rowType":[{"name":"MARKET"},{"name":"VARIANCE"}]},'
            '"data":[["France",-100]]}}',
            "",
        ]
    )

    assert response.transcript == "France is favorable."
    assert response.sql == [statement]
    assert response.sources == ["FUDH_DEV.CORTEX_AI.COS_MAJOR70_ANALYSIS"]
    assert response.query_ids == ["query-2"]
    assert response.results == [{"columns": ["MARKET", "VARIANCE"], "rows": [["France", -100]]}]
    assert response.confidence is None
    assert response.verified_query is False


def test_parse_cortex_agent_sse_prefers_the_documented_terminal_response() -> None:
    statement = "SELECT period, market, variance FROM COS_MAJOR70_ANALYSIS"

    response = parse_cortex_agent_sse(
        [
            "event: response.text.delta",
            'data: {"text":"Partial answer that must not be repeated."}',
            "",
            "event: response",
            'data: {"role":"assistant","content":['
            '{"type":"tool_use","tool_use":{"input":{"sql":"' + statement + '"}}},'
            '{"type":"tool_result","tool_result":{"content":[{"type":"json","json":'
            '{"sql":"'
            + statement
            + '","semantic_model_path":"FUDH_DEV.CORTEX_AI.COS_MAJOR70_ANALYSIS",'
            '"query_id":"query-3","verified_query_used":true}}]}},'
            '{"type":"table","table":{"query_id":"query-3","result_set":'
            '{"resultSetMetaData":{"rowType":[{"name":"PERIOD"},'
            '{"name":"MARKET"},{"name":"VARIANCE"}]},'
            '"data":[["AP6","France",-100]]}}},'
            '{"type":"text","text":"France is favorable in AP6."}]}',
            "",
        ]
    )

    assert response.transcript == "France is favorable in AP6."
    assert response.sql == [statement]
    assert response.sources == ["FUDH_DEV.CORTEX_AI.COS_MAJOR70_ANALYSIS"]
    assert response.query_ids == ["query-3"]
    assert response.results == [
        {
            "columns": ["PERIOD", "MARKET", "VARIANCE"],
            "rows": [["AP6", "France", -100]],
        }
    ]
    assert response.verified_query is True


def test_parse_cortex_agent_sse_retains_analyst_delta_signals_after_final_response() -> None:
    response = parse_cortex_agent_sse(
        [
            "event: response.tool_result.analyst.delta",
            'data: {"delta":{"verified_query_used":true}}',
            "",
            "event: response",
            'data: {"role":"assistant","content":['
            '{"type":"text","text":"France is favorable in AP6."}]}',
            "",
        ]
    )

    assert response.transcript == "France is favorable in AP6."
    assert response.confidence is None
    assert response.verified_query is True


def test_parse_cortex_agent_sse_retains_the_reasoning_trace_for_the_conversation_log() -> None:
    response = parse_cortex_agent_sse(
        [
            "event: response.thinking.delta",
            'data: {"text":"Checking the anomaly view"}',
            "",
            "event: response.thinking.delta",
            'data: {"text":" for AP6."}',
            "",
            "event: response",
            'data: {"role":"assistant","content":['
            '{"type":"text","text":"France is favorable in AP6."}]}',
            "",
        ]
    )

    assert response.reasoning_available is True
    assert response.reasoning == "Checking the anomaly view for AP6."


def test_parse_cortex_agent_response_collects_display_safe_presentation_content() -> None:
    response = parse_cortex_agent_sse(
        [
            "event: response.tool_result.status",
            'data: {"tool_use_id":"tool-1","tool_name":"cos_analyst","tool_type":"cortex_analyst_text_to_sql","status":"Executing SQL"}',  # noqa: E501
            "",
            "event: response",
            (
                'data: {"role":"assistant","status":"completed","metadata":{"run_id":"run-1"},"warnings":[{"code":"003001","message":"A search source was unavailable."}],"content":['  # noqa: E501
                '{"type":"thinking","thinking":{"text":"Internal reasoning"}},'
                '{"type":"tool_use","tool_use":{"tool_use_id":"tool-1","name":"cos_analyst","type":"cortex_analyst_text_to_sql","permission":{"options":["Allow Once","Deny"]}}},'  # noqa: E501
                '{"type":"tool_result","tool_result":{"tool_use_id":"tool-1","name":"cos_analyst","type":"cortex_analyst_text_to_sql","status":"success","content":[]}},'
                '{"type":"chart","chart":{"tool_use_id":"tool-1","chart_spec":"{\\"$schema\\":\\"https://vega.github.io/schema/vega-lite/v5.json\\",\\"mark\\":\\"bar\\"}"}},'
                '{"type":"text","text":"Please choose a period.","is_elicitation":true,"annotations":[{"type":"cortex_search_citation","doc_id":"doc-1","doc_title":"CoS glossary","text":"AP6 is the latest period."}]}'  # noqa: E501
                + "]}"
            ),
            "",
        ]
    )

    assert response.status == "completed"
    assert response.run_id == "run-1"
    assert response.is_elicitation is True
    assert response.reasoning_available is True
    assert response.reasoning == "Internal reasoning"
    assert response.citations == [
        {"title": "CoS glossary", "excerpt": "AP6 is the latest period.", "source_id": "doc-1"}
    ]
    assert response.warnings == [{"message": "A search source was unavailable.", "code": "003001"}]
    assert response.tools == [
        {
            "tool_use_id": "tool-1",
            "name": "cos_analyst",
            "tool_type": "cortex_analyst_text_to_sql",
            "status": "success",
            "requires_permission": True,
        }
    ]
    assert response.chart_specs == [
        {
            "tool_use_id": "tool-1",
            "chart_spec": (
                '{"$schema":"https://vega.github.io/schema/vega-lite/v5.json","mark":"bar"}'
            ),
        }
    ]


def test_parse_cortex_agent_sse_retains_token_usage_for_cost_reporting() -> None:
    response = parse_cortex_agent_sse(
        [
            "event: response",
            (
                'data: {"role":"assistant","metadata":{"usage":{"tokens_consumed":['
                '{"context_window":1000000,"model_name":"claude-opus-4-8","model_role":"orchestration",'
                '"input_tokens":{"cache_read":140285,"cache_write":32649,"total":172942,"uncached":8},'
                '"output_tokens":{"total":1099}},'
                '{"model_name":"mistral-large2","model_role":"analyst",'
                '"input_tokens":{"cache_read":0,"total":2000},"output_tokens":{"total":100}}'
                ']}},"content":[{"type":"text","text":"France is favorable in AP6."}]}'
            ),
            "",
        ]
    )

    totals = token_totals(response.usage)
    assert totals.input_tokens == 174_942
    assert totals.cached_input_tokens == 140_285
    assert totals.output_tokens == 1_199
    assert totals.total_tokens == 176_141
    assert totals.models == ["claude-opus-4-8", "mistral-large2"]


def test_token_totals_are_absent_when_snowflake_reports_no_usage() -> None:
    totals = token_totals([])

    assert totals.total_tokens is None
    assert totals.models == []


def test_final_response_text_blocks_are_joined_as_paragraphs() -> None:
    """Regression: blocks joined with "" produced "FY2026.AP6" and collapsed markdown."""
    response = parse_cortex_agent_sse(
        [
            "event: response",
            (
                'data: {"role":"assistant","content":['
                '{"type":"text","text":"I\'ll pull the Major 700 variance for P06 FY2026."},'
                '{"type":"text","text":"AP6 resolves to P06 FY2026."},'
                '{"type":"text","text":"France is favorable by **-$2.42M**."}'
                "]}"
            ),
            "",
        ]
    )

    assert response.transcript == (
        "I'll pull the Major 700 variance for P06 FY2026.\n\n"
        "AP6 resolves to P06 FY2026.\n\n"
        "France is favorable by **-$2.42M**."
    )


def test_blocks_carrying_their_own_blank_lines_do_not_stack_separators() -> None:
    response = parse_cortex_agent_sse(
        [
            "event: response",
            (
                'data: {"role":"assistant","content":['
                '{"type":"text","text":"Both markets are below budget.\\n\\n"},'
                '{"type":"text","text":"\\n\\n- **France:** 97.13% of budget"}'
                "]}"
            ),
            "",
        ]
    )

    assert response.transcript == (
        "Both markets are below budget.\n\n- **France:** 97.13% of budget"
    )


def test_run_rejects_incomplete_agent_configuration() -> None:
    client = CortexAgentClient(agent_settings(cortex_agent_name=""))

    with pytest.raises(CortexAgentError, match="configuration is incomplete"):
        asyncio.run(client.run("What is the AP6 variance?", [], "TEST01"))


def test_run_rejects_an_empty_ntid() -> None:
    client = CortexAgentClient(agent_settings(), session_provider=fake_session_provider)

    with pytest.raises(CortexAgentError, match="A server-derived NTID is required"):
        asyncio.run(client.run("What is the AP6 variance?", [], ""))


def test_run_rejects_non_key_pair_service_account_mode() -> None:
    client = CortexAgentClient(
        agent_settings(snowflake_auth_mode="pat"),
        session_provider=fake_session_provider,
    )

    with pytest.raises(CortexAgentError, match="must use key_pair mode"):
        asyncio.run(client.run("What is the AP6 variance?", [], "TEST01"))


def test_published_report_reader_reads_the_persisted_scope_briefing() -> None:
    request: dict[str, object] = {}

    class Cursor:
        def execute(self, statement: str, parameters: tuple[str, str, str]) -> None:
            request["statement"] = statement
            request["parameters"] = parameters

        def fetchone(self) -> tuple[str]:
            return ("Generated France AP6 YTD briefing.",)

    briefing = PublishedReportSnapshotReader._read_briefing(
        Cursor(),
        "refresh-run-1",
        ReportScope(level="market", value="8248"),
    )

    assert briefing == "Generated France AP6 YTD briefing."
    assert "FROM COS_ANOMALY_REPORT_NARRATIVE" in request["statement"]
    assert request["parameters"] == ("refresh-run-1", "MARKET", "8248")


def test_published_report_reader_uses_user_facing_narrative_text() -> None:
    from app.services.published_report_snapshot import _user_facing_text

    narrative = _user_facing_text("`VOLUME_DRIVEN` (family DATA_QUALITY): ACTUAL_NO_BUDGET.")

    assert narrative == (
        "volume-driven (family data quality): actual costs were posted without "
        "a corresponding budget."
    )


def test_published_report_reader_maps_global_child_influences() -> None:
    class Cursor:
        parameters: tuple[str, ...] = ()

        def execute(self, statement: str, parameters: tuple[str, ...]) -> None:
            assert "WITH child_scope" in statement
            self.parameters = parameters

        def fetchall(self) -> list[tuple[object, ...]]:
            return [
                ("cluster", "LATAM", "LATAM", 60, 20, 30, 10, "MAPPING_ISSUE", 18),
                ("market", "FR", "France", 40, 10, 20, 10, "PRICE_COST", 12),
            ]

    cursor = Cursor()
    influences = PublishedReportSnapshotReader._read_influences(
        cursor,
        "refresh-run-1",
        ReportScope(level="global", value="Global"),
        100,
    )

    assert cursor.parameters == (
        "GLOBAL",
        "GLOBAL",
        "GLOBAL",
        "refresh-run-1",
        "GLOBAL",
        "Global",
        "refresh-run-1",
    )
    assert influences[0].model_dump() == {
        "level": "cluster",
        "key": "LATAM",
        "label": "LATAM",
        "anomaly_count": 60,
        "share_of_parent": 0.6,
        "critical_count": 20,
        "warning_count": 30,
        "watch_count": 10,
        "leading_root_cause": "mapping issue",
        "leading_root_cause_count": 18,
    }
    assert influences[1].level == "market"
    assert influences[1].label == "France"


def test_published_report_reader_skips_influences_for_market_scope() -> None:
    assert (
        PublishedReportSnapshotReader._read_influences(
            object(),
            "refresh-run-1",
            ReportScope(level="market", value="FR"),
            20,
        )
        == []
    )


def test_published_report_reader_maps_snapshot_material_key_to_material_code() -> None:
    class Cursor:
        def execute(self, statement: str, parameters: tuple[str, ...]) -> None:
            assert "material_key" in statement
            assert parameters == ("refresh-run-1",)

        def fetchall(self) -> list[tuple[object, ...]]:
            return [
                (
                    "anomaly-1",
                    "PRICE_OR_OTHER",
                    "CRITICAL",
                    "700",
                    "Standard Cost of Sales",
                    "A07",
                    "LATAM",
                    "Argentina",
                    None,
                    "SKU-SYNTH-001",
                    "Synthetic Product 20 Pack",
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    "MAPPING_ISSUE",
                    "ACTUAL_NO_BUDGET.",
                    "Confirm the mapping with the designated data owner.",
                    "DATA_QUALITY",
                    "VW_COS_MAPPING_ISSUES",
                )
            ]

    sections = PublishedReportSnapshotReader._read_sections(
        Cursor(),
        "refresh-run-1",
        ReportScope(level="global"),
        {},
    )

    assert sections[0].rows[0].material_code == "SKU-SYNTH-001"
    assert sections[0].rows[0].material_name == "Synthetic Product 20 Pack"
    assert sections[0].rows[0].root_cause == "MAPPING_ISSUE"
    assert sections[0].rows[0].evidence == (
        "actual costs were posted without a corresponding budget."
    )
    assert sections[0].rows[0].comments == "data quality"


def test_published_report_reader_gives_every_section_a_distinct_title() -> None:
    """A shared title makes two sections indistinguishable and collides their row keys."""

    def outcome(anomaly_id: str, section: str, root_cause: str) -> tuple[object, ...]:
        return (
            anomaly_id,
            section,
            "WATCH",
            "700",
            "Standard Cost of Sales",
            "A01",
            "LATAM",
            "Argentina",
            "70551",
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            None,            None,            None,
            root_cause,
            "Evidence.",
            None,
            None,
            "VW_COS_ANOMALY_OUTCOMES_SOURCE",
        )

    class Cursor:
        def execute(self, statement: str, parameters: tuple[str, ...]) -> None:
            assert parameters == ("refresh-run-1",)

        def fetchall(self) -> list[tuple[object, ...]]:
            return [
                outcome("anomaly-1", "IMMATERIAL_NOISE", "IMMATERIAL_NOISE"),
                outcome("anomaly-2", "VOLUME_DRIVEN", "VOLUME_DRIVEN"),
                outcome("anomaly-3", "PRICE_OR_OTHER", "INCORRECT_LOCAL_COST"),
            ]

    sections = PublishedReportSnapshotReader._read_sections(
        Cursor(),
        "refresh-run-1",
        ReportScope(level="global"),
        {},
    )

    titles = [section.title for section in sections]
    assert len(titles) == len(set(titles)), f"duplicate section titles: {titles}"
    assert set(titles) == {
        "Price-or-other",
        "Volume-driven",
        "Below materiality threshold",
    }


def test_published_report_reader_maps_per_mpg_driver_financials() -> None:
    class Cursor:
        def execute(self, statement: str, parameters: tuple[str, ...]) -> None:
            assert "driver.actual_amount" in statement
            assert parameters == ("refresh-run-1",)

        def fetchall(self) -> list[tuple[object, ...]]:
            return [
                (
                    "anomaly-1",
                    "MPG",
                    "70551",
                    "MPG one",
                    1,
                    None,
                    300000,
                    200000,
                    100000,
                )
            ]

    drivers = PublishedReportSnapshotReader._read_drivers(
        Cursor(),
        "refresh-run-1",
        ReportScope(level="global"),
    )

    assert drivers["anomaly-1"][0].actual_amount == 300000
    assert drivers["anomaly-1"][0].budget_amount == 200000
    assert drivers["anomaly-1"][0].variance_amount == 100000


def test_published_report_reader_accepts_mpg_plus_five_sku_drivers() -> None:
    # Rank 1 is the leading MPG; ranks 2-6 are up to five SKU drivers.
    class Cursor:
        def execute(self, statement: str, parameters: tuple[str, ...]) -> None:
            pass

        def fetchall(self) -> list[tuple[object, ...]]:
            return [
                (
                    "anomaly-1",
                    "MPG",
                    "MPG-SYNTH-001",
                    "Synthetic Product",
                    rank,
                    None,
                    None,
                    None,
                    None,
                )
                if rank == 1
                else (
                    "anomaly-1",
                    "MATERIAL",
                    f"SKU-{rank}",
                    f"Material {rank}",
                    rank,
                    None,
                    None,
                    None,
                    None,
                )
                for rank in range(1, 7)
            ]

    drivers = PublishedReportSnapshotReader._read_drivers(
        Cursor(),
        "refresh-run-1",
        ReportScope(level="global"),
    )

    assert [driver.rank for driver in drivers["anomaly-1"]] == [1, 2, 3, 4, 5, 6]
    assert drivers["anomaly-1"][0].level == "MPG"
    assert all(driver.level == "MATERIAL" for driver in drivers["anomaly-1"][1:])
