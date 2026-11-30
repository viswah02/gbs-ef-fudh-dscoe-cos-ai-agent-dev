import asyncio
import json

from app.config import Settings
from app.services.conversation_log import (
    _MAX_TEXT_CHARS,
    ConversationFeedbackRecord,
    ConversationLogWriter,
    ConversationTurnRecord,
    _capped,
)


class RecordingClient:
    def __init__(self) -> None:
        self.calls: list[tuple[str, tuple[object, ...]]] = []

    async def execute_query(self, statement: str, parameters: object = None) -> None:
        self.calls.append((statement, tuple(parameters or ())))


class FailingClient:
    async def execute_query(self, statement: str, parameters: object = None) -> None:
        raise RuntimeError("Snowflake is unavailable.")


def writer(client: object, enabled: bool = True) -> ConversationLogWriter:
    return ConversationLogWriter(
        Settings(conversation_logging_enabled=enabled),
        client,  # type: ignore[arg-type]
    )


def turn() -> ConversationTurnRecord:
    return ConversationTurnRecord(
        turn_id="turn-1",
        conversation_id="conversation-1",
        turn_index=2,
        duration_ms=1234,
        streamed=True,
        profile_code="LATAM",
        scope_label="LATAM cluster",
        allowed_markets=["Argentina", "Uruguay"],
        question_text="What drove the Major 700 variance?",
        answer_text="Argentina overspent by 1.2M.",
        reasoning_text="Checking the anomaly view.",
        generated_sql=["SELECT 1"],
        semantic_sources=["FUDH_DEV.CORTEX_AI.COS_MAJOR70_ANALYSIS"],
        snowflake_query_ids=["01b-query"],
        confidence=0.91,
        had_table=True,
        result_row_count=3,
        result_column_count=4,
        warnings=[{"message": "Partial result."}],
    )


def test_a_turn_is_written_with_market_scope_and_never_an_ntid() -> None:
    client = RecordingClient()

    asyncio.run(writer(client).record_turn(turn()))

    statement, parameters = client.calls[0]
    assert "COS_AI_CONVERSATION_TURN" in statement
    assert "ntid" not in statement.lower()
    assert "LATAM cluster" in parameters
    assert json.loads(parameters[7]) == ["Argentina", "Uruguay"]
    assert "What drove the Major 700 variance?" in parameters
    assert json.loads(parameters[14]) == ["SELECT 1"]
    assert json.loads(parameters[16]) == ["01b-query"]


def test_feedback_is_written_with_its_turn_id() -> None:
    client = RecordingClient()

    asyncio.run(
        writer(client).record_feedback(
            ConversationFeedbackRecord(
                feedback_id="feedback-1",
                conversation_id="conversation-1",
                turn_id="turn-1",
                rating="not_helpful",
                reason="incorrect_result",
                profile_code="FRANCE",
            )
        )
    )

    statement, parameters = client.calls[0]
    assert "COS_AI_CONVERSATION_FEEDBACK" in statement
    assert parameters[:3] == ("feedback-1", "turn-1", "conversation-1")


def test_nothing_is_written_when_logging_is_disabled() -> None:
    client = RecordingClient()

    asyncio.run(writer(client, enabled=False).record_turn(turn()))

    assert client.calls == []


def test_a_snowflake_failure_never_propagates_to_the_caller() -> None:
    asyncio.run(writer(FailingClient()).record_turn(turn()))


def test_a_scheduled_write_runs_after_the_response_is_returned() -> None:
    client = RecordingClient()
    log_writer = writer(client)

    async def schedule_then_yield() -> None:
        log_writer.schedule_turn(turn())
        assert client.calls == []
        await asyncio.sleep(0)
        await asyncio.sleep(0)

    asyncio.run(schedule_then_yield())

    assert len(client.calls) == 1


def test_oversized_answer_text_is_capped() -> None:
    assert len(_capped("x" * (_MAX_TEXT_CHARS + 500))) == _MAX_TEXT_CHARS
