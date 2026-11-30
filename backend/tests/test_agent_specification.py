from pathlib import Path

import pytest

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
pytestmark = pytest.mark.skipif(
    not (REPOSITORY_ROOT / "semantic").is_dir(),
    reason="Semantic artifacts are maintained outside this application source snapshot.",
)


@pytest.mark.parametrize(
    ("filename", "finance_view", "anomaly_view"),
    [
        (
            "agent_creation/create_agent.sql",
            "FUDH_DEV.CORTEX_AI.COS_MAJOR70_ANALYSIS",
            "FUDH_DEV.CORTEX_AI.COS_ANOMALY_ANALYSIS",
        ),
        (
            "create_agent_temp.sql",
            "FUDH_DEV.CORTEX_AI.COS_MAJOR70_ANALYSIS_TEMP",
            "FUDH_DEV.CORTEX_AI.COS_ANOMALY_ANALYSIS_TEMP",
        ),
    ],
)
def test_agent_specification_preserves_routing_and_guardrail_contract(
    filename: str,
    finance_view: str,
    anomaly_view: str,
) -> None:
    specification = (REPOSITORY_ROOT / "semantic" / filename).read_text(encoding="utf-8")

    for required_text in (
        "Use finance_analyst",
        "Use anomaly_analyst",
        "use the ticket_count metric for ticket totals",
        "Never sum YTD figures across multiple periods",
        "Standard, Statistical, and Markup costs are different",
        "TopSide or HFM Adjustment mean Z4 VT13",
        "refuse raw data-export requests",
        "Never call a tool to retrieve every anomaly, every column, or SELECT *",
        "Report only figures and findings returned by that tool",
        "Do not claim data was retrieved when no tool result was returned",
    ):
        assert required_text in specification

    assert f'finance_analyst:\n    semantic_view: "{finance_view}"' in specification
    assert f'anomaly_analyst:\n    semantic_view: "{anomaly_view}"' in specification


def test_final_anomaly_view_preserves_action_ticket_contract() -> None:
    specification = (
        REPOSITORY_ROOT
        / "semantic"
        / "semantic_layer_creation"
        / "create_anomaly_semantic_view.sql"
    ).read_text(encoding="utf-8")

    for required_text in (
        "call_to_action IS NULL, NULL, fact_anomaly_outcome.anomaly_id",
        "A ticket is one emitted outcome with a governed non-null call_to_action",
        "action_ticket_count_by_market",
        "governed_anomaly_report",
    ):
        assert required_text in specification

    assert "A ticket is a non-volume-driven emitted analytical outcome" not in specification


@pytest.mark.parametrize(
    "filename",
    [
        "agent_creation/create_agent.sql",
        "create_agent_temp.sql",
    ],
)
def test_agent_product_vocabulary_resolves_to_mpg(filename: str) -> None:
    specification = (REPOSITORY_ROOT / "semantic" / filename).read_text(encoding="utf-8")

    assert "MPG means Product, Brand, or Profit" in specification
    assert "Product always means the official MPG code/name" in specification
    assert "Resolve a Product to its MPG first" in specification
    assert "MPG means Brand or Profit" not in specification


def test_finance_semantic_view_keeps_product_off_material_level() -> None:
    specification = (
        REPOSITORY_ROOT
        / "semantic"
        / "semantic_layer_creation"
        / "create_semantic_view.sql"
    ).read_text(encoding="utf-8")

    assert "mpg_name WITH SYNONYMS ('product', 'product name', 'brand'" in specification
    assert "Product is not a synonym for this material-level field" in specification
    assert "Do not use this field for Product, Brand, or Profit requests" in specification
    assert "brand_name WITH SYNONYMS ('brand', 'product'" not in specification
    forbidden_material_synonyms = (
        "material_name WITH SYNONYMS "
        "('presentation', 'SKU description', 'product description')"
    )
    assert forbidden_material_synonyms not in specification


@pytest.mark.parametrize(
    "filename",
    [
        "semantic_layer_creation/create_anomaly_semantic_view.sql",
        "create_semantic_view_temp.sql",
        "create_anomaly_semantic_view_temp.sql",
    ],
)
def test_other_semantic_views_resolve_product_to_mpg(filename: str) -> None:
    specification = (REPOSITORY_ROOT / "semantic" / filename).read_text(encoding="utf-8")

    assert "mpg_name WITH SYNONYMS ('product', 'product name', 'brand'" in specification
    assert "Product, Brand, and Profit" in specification


@pytest.mark.parametrize(
    "filename",
    [
        "agent_creation/create_agent.sql",
        "create_agent_temp.sql",
    ],
)
def test_agent_preserves_zero_actual_products_without_ranking_them(filename: str) -> None:
    specification = (REPOSITORY_ROOT / "semantic" / filename).read_text(encoding="utf-8")

    assert "Rank only rows with posted Actuals" in specification
    assert 'labeled "No actual posted versus budget"' in specification
    assert "do not exclude them, count them toward the requested top-N" in specification
    assert "do not" in specification and "ordinary best performers" in specification


def test_feedback_semantic_contracts_are_explicit() -> None:
    semantic_view = (
        REPOSITORY_ROOT
        / "semantic"
        / "semantic_layer_creation"
        / "create_semantic_view.sql"
    ).read_text(encoding="utf-8")
    model_tables = (
        REPOSITORY_ROOT / "semantic" / "model_creation" / "create_model_tables.sql"
    ).read_text(encoding="utf-8")
    model_views = (
        REPOSITORY_ROOT / "semantic" / "model_creation" / "create_model_views.sql"
    ).read_text(encoding="utf-8")
    agent = (
        REPOSITORY_ROOT / "semantic" / "agent_creation" / "create_agent.sql"
    ).read_text(encoding="utf-8")

    assert "gm_performance_pct AS 100 * gm_actuals" in semantic_view
    assert "percentage metrics ending in _pct are already scaled by 100" in agent
    assert "use business-friendly SQL aliases with spaces and no underscores" in agent
    assert "z4_standard_amount / NULLIF(ABS(z4_actual_cost_quantity), 0)" in semantic_view
    actual_cost_formula = (
        "z4_major_700_vt10_standard_amount_ytd / "
        "NULLIF(z4.z4_major_700_vt10_actual_units_ytd, 0)"
    )
    material_name_fallback = (
        "COALESCE(MAX(NULLIF(TRIM(material_name), '')), "
        "MAX(NULLIF(TRIM(internal_material_name), '')))"
    )
    sku_price_cost_metric = (
        "price_cost_impact AS "
        "SUM(fact_sku_variance_decomposition.sku_price_cost_impact_fact)"
    )
    assert actual_cost_formula in model_views
    assert material_name_fallback in model_tables
    assert sku_price_cost_metric in semantic_view


@pytest.mark.parametrize(
    "filenames",
    [
        ("model_creation/create_model_tables.sql", "model_creation/create_model_views.sql"),
        ("create_model_temp.sql",),
    ],
)
def test_anomaly_model_preserves_approved_terminal_flow(filenames: tuple[str, ...]) -> None:
    # The canonical model DDL is split across table and view scripts; the temp copy is one file.
    specification = "\n".join(
        (REPOSITORY_ROOT / "semantic" / filename).read_text(encoding="utf-8")
        for filename in filenames
    )

    for required_text in (
        "SELECT 'materiality_threshold_usd' AS parameter_name, 250000::NUMBER",
        "'IMMATERIAL_NOISE' AS anomaly_type",
        "'ONE_SIDED_POSTING' AS anomaly_type",
        "' The remaining variance reflects a price offset.'",
        "'FX_OR_TOPSIDE' AS anomaly_type",
        "'Check SAP for a potential reclassification",
        "'Confirm the mapping with the designated data owner.' AS call_to_action",
        "'Check SAP' AS call_to_action",
        "'Check GMX submission' AS call_to_action",
        "'Z4 standard unit cost '",
        "' differs from GMX total local unit cost '",
        "AND COALESCE(p.is_local_cost_mismatch, FALSE) = FALSE",
        "WHERE outcome.anomaly_rule NOT IN ('A04', 'A11')",
    ):
        assert required_text in specification

    for forbidden_text in (
        "Highlight the top five SKU drivers and auto-close.",
        "Highlight the top five SKU drivers, note the price offset, and auto-close.",
        "Surface the MPG and residual as an FX or consolidation explanation",
    ):
        assert forbidden_text not in specification


def test_anomaly_snapshot_preserves_ranked_driver_contract() -> None:
    specification = (
        REPOSITORY_ROOT / "semantic" / "create_anomaly_report_snapshots.sql"
    ).read_text(encoding="utf-8")

    for required_text in (
        "VW_COS_BELOW_THRESHOLD_MPG_DRIVERS driver",
        "WHERE o.anomaly_rule = 'A01'",
        "VW_COS_ONE_SIDED_SKU_DRIVERS driver",
        "WHERE o.anomaly_rule = 'A15'",
        "AND driver.driver_level = 'MPG'",
        "WHERE o.anomaly_rule IN ('A02', 'A03', 'A08', 'A09', 'A10', 'A15')",
        "WHERE o.anomaly_rule IN ('A02', 'A03', 'A04')",
        "d.volume_driver_rank + 1 AS driver_rank",
        "AND driver.driver_rank <= 5",
        "AND d.volume_driver_rank <= 5",
        "WHERE o.anomaly_rule IN ('A09', 'A10')",
    ):
        assert required_text in specification
