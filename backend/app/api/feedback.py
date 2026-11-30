from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.agent import get_cortex_agent_client
from app.auth.dependencies import AuthenticatedUser, get_authenticated_user
from app.models.agent import FeedbackRequest, FeedbackResponse
from app.services.audit_log import record_feedback_submitted
from app.services.conversation_log import (
    ConversationFeedbackRecord,
    conversation_log_writer,
)
from app.services.cortex_agent import CortexAgentClient, CortexAgentError
from app.services.feedback_correlation import feedback_correlation_store

router = APIRouter(prefix="/api", tags=["feedback"])


@router.post("/feedback", response_model=FeedbackResponse)
async def submit_feedback(
    feedback: FeedbackRequest,
    authenticated_user: Annotated[AuthenticatedUser, Depends(get_authenticated_user)],
    agent_client: Annotated[CortexAgentClient, Depends(get_cortex_agent_client)],
) -> FeedbackResponse:
    """Log fixed-category feedback and submit it to the Cortex Agent."""
    feedback_id = str(uuid4())
    categories = [_feedback_category(feedback.reason)] if feedback.reason else []
    orig_request_id = feedback_correlation_store.get(
        feedback.conversation_id,
        authenticated_user.profile.ntid,
    )
    try:
        await agent_client.submit_feedback(
            positive=feedback.rating == "helpful",
            categories=categories,
            orig_request_id=orig_request_id,
        )
    except CortexAgentError as exc:
        record_feedback_submitted(feedback_id, feedback, cortex_submitted=False)
        _log_feedback(feedback_id, feedback, authenticated_user, orig_request_id, False)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Feedback submission is unavailable.",
        ) from exc
    record_feedback_submitted(feedback_id, feedback, cortex_submitted=True)
    _log_feedback(feedback_id, feedback, authenticated_user, orig_request_id, True)
    return FeedbackResponse(feedback_id=feedback_id, cortex_submitted=True)


def _log_feedback(
    feedback_id: str,
    feedback: FeedbackRequest,
    authenticated_user: AuthenticatedUser,
    orig_request_id: str | None,
    cortex_submitted: bool,
) -> None:
    """Persist the rating for UAT review, attributed to market scope rather than NTID."""
    profile = authenticated_user.profile
    conversation_log_writer.schedule_feedback(
        ConversationFeedbackRecord(
            feedback_id=feedback_id,
            turn_id=feedback.turn_id,
            conversation_id=feedback.conversation_id,
            profile_code=profile.profile_code,
            scope_label=profile.scope_label,
            rating=feedback.rating,
            reason=feedback.reason,
            cortex_submitted=cortex_submitted,
            orig_request_id=orig_request_id,
        )
    )


def _feedback_category(reason: str) -> str:
    return {
        "correct_and_clear": "Correct and clear",
        "incorrect_result": "Incorrect result",
        "unclear_response": "Unclear response",
        "missing_detail": "Missing detail",
    }[reason]