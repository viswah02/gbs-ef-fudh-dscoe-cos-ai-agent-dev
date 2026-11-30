from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class AgentRunRequest(BaseModel):
    """A single user message submitted to the CoS agent."""

    model_config = ConfigDict(extra="forbid")

    message: str = Field(min_length=1, max_length=4_000)
    conversation_id: str | None = Field(default=None, max_length=128)
    conversation: list["ConversationMessage"] = Field(default_factory=list, max_length=20)


class ConversationMessage(BaseModel):
    """A prior exchange sent by the browser for stateless agent execution."""

    role: Literal["user", "assistant"]
    message: str = Field(min_length=1, max_length=4_000)


class Traceability(BaseModel):
    """Source metadata associated with an agent response."""

    query: str | None = None
    sources: list[str] = Field(default_factory=list)
    query_ids: list[str] = Field(default_factory=list)
    request_ids: list[str] = Field(default_factory=list)
    confidence: float | None = None
    verified_query: bool = False


class AgentTraceability(BaseModel):
    """Traceability returned by the conversational Agent answer API."""

    query: str | None = None
    sources: list[str] = Field(default_factory=list)
    query_ids: list[str] = Field(default_factory=list)
    confidence: float | None = None
    verified_query: bool = False


class TablePayload(BaseModel):
    columns: list[str]
    rows: list[list[str | int | float | None]]


class ChartPayload(BaseModel):
    chart_type: Literal["monthly_tracking", "heatmap"]
    title: str
    data: list[dict[str, str | int | float | None]]


class CitationPayload(BaseModel):
    """A display-safe Cortex Search citation attached to response text."""

    title: str | None = Field(default=None, max_length=1_000)
    excerpt: str | None = Field(default=None, max_length=8_000)
    source_id: str | None = Field(default=None, max_length=1_000)


class WarningPayload(BaseModel):
    """A non-fatal warning returned by Cortex Agents."""

    message: str = Field(min_length=1, max_length=4_000)
    code: str | None = Field(default=None, max_length=128)


class ToolStatusPayload(BaseModel):
    """A safe summary of a Cortex tool invocation and its terminal status."""

    tool_use_id: str = Field(min_length=1, max_length=1_000)
    name: str | None = Field(default=None, max_length=1_000)
    tool_type: str | None = Field(default=None, max_length=1_000)
    status: str | None = Field(default=None, max_length=1_000)
    requires_permission: bool = False


class ChartSpecPayload(BaseModel):
    """A validated Agent chart definition displayed as an accessible fallback."""

    chart_spec: str = Field(min_length=1, max_length=100_000)
    tool_use_id: str | None = Field(default=None, max_length=1_000)


class AgentPresentation(BaseModel):
    """Optional Snowflake response details suitable for the browser answer surface."""

    status: str | None = Field(default=None, max_length=1_000)
    run_id: str | None = Field(default=None, max_length=1_000)
    request_id: str | None = Field(default=None, max_length=1_000)
    is_elicitation: bool = False
    reasoning_available: bool = False
    citations: list[CitationPayload] = Field(default_factory=list)
    warnings: list[WarningPayload] = Field(default_factory=list)
    tools: list[ToolStatusPayload] = Field(default_factory=list)
    chart_specs: list[ChartSpecPayload] = Field(default_factory=list)


class AgentRunResponse(BaseModel):
    """Structured answer returned by the CoS agent."""

    conversation_id: str
    turn_id: str | None = None
    outcome: Literal["answer", "clarify", "abstain"]
    summary: str
    table: TablePayload | None = None
    chart: ChartPayload | None = None
    traceability: AgentTraceability
    presentation: AgentPresentation = Field(default_factory=AgentPresentation)


FeedbackRating = Literal["helpful", "not_helpful"]
FeedbackReason = Literal[
    "correct_and_clear",
    "incorrect_result",
    "unclear_response",
    "missing_detail",
]


class FeedbackRequest(BaseModel):
    """Fixed-category user evaluation of a response, with no identity fields."""

    model_config = ConfigDict(extra="forbid")

    conversation_id: str = Field(min_length=1, max_length=128)
    turn_id: str | None = Field(default=None, max_length=128)
    rating: FeedbackRating
    reason: FeedbackReason | None = None


class FeedbackResponse(BaseModel):
    """Acknowledgement for feedback recorded locally and sent to Cortex."""

    feedback_id: str
    accepted: bool = True
    cortex_submitted: bool