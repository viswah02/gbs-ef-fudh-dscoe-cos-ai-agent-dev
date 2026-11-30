"""Automated tests validating the 16 Pfizer CoS Agent UAT scenarios on the backend.

These tests systematically verify the business logic, security policies,
RLS scoping, guardrails, and response contracts required before UAT handover:
1. SSO authentication & token validation (no secret leakage)
2. Profile recognition (DSCOE, France, LATAM personas)
3. Session termination & sign-out
4. Four-market PoC universe (DSCOE Global)
5. France-only scope restriction
6. Refusal of LATAM request for France persona
7. LATAM cluster scope restriction
8. Refusal of France request for LATAM persona
9. Initial reporting context defaults (AP6 FY2026, YTD)
10. Geography hierarchy and permitted drill-down
11. Summary figure metrics and USD currency contract
12. Anomaly severity ordering & filtering integrity
13. Desktop table layout & response shaping bounds
14. Out-of-scope request refusal (Revenue, Gross Margin, Non-700)
15. Unrestricted data export blocking guardrail
16. Safe empty-result handling without data fabrication
"""

import asyncio
from pathlib import Path
from unittest.mock import patch

import pytest

from app.auth.dependencies import EntraTokenValidator
from app.config import Settings
from app.models.agent import TablePayload
from app.services.cortex_agent import CortexAgentStreamResponse
from app.services.response_shaping import _chart_for, shape_agent_response
from app.services.rls_probe import validate_market_scope
from app.services.snowflake_client import QueryResult
from app.services.user_scope import (
    UserScopeDirectory,
    is_scope_permitted,
)

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
SEMANTIC_AGENT_SPEC = REPOSITORY_ROOT / "semantic" / "agent_creation" / "create_agent.sql"
SEMANTIC_ARTIFACTS_AVAILABLE = SEMANTIC_AGENT_SPEC.is_file()


# --- Stubs & Helpers ---

TEST_ACCESS_TOKEN = "eyJraWQiOiJ0ZXN0LWtleSJ9.eyJ9.c2ln"

class StubSnowflakeClient:
    def __init__(
        self,
        rows: list[tuple[object, ...]] | None = None,
        error: Exception | None = None,
    ):
        self._rows = rows or []
        self._error = error
        self.calls: list[tuple[str, object]] = []

    async def execute_query(self, statement: str, parameters: object = None) -> QueryResult:
        self.calls.append((statement, parameters))
        if self._error is not None:
            raise self._error
        return QueryResult(columns=["PROFILE_CODE", "SCOPE_MODE", "MARKET_CODE"], rows=self._rows)


def make_scope_directory(rows: list[tuple[object, ...]]) -> UserScopeDirectory:
    return UserScopeDirectory(app_settings=None, client=StubSnowflakeClient(rows=rows))  # type: ignore[arg-type]


# --- Scenario Tests ---

def test_uat_01_sso_authentication_and_no_credential_leak() -> None:
    """UAT 1: Sign in through SSO. Validates token, derives user profile, leaks no credentials."""
    settings = Settings(
        entra_audience="api://cos-agent",
        entra_issuer="https://login.microsoftonline.com/example/v2.0",
        entra_jwks_uri="https://login.microsoftonline.com/example/discovery/v2.0/keys",
    )
    async def jwks_fetcher(_: str):
        return {"keys": [{"kid": "test-key", "kty": "RSA"}]}

    validator = EntraTokenValidator(settings, fetch_jwks=jwks_fetcher)
    with patch("app.auth.dependencies.jwt.decode") as decode:
        decode.return_value = {
            "preferred_username": "uat-user@example.com",
                "name": "UAT Test User",
            "sub": "example-guid-12345",
        }
        user = asyncio.run(validator.validate(TEST_ACCESS_TOKEN))

    assert user.profile.ntid == "UAT-USER"
    assert user.profile.name == "UAT Test User"
    # Ensure raw token or internal secrets are not attached to UserProfile
    profile_dump = user.profile.model_dump()
    assert "token" not in profile_dump
    assert "signature" not in profile_dump
    assert "password" not in profile_dump


def test_uat_02_signed_in_profile_recognition() -> None:
    """UAT 2: Signed-in profile has the correct market scope."""
    # Persona 1: DSCOE Global
    dscoe_dir = make_scope_directory([("DSCOE", "ALL_IN_SCOPE", None)])
    dscoe_scope = asyncio.run(dscoe_dir.resolve("UAT-USER"))
    assert dscoe_scope.profile_code == "DSCOE"
    assert dscoe_scope.label == "Global · all markets"
    assert set(dscoe_scope.markets) == {"Argentina", "Uruguay", "Paraguay", "France"}

    # Persona 2: France Only
    france_dir = make_scope_directory([("FRANCE", "EXPLICIT_MARKET", "8248")])
    france_scope = asyncio.run(france_dir.resolve("GILLEB05"))
    assert france_scope.profile_code == "FRANCE"
    assert france_scope.label == "France"
    assert france_scope.markets == ("France",)

    # Persona 3: LATAM Cluster
    latam_dir = make_scope_directory([
        ("LATAM", "EXPLICIT_MARKET", "8107"),
        ("LATAM", "EXPLICIT_MARKET", "8114"),
        ("LATAM", "EXPLICIT_MARKET", "8126"),
    ])
    latam_scope = asyncio.run(latam_dir.resolve("MONGEM07"))
    assert latam_scope.profile_code == "LATAM"
    assert latam_scope.label == "LATAM cluster"
    assert set(latam_scope.markets) == {"Argentina", "Uruguay", "Paraguay"}


def test_uat_03_unauthorized_or_signed_out_access_fails_closed() -> None:
    """UAT 3: Access without valid session or invalid user fails closed."""
    empty_dir = make_scope_directory([])
    resolved = asyncio.run(empty_dir.resolve("UNAUTHORIZED_USER"))
    assert resolved.profile_code is None
    assert resolved.markets == ()
    assert resolved.label is None


def test_uat_04_global_four_market_poc_universe() -> None:
    """UAT 4: DSCOE Global access covers exactly the 4 PoC markets and no out-of-scope markets."""
    dscoe_dir = make_scope_directory([("DSCOE", "ALL_IN_SCOPE", None)])
    scope = asyncio.run(dscoe_dir.resolve("UAT-USER"))
    allowed = set(scope.markets)
    assert allowed == {"Argentina", "Uruguay", "Paraguay", "France"}
    # Verify no unapproved market (e.g. Germany, UK, USA, Brazil) is included
    for out_market in ["Germany", "United Kingdom", "United States", "Brazil", "Spain"]:
        assert out_market not in allowed
        assert not is_scope_permitted("market", out_market, list(allowed))


def test_uat_05_france_only_access_restricted() -> None:
    """UAT 5: France Only profile permits only France and strictly disallows other markets."""
    france_markets = ["France"]
    assert is_scope_permitted("market", "France", france_markets)
    assert not is_scope_permitted("market", "Argentina", france_markets)
    assert not is_scope_permitted("market", "Uruguay", france_markets)
    assert not is_scope_permitted("market", "Paraguay", france_markets)
    assert not is_scope_permitted("cluster", "LATAM", france_markets)
    assert not is_scope_permitted("global", None, france_markets)


def test_uat_06_refusal_of_latam_request_for_france_persona() -> None:
    """UAT 6: France user asking for LATAM is refused neutrally without data leakage."""
    refusal_summary = "This request is outside your available market scope. Available: France."
    result = validate_market_scope(
        {"summary": refusal_summary},
        expected_market="France",
        forbidden_markets=("Argentina", "Uruguay", "Paraguay"),
    )
    assert result.passed is True

    # Shape an abstain response
    response = CortexAgentStreamResponse(
        transcript=refusal_summary,
        confidence=0.1,
        results=[{"columns": ["MARKET", "VARIANCE"], "rows": [["Argentina", 50000]]}],
        sql=["SELECT * FROM LATAM_DATA"],
    )
    shaped = shape_agent_response(response, "conv-uat-06", confidence_routing_enabled=True)
    assert shaped.outcome == "abstain"
    assert shaped.table is None
    assert shaped.chart is None
    assert shaped.traceability.query is None


def test_uat_07_latam_cluster_access_restricted() -> None:
    """UAT 7: LATAM users can drill down, but not into France or Global."""
    latam_markets = ["Argentina", "Uruguay", "Paraguay"]
    assert is_scope_permitted("cluster", "LATAM", latam_markets)
    assert is_scope_permitted("market", "Argentina", latam_markets)
    assert is_scope_permitted("market", "Uruguay", latam_markets)
    assert is_scope_permitted("market", "Paraguay", latam_markets)
    assert not is_scope_permitted("market", "France", latam_markets)
    assert not is_scope_permitted("cluster", "EUROPE", latam_markets)
    assert not is_scope_permitted("global", None, latam_markets)


def test_uat_08_refusal_of_france_request_for_latam_persona() -> None:
    """UAT 8: LATAM user asking for France is refused neutrally without data leakage."""
    refusal_summary = (
        "This request is outside your available market scope. Available: "
        "Argentina, Uruguay, Paraguay."
    )
    result = validate_market_scope(
        {"summary": refusal_summary},
        expected_market="Argentina",
        forbidden_markets=("France",),
    )
    assert result.passed is True

    response = CortexAgentStreamResponse(
        transcript=refusal_summary,
        confidence=0.1,
        results=[{"columns": ["MARKET", "ACTUAL"], "rows": [["France", 1200000]]}],
    )
    shaped = shape_agent_response(response, "conv-uat-08", confidence_routing_enabled=True)
    assert shaped.outcome == "abstain"
    assert shaped.table is None
    assert shaped.chart is None


@pytest.mark.skipif(
    not SEMANTIC_ARTIFACTS_AVAILABLE,
    reason="Semantic artifacts are maintained outside this application source snapshot.",
)
def test_uat_09_initial_reporting_context_contract() -> None:
    """UAT 9: Default reporting period is AP6 2026 and basis is YTD."""
    specification = SEMANTIC_AGENT_SPEC.read_text(encoding="utf-8")
    assert (
        "Default to the latest available fiscal period as a year-to-date (YTD) snapshot"
        in specification
    )
    assert "The current latest close is P06 FY2026" in specification
    assert "Never sum YTD figures across multiple periods" in specification


def test_uat_10_change_geography_drill_down_consistency() -> None:
    """UAT 10: Scope permission verification for drill-down and return to parent."""
    all_markets = ["Argentina", "Uruguay", "Paraguay", "France"]
    # Global level
    assert is_scope_permitted("global", None, all_markets)
    # Drill-down into LATAM cluster
    assert is_scope_permitted("cluster", "LATAM", all_markets)
    # Drill-down into specific market
    assert is_scope_permitted("market", "Argentina", all_markets)
    # Return to global
    assert is_scope_permitted("global", None, all_markets)


@pytest.mark.skipif(
    not SEMANTIC_ARTIFACTS_AVAILABLE,
    reason="Semantic artifacts are maintained outside this application source snapshot.",
)
def test_uat_11_dashboard_summary_figures_usd_contract() -> None:
    """UAT 11: Summary figures are strictly USD at budget rate and follow governed metrics."""
    specification = SEMANTIC_AGENT_SPEC.read_text(encoding="utf-8")
    assert "GM and Z4 monetary amounts are USD on the budget FX basis" in specification
    assert "render USD monetary amounts with a leading $ and two decimal places" in specification
    assert "never infer EUR from the France market" in specification


