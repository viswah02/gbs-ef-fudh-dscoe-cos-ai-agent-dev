"""Structured audit events that omit prompts, answers, and secrets.

Session lifecycle events include the NTID alone (no query text, SQL, or
results) so UAT usage can be reconciled per user without ever pairing an
identity with the data it accessed, per the RLS/guardrail logging rule.
"""

import json
import logging

from app.models.agent import FeedbackRequest

audit_logger = logging.getLogger("app.audit")


def record_session_started(session_id: str, ntid: str, provider: str) -> None:
    """Record a successful login and the start of a backend session."""
    _record(
        {
            "event": "session_started",
            "session_id": session_id,
            "ntid": ntid,
            "provider": provider,
        }
    )


def record_session_ended(session_id: str, ntid: str, duration_ms: int, reason: str) -> None:
    """Record the end of a backend session, e.g. on explicit logout."""
    _record(
        {
            "event": "session_ended",
            "session_id": session_id,
            "ntid": ntid,
            "duration_ms": duration_ms,
            "reason": reason,
        }
    )


def record_login_failed(reason: str) -> None:
    """Record a failed login attempt. No identity is available at this point."""
    _record(
        {
            "event": "login_failed",
            "reason": reason,
        }
    )


def record_agent_request_completed(
    request_id: str,
    outcome: str,
    status_code: int,
    duration_ms: int,
) -> None:
    """Record safe metadata for a completed Agent request."""
    _record(
        {
            "event": "agent_request_completed",
            "request_id": request_id,
            "outcome": outcome,
            "status_code": status_code,
            "duration_ms": duration_ms,
        }
    )


def record_agent_request_failed(request_id: str, duration_ms: int) -> None:
    """Record safe metadata for an unavailable Agent request."""
    _record(
        {
            "event": "agent_request_failed",
            "request_id": request_id,
            "status_code": 503,
            "duration_ms": duration_ms,
        }
    )


def record_feedback_submitted(
    feedback_id: str,
    feedback: FeedbackRequest,
    cortex_submitted: bool,
) -> None:
    """Record fixed-category feedback without user identity or free text."""
    _record(
        {
            "event": "answer_feedback_submitted",
            "feedback_id": feedback_id,
            "conversation_id": feedback.conversation_id,
            "rating": feedback.rating,
            "reason": feedback.reason,
            "cortex_submitted": cortex_submitted,
        }
    )


def _record(event: dict[str, str | int | None]) -> None:
    audit_logger.info(json.dumps(event, separators=(",", ":"), sort_keys=True))