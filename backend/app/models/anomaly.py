from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.models.agent import Traceability


class Anomaly(BaseModel):
    period: str
    market: str
    severity: Literal["WATCH", "WARNING", "CRITICAL"]
    classification: Literal["volume", "price", "mixed"]
    actual: float
    budget: float
    variance: float
    top_drivers: list[str]


class AnomalyResponse(BaseModel):
    anomalies: list[Anomaly]
    traceability: Traceability


ReportBasis = Literal["YTD", "PTD"]
GeographyLevel = Literal["global", "cluster", "market"]
ReportOutcome = Literal["ready", "not_supported"]


class ReportScope(BaseModel):
    """A requested aggregation level, not an authorization claim."""

    model_config = ConfigDict(extra="forbid")

    level: GeographyLevel = "global"
    value: str | None = Field(default=None, min_length=1, max_length=64)


class AnomalyReportRequest(BaseModel):
    """Filter state for a governed anomaly report."""

    model_config = ConfigDict(extra="forbid")

    period: str = Field(default="AP6", pattern=r"^AP(?:0?[1-9]|1[0-2])$")
    basis: ReportBasis = "YTD"
    scope: ReportScope = Field(default_factory=ReportScope)


class AnomalyReportKpis(BaseModel):
    """Top-line counts displayed with a report."""

    ticket_count: int
    anomaly_count: int
    # Below-threshold A01 rows counted in anomaly_count but carrying no severity.
    immaterial_count: int = 0
    critical_count: int
    warning_count: int
    watch_count: int
    total_cos: float | None = None
    budget_cos: float | None = None


class AnomalyReportDriver(BaseModel):
    """A ranked MPG or material driver attached to a report outcome."""

    level: Literal["MPG", "MATERIAL"]
    code: str
    name: str | None = None
    # Rank 1 is the leading MPG except for mapping issues; ranks 2-6 are up to five SKU drivers.
    rank: int = Field(ge=1, le=6)
    impact_amount: float | None = None
    actual_amount: float | None = None
    budget_amount: float | None = None
    variance_amount: float | None = None


class AnomalyReportRow(BaseModel):
    """A governed report row suitable for the anomaly report surface."""

    # The below-threshold summary carries no severity: it reports context, not a finding.
    severity: Literal["CRITICAL", "WARNING", "WATCH"] | None = None
    account_code: str
    account_name: str
    cluster: str
    market: str
    mpg: str | None = None
    material_code: str | None = None
    material_name: str | None = None
    drivers: list[AnomalyReportDriver] = Field(default_factory=list)
    actual: float | None = None
    variance_vs_budget: float | None = None
    budget: float | None = None
    cost_delta: float | None = None
    unassigned_variance: float | None = None
    impact_ytd: float | None = None
    projected_full_year_impact: float | None = None
    projection_method: Literal["ANNUALIZED_YTD_RUN_RATE"] | None = None
    anomaly_rule: str | None = None
    source_view: str | None = None
    root_cause: str
    action_suggested: str
    evidence: str | None = None
    comments: str


class AnomalyReportSection(BaseModel):
    """A report grouping that preserves the volume versus price/other split."""

    title: str
    # Stable identifier so clients never have to branch on the display title.
    kind: str = "PRICE_OR_OTHER"
    rows: list[AnomalyReportRow] = Field(default_factory=list)


class AnomalyScopeInfluence(BaseModel):
    """Contribution of one child geography to its parent anomaly scope."""

    level: Literal["cluster", "market"]
    key: str
    label: str
    anomaly_count: int
    share_of_parent: float = Field(ge=0, le=1)
    critical_count: int
    warning_count: int
    watch_count: int
    leading_root_cause: str | None = None
    leading_root_cause_count: int = 0


class AnomalyReportResponse(BaseModel):
    """Report contract for published live Snowflake data."""

    outcome: ReportOutcome
    period: str
    basis: ReportBasis
    scope: ReportScope
    source_mode: Literal["live"]
    refresh_run_id: str | None = None
    last_updated_at: datetime | None = None
    materialization_query_id: str | None = None
    materialization_query_sql: str | None = None
    message: str | None = None
    summary: str | None = None
    kpis: AnomalyReportKpis | None = None
    influences: list[AnomalyScopeInfluence] = Field(default_factory=list)
    sections: list[AnomalyReportSection] = Field(default_factory=list)
    traceability: Traceability | None = None