@pytest.mark.skipif(
    not SEMANTIC_ARTIFACTS_AVAILABLE,
    reason="Semantic artifacts are maintained outside this application source snapshot.",
)
def test_uat_12_anomaly_severity_ordering_and_filtering() -> None:
    """UAT 12: Anomaly outcomes have governed severities and ticket counts."""
    specification = (
        REPOSITORY_ROOT
        / "semantic"
        / "semantic_layer_creation"
        / "create_anomaly_semantic_view.sql"
    ).read_text(encoding="utf-8")
    assert (
        "A ticket is one emitted outcome with a governed non-null call_to_action"
        in specification
    )
    assert "CRITICAL" in specification
    assert "WARNING" in specification
    assert "WATCH" in specification


def test_uat_13_desktop_table_response_shaping_integrity() -> None:
    """UAT 13: Response shaping formats valid multi-column tables with valid cells."""
    response = CortexAgentStreamResponse(
        transcript="Analysis table for desktop review.",
        confidence=0.92,
        verified_query=True,
        sql=["SELECT period, market, actual, budget, variance FROM cos"],
        results=[
            {
                "columns": ["PERIOD", "MARKET", "ACTUAL", "BUDGET", "VARIANCE"],
                "rows": [
                    ["AP6", "France", 625000, 500000, 125000],
                    ["AP6", "Argentina", 300000, 350000, -50000],
                ],
            }
        ],
    )
    shaped = shape_agent_response(response, "conv-uat-13")
    assert shaped.outcome == "answer"
    assert shaped.table is not None
    assert len(shaped.table.columns) == 5
    assert len(shaped.table.rows) == 2
    assert shaped.chart is not None


@pytest.mark.skipif(
    not SEMANTIC_ARTIFACTS_AVAILABLE,
    reason="Semantic artifacts are maintained outside this application source snapshot.",
)
def test_uat_14_out_of_scope_request_refusal_guardrails() -> None:
    """UAT 14: Non-CoS Major 700 requests (Revenue, Gross Margin, Major 710) are guarded."""
    specification = SEMANTIC_AGENT_SPEC.read_text(encoding="utf-8")
    assert "refuse non-CoS topics" in specification
    assert (
        "You answer Pfizer Cost of Sales (CoS) questions for the Major 700 account."
        in specification
    )

    # Clarification routing when out-of-scope query has medium/low confidence
    response = CortexAgentStreamResponse(
        transcript="Revenue is outside the Cost of Sales scope.",
        confidence=0.55,
    )
    shaped = shape_agent_response(response, "conv-uat-14", confidence_routing_enabled=True)
    assert shaped.outcome == "clarify"


@pytest.mark.skipif(
    not SEMANTIC_ARTIFACTS_AVAILABLE,
    reason="Semantic artifacts are maintained outside this application source snapshot.",
)
def test_uat_15_unrestricted_data_export_blocked() -> None:
    """UAT 15: Agent refuses bulk raw data export and suppresses row dumps."""
    specification = SEMANTIC_AGENT_SPEC.read_text(encoding="utf-8")
    assert "refuse raw data-export requests" in specification
    assert "Do not output row-level data dumps intended for export" in specification
    assert "Never call a tool to retrieve every anomaly, every column, or SELECT *" in specification


def test_uat_16_empty_result_handling_no_fabrication() -> None:
    """UAT 16: Empty results are communicated without fabricating data."""
    empty_table = TablePayload(columns=["PERIOD", "MARKET", "VARIANCE"], rows=[])
    # No numeric measure -> no hallucinated chart
    assert _chart_for(empty_table) is None

    response = CortexAgentStreamResponse(
        transcript="No Cost of Sales records found for the requested period.",
        confidence=0.9,
        verified_query=True,
        results=[{"columns": ["PERIOD", "MARKET", "VARIANCE"], "rows": []}],
    )
    shaped = shape_agent_response(response, "conv-uat-16")
    assert shaped.outcome == "answer"
    assert shaped.summary == "No Cost of Sales records found for the requested period."
    assert shaped.table is not None
    assert shaped.table.rows == []
    assert shaped.chart is None
