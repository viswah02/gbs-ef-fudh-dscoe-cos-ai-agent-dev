"""Snowflake conversation logging for the UAT phase.

Writes one row per Agent turn and one row per feedback submission to the configured
Snowflake schema, so UAT reviewers can read back the question, the answer, the
generated SQL, and the Snowflake query IDs behind it.

Identity rule: a turn is attributed to the caller's governed market scope
(profile code, scope label, entitled markets) and never to an NTID.

Writes are best effort. A logging failure is recorded locally and never affects
the user's answer.
"""

from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import dataclass, field
from typing import Any

from app.config import Settings, settings
from app.services.snowflake_client import SnowflakeClient

logger = logging.getLogger(__name__)

# LLM output is unbounded; keep a single turn from becoming a pathological row.
_MAX_TEXT_CHARS = 100_000

_INSERT_TURN = """
INSERT INTO COS_AI_CONVERSATION_TURN (
    turn_id, conversation_id, turn_index, duration_ms, streamed,
    profile_code, scope_label, allowed_markets,
    outcome, error_kind, http_status,
    question_text, answer_text, reasoning_text,
    generated_sql, semantic_sources, snowflake_query_ids,
    snowflake_request_id, run_id, agent_version,
    confidence, verified_query, is_elicitation,
    result_row_count, result_column_count, had_table, had_chart,
    warnings, tools, citations,
    input_tokens, cached_input_tokens, output_tokens, total_tokens, models, token_usage
)
SELECT
    %s, %s, %s, %s, %s,
    %s, %s, TO_ARRAY(PARSE_JSON(%s)),
    %s, %s, %s,
    %s, %s, %s,
    TO_ARRAY(PARSE_JSON(%s)), TO_ARRAY(PARSE_JSON(%s)), TO_ARRAY(PARSE_JSON(%s)),
    %s, %s, %s,
    %s, %s, %s,
    %s, %s, %s, %s,
    PARSE_JSON(%s), PARSE_JSON(%s), PARSE_JSON(%s),
    %s, %s, %s, %s, TO_ARRAY(PARSE_JSON(%s)), PARSE_JSON(%s)
"""

_INSERT_FEEDBACK = """
INSERT INTO COS_AI_CONVERSATION_FEEDBACK (
    feedback_id, turn_id, conversation_id,
    profile_code, scope_label,
    rating, reason, cortex_submitted, orig_request_id
)
VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
"""


@dataclass(frozen=True)
class ConversationTurnRecord:
    """Everything worth retaining about one Agent turn."""

    turn_id: str
    conversation_id: str
    turn_index: int
    duration_ms: int
    streamed: bool
    profile_code: str | None = None
    scope_label: str | None = None
    allowed_markets: list[str] = field(default_factory=list)
    outcome: str = "answer"
    error_kind: str | None = None
    http_status: int = 200
    question_text: str = ""
    answer_text: str = ""
    reasoning_text: str = ""
    generated_sql: list[str] = field(default_factory=list)
    semantic_sources: list[str] = field(default_factory=list)
    snowflake_query_ids: list[str] = field(default_factory=list)
    snowflake_request_id: str | None = None
    run_id: str | None = None
    agent_version: str | None = None
    confidence: float | None = None
    verified_query: bool = False
    is_elicitation: bool = False
    result_row_count: int | None = None
    result_column_count: int | None = None
    had_table: bool = False
    had_chart: bool = False
    warnings: list[dict[str, Any]] = field(default_factory=list)
    tools: list[dict[str, Any]] = field(default_factory=list)
    citations: list[dict[str, Any]] = field(default_factory=list)
    input_tokens: int | None = None
    cached_input_tokens: int | None = None
    output_tokens: int | None = None
    total_tokens: int | None = None
    models: list[str] = field(default_factory=list)
    token_usage: list[dict[str, Any]] = field(default_factory=list)


@dataclass(frozen=True)
class ConversationFeedbackRecord:
    """One fixed-category rating of an answer."""

    feedback_id: str
    conversation_id: str
    rating: str
    turn_id: str | None = None
    profile_code: str | None = None
    scope_label: str | None = None
    reason: str | None = None
    cortex_submitted: bool = False
    orig_request_id: str | None = None


class ConversationLogWriter:
    """Appends UAT conversation rows to Snowflake without blocking the caller."""

    def __init__(self, app_settings: Settings, client: SnowflakeClient | None = None) -> None:
        self._settings = app_settings
        self._client = client or SnowflakeClient(app_settings)
        self._pending: set[asyncio.Task[None]] = set()

    def schedule_turn(self, turn: ConversationTurnRecord) -> None:
        """Log a turn after the response has been handed to the browser."""
        self._schedule(self.record_turn(turn))

    def schedule_feedback(self, feedback: ConversationFeedbackRecord) -> None:
        """Log a feedback submission after the acknowledgement has been sent."""
        self._schedule(self.record_feedback(feedback))

    async def record_turn(self, turn: ConversationTurnRecord) -> None:
        await self._write(
            _INSERT_TURN,
            (
                turn.turn_id,
                turn.conversation_id,
                turn.turn_index,
                turn.duration_ms,
                turn.streamed,
                turn.profile_code,
                turn.scope_label,
                json.dumps(turn.allowed_markets),
                turn.outcome,
                turn.error_kind,
                turn.http_status,
                _capped(turn.question_text),
                _capped(turn.answer_text),
                _capped(turn.reasoning_text),
                json.dumps(turn.generated_sql),
                json.dumps(turn.semantic_sources),
                json.dumps(turn.snowflake_query_ids),
                turn.snowflake_request_id,
                turn.run_id,
                turn.agent_version,
                turn.confidence,
                turn.verified_query,
                turn.is_elicitation,
                turn.result_row_count,
                turn.result_column_count,
                turn.had_table,
                turn.had_chart,
                json.dumps(turn.warnings),
                json.dumps(turn.tools),
                json.dumps(turn.citations),
                turn.input_tokens,
                turn.cached_input_tokens,
                turn.output_tokens,
                turn.total_tokens,
                json.dumps(turn.models),
                json.dumps(turn.token_usage),
            ),
            "turn",
        )

    async def record_feedback(self, feedback: ConversationFeedbackRecord) -> None:
        await self._write(
            _INSERT_FEEDBACK,
            (
                feedback.feedback_id,
                feedback.turn_id,
                feedback.conversation_id,
                feedback.profile_code,
                feedback.scope_label,
                feedback.rating,
                feedback.reason,
                feedback.cortex_submitted,
                feedback.orig_request_id,
            ),
            "feedback",
        )

    async def _write(self, statement: str, parameters: tuple[Any, ...], kind: str) -> None:
        if not self._settings.conversation_logging_enabled:
            return
        try:
            await self._client.execute_query(statement, parameters)
        except Exception as error:
            logger.warning(
                "Conversation %s log write failed: %s: %s",
                kind,
                type(error).__name__,
                error,
            )

    def _schedule(self, coroutine: Any) -> None:
        try:
            task = asyncio.get_running_loop().create_task(coroutine)
        except RuntimeError:
            coroutine.close()
            return
        # Hold a reference so the loop cannot garbage-collect the pending write.
        self._pending.add(task)
        task.add_done_callback(self._pending.discard)


def _capped(value: str) -> str:
    return value if len(value) <= _MAX_TEXT_CHARS else value[:_MAX_TEXT_CHARS]


conversation_log_writer = ConversationLogWriter(settings)
