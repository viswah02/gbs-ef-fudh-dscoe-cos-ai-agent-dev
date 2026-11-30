"""Shared mapping logic for published anomaly-report snapshots."""

from __future__ import annotations

from typing import Any

from snowflake.connector.errors import ProgrammingError

from app.models.anomaly import (
    AnomalyReportDriver,
    AnomalyReportKpis,
    AnomalyReportRequest,
    AnomalyReportResponse,
    AnomalyReportRow,
    AnomalyReportSection,
    AnomalyScopeInfluence,
    ReportScope,
)


def _user_facing_text(text: str) -> str:
    """Replace governed implementation labels in report narrative fields."""
    replacements = (
        ("ACTUAL_NO_BUDGET", "actual costs were posted without a corresponding budget"),
        ("BUDGET_NO_ACTUAL", "a budget was recorded without corresponding actual costs"),
        ("UNASSIGNED_MATERIAL", "unassigned material"),
        ("MAPPING_ISSUE", "mapping issue"),
        ("INCORRECT_LOCAL_COST", "incorrect local cost"),
        ("INCORRECT_MARKUP", "incorrect markup"),
        ("ONE_SIDED_POSTING", "one-sided posting"),
        ("PRICE_COST_REVIEW", "price and cost review"),
        ("PRICE_COST", "price and cost"),
        ("VOLUME_DRIVEN", "volume-driven"),
        ("MOSTLY_VOLUME", "mostly volume-driven"),
        ("PURE_VOLUME", "fully volume-driven"),
        ("PRICE_DRIVEN", "price-driven"),
        ("DATA_QUALITY", "data quality"),
        ("FX_TOPSIDE", "FX or topside adjustment"),
        ("MATERIALITY", "materiality"),
        ("VOLUME", "volume"),
    )
    for technical_label, user_facing_label in replacements:
        text = text.replace(f"`{technical_label}`", user_facing_label)
        text = text.replace(technical_label, user_facing_label)
    return text


# Every value of COS_ANOMALY_REPORT_OUTCOME_SNAPSHOT.report_section needs a distinct title:
# a collision makes two sections indistinguishable and collides their row keys downstream.
_SECTION_TITLES: dict[str, str] = {
    "PRICE_OR_OTHER": "Price-or-other",
    "VOLUME_DRIVEN": "Volume-driven",
    "IMMATERIAL_NOISE": "Below materiality threshold",
}

_SECTION_ORDER = tuple(_SECTION_TITLES)


def _section_title(section: str) -> str:
    return _SECTION_TITLES.get(section, section.replace("_", " ").capitalize())


class PublishedReportSnapshotReader:
    """Map a published anomaly-report snapshot from a supplied Snowflake connection."""

    def _get_report(
        self,
        request: AnomalyReportRequest,
        connection_parameters: dict[str, Any],
    ) -> AnomalyReportResponse:
        if request.basis == "PTD":
            return AnomalyReportResponse(
                outcome="not_supported",
                period=request.period,
                basis=request.basis,
                scope=request.scope,
                source_mode="live",
                message=(
                    "PTD anomaly reporting is not available yet. The current anomaly "
                    "outcome model classifies YTD variance only."
                ),
            )

        connection = self._connection_factory(**connection_parameters)
        try:
            with connection.cursor() as cursor:
                published_run = self._published_run(cursor, request)
                if published_run is None:
                    return self._not_available(request)
                refresh_run_id, last_updated_at = published_run
                materialization_query_id, materialization_query_sql = (
                    self._materialization_query_metadata(cursor, refresh_run_id)
                )

                resolved_scope = self._resolve_scope(cursor, refresh_run_id, request.scope)
                if resolved_scope is None:
                    return self._not_available(request)

                kpis = self._read_kpis(cursor, refresh_run_id, resolved_scope)
                summary = self._read_briefing(cursor, refresh_run_id, resolved_scope)
                influences = self._read_influences(
                    cursor,
                    refresh_run_id,
                    resolved_scope,
                    kpis.anomaly_count,
                )
                drivers = self._read_drivers(cursor, refresh_run_id, resolved_scope)
                sections = self._read_sections(cursor, refresh_run_id, resolved_scope, drivers)
            return AnomalyReportResponse(
                outcome="ready",
                period=request.period,
                basis=request.basis,
                scope=resolved_scope,
                source_mode="live",
                refresh_run_id=refresh_run_id,
                last_updated_at=last_updated_at,
                materialization_query_id=materialization_query_id,
                materialization_query_sql=materialization_query_sql,
                summary=_user_facing_text(summary or self._fallback_summary(request, kpis)),
                kpis=kpis,
                influences=influences,
                sections=sections,
            )
        except Exception as error:
            raise RuntimeError("Published anomaly report query failed.") from error
        finally:
            connection.close()

    @staticmethod
    def _published_run(cursor: Any, request: AnomalyReportRequest) -> tuple[str, Any] | None:
        fiscal_period_code = f"P{request.period.removeprefix('AP').zfill(2)}"
        cursor.execute(
            """
                        SELECT
                            close.refresh_run_id,
                            report_run.refresh_completed_at
            FROM COS_REPORTING_CLOSE AS close
            JOIN COS_ANOMALY_REPORT_RUN AS report_run
              ON report_run.refresh_run_id = close.refresh_run_id
            WHERE close.reporting_scope = 'MAJOR70_COS'
              AND close.status = 'PUBLISHED'
              AND report_run.validation_status = 'VALIDATED'
              AND report_run.time_basis = %s
              AND report_run.period_date = (
                SELECT MAX(period_date)
                FROM DIM_PERIOD
                WHERE fiscal_period_code = %s
              )
            """,
            (request.basis, fiscal_period_code),
        )
        row = cursor.fetchone()
        return (row[0], row[1]) if row and isinstance(row[0], str) else None

    @staticmethod
    def _materialization_query_metadata(
        cursor: Any,
        refresh_run_id: str,
    ) -> tuple[str | None, str | None]:
        try:
            cursor.execute(
                """
                SELECT materialization_query_id, materialization_query_sql
                FROM COS_ANOMALY_REPORT_RUN
                WHERE refresh_run_id = %s
                """,
                (refresh_run_id,),
            )
            row = cursor.fetchone()
        except Exception:
            return None, None
        if row is None:
            return None, None
        query_id = row[0] if isinstance(row[0], str) else None
        query_sql = row[1] if isinstance(row[1], str) else None
        return query_id, query_sql

    @staticmethod
    def _resolve_scope(
        cursor: Any,
        refresh_run_id: str,
        requested_scope: ReportScope,
    ) -> ReportScope | None:
        scope_level = requested_scope.level.upper()
        if requested_scope.level == "global":
            cursor.execute(
                """
                SELECT scope_key, scope_label
                FROM COS_ANOMALY_REPORT_SUMMARY_SNAPSHOT
                WHERE refresh_run_id = %s AND scope_level = %s
                """,
                (refresh_run_id, scope_level),
            )
        else:
            cursor.execute(
                """
                SELECT scope_key, scope_label
                FROM COS_ANOMALY_REPORT_SUMMARY_SNAPSHOT
                WHERE refresh_run_id = %s
                  AND scope_level = %s
                  AND (UPPER(scope_key) = UPPER(%s) OR UPPER(scope_label) = UPPER(%s))
                """,
                (refresh_run_id, scope_level, requested_scope.value, requested_scope.value),
            )
        row = cursor.fetchone()
        if not row or not isinstance(row[0], str):
            return None
        return ReportScope(level=requested_scope.level, value=row[0])

    @staticmethod
    def _read_kpis(
        cursor: Any,
        refresh_run_id: str,
        scope: ReportScope,
    ) -> AnomalyReportKpis:
        cursor.execute(
            """
                 SELECT ticket_count, anomaly_count, immaterial_count, critical_count,
                     warning_count, watch_count, total_cos, budget_cos
            FROM COS_ANOMALY_REPORT_SUMMARY_SNAPSHOT
            WHERE refresh_run_id = %s
              AND scope_level = %s
              AND scope_key = %s
            """,
            (refresh_run_id, scope.level.upper(), scope.value or ""),
        )
        row = cursor.fetchone()
        if not row:
            raise RuntimeError("Published report summary is unavailable.")
        return AnomalyReportKpis(
            ticket_count=int(row[0]),
            anomaly_count=int(row[1]),
            immaterial_count=int(row[2]) if row[2] is not None else 0,
            critical_count=int(row[3]),
            warning_count=int(row[4]),
            watch_count=int(row[5]),
            total_cos=float(row[6]) if row[6] is not None else None,
            budget_cos=float(row[7]) if row[7] is not None else None,
        )

    @staticmethod
    def _read_briefing(
        cursor: Any,
        refresh_run_id: str,
        scope: ReportScope,
    ) -> str | None:
        cursor.execute(
            """
            SELECT briefing_text
            FROM COS_ANOMALY_REPORT_NARRATIVE
            WHERE refresh_run_id = %s
              AND scope_level = %s
              AND scope_key = %s
              AND narrative_status IN ('GENERATED', 'FALLBACK')
            """,
            (refresh_run_id, scope.level.upper(), scope.value or ""),
        )
        row = cursor.fetchone()
        return row[0] if row and isinstance(row[0], str) and row[0].strip() else None

    @staticmethod
    def _read_influences(
        cursor: Any,
        refresh_run_id: str,
        scope: ReportScope,
        parent_anomaly_count: int,
    ) -> list[AnomalyScopeInfluence]:
        if scope.level == "market":
            return []
        scope_level = scope.level.upper()
        cursor.execute(
            """
                        WITH child_scope AS (
                            SELECT DISTINCT
                                CASE
                                    WHEN (
                                        %s = 'GLOBAL' AND NULLIF(TRIM(cluster_name), '') IS NOT NULL
                                    )
                                        THEN 'CLUSTER'
                                    ELSE 'MARKET'
                                END AS child_level,
                                CASE
                                    WHEN (
                                        %s = 'GLOBAL' AND NULLIF(TRIM(cluster_name), '') IS NOT NULL
                                    )
                                        THEN cluster_name
                                    ELSE market_code
                                END AS child_key,
                                CASE
                                    WHEN (
                                        %s = 'GLOBAL' AND NULLIF(TRIM(cluster_name), '') IS NOT NULL
                                    )
                                        THEN cluster_name
                                    ELSE market_name
                                END AS child_label
                            FROM COS_ANOMALY_REPORT_OUTCOME_SNAPSHOT
                            WHERE refresh_run_id = %s
                                AND (%s = 'GLOBAL' OR cluster_name = %s)
                        )
                        SELECT
                            LOWER(child.child_level),
                            child.child_key,
                            child.child_label,
                            summary.anomaly_count,
                            summary.critical_count,
                            summary.warning_count,
                            summary.watch_count,
                            root_cause.anomaly_type,
                            COALESCE(root_cause.outcome_count, 0)
                        FROM child_scope AS child
                        JOIN COS_ANOMALY_REPORT_SUMMARY_SNAPSHOT AS summary
                            ON summary.refresh_run_id = %s
                         AND summary.scope_level = child.child_level
                         AND summary.scope_key = child.child_key
                        LEFT JOIN COS_ANOMALY_REPORT_ROOT_CAUSE_SNAPSHOT AS root_cause
                            ON root_cause.refresh_run_id = summary.refresh_run_id
                         AND root_cause.scope_level = summary.scope_level
                         AND root_cause.scope_key = summary.scope_key
                         AND root_cause.rank_within_scope = 1
                        ORDER BY summary.anomaly_count DESC, child.child_label
                        """,
            (
                scope_level,
                scope_level,
                scope_level,
                refresh_run_id,
                scope_level,
                scope.value or "",
                refresh_run_id,
            ),
        )
        denominator = max(parent_anomaly_count, 1)
        return [
            AnomalyScopeInfluence(
                level=str(level),
                key=str(key),
                label=str(label),
                anomaly_count=int(anomaly_count),
                share_of_parent=int(anomaly_count) / denominator,
                critical_count=int(critical_count),
                warning_count=int(warning_count),
                watch_count=int(watch_count),
                leading_root_cause=(_user_facing_text(str(root_cause)) if root_cause else None),
                leading_root_cause_count=int(root_cause_count),
            )
            for (
                level,
                key,
                label,
                anomaly_count,
                critical_count,
                warning_count,
                watch_count,
                root_cause,
                root_cause_count,
            ) in cursor.fetchall()
        ]

    @staticmethod
    def _fallback_summary(request: AnomalyReportRequest, kpis: AnomalyReportKpis) -> str:
        return (
            f"Published {request.period} {request.basis} snapshot: "
            f"{kpis.ticket_count} material tickets across {kpis.anomaly_count} "
            "governed outcomes."
        )

    @staticmethod
    def _read_sections(
        cursor: Any,
        refresh_run_id: str,
        scope: ReportScope,
        drivers_by_anomaly: dict[str, list[AnomalyReportDriver]],
    ) -> list[AnomalyReportSection]:
        scope_filter, scope_value = {
            "global": ("", None),
            "cluster": ("AND cluster_name = %s", scope.value),
            "market": ("AND market_code = %s", scope.value),
        }[scope.level]
        cursor.execute(
            f"""
            SELECT
                            anomaly_id,
              report_section,
                            severity,
                            account_code,
                            account_name,
                            anomaly_rule,
              cluster_name,
              market_name,
              mpg_code,
              material_key,
              material_name,
              gm_actual,
              gm_variance,
              gm_budget,
              cost_delta,
              unassigned_variance,
              impact_ytd,
              projected_full_year_impact,
              projection_method,
              anomaly_type,
              evidence_text,
              call_to_action,
              comment_text,
              source_view
            FROM COS_ANOMALY_REPORT_OUTCOME_SNAPSHOT
            WHERE refresh_run_id = %s
              {scope_filter}
            ORDER BY
              report_section,
              CASE severity WHEN 'CRITICAL' THEN 1 WHEN 'WARNING' THEN 2 ELSE 3 END,
              variance_abs DESC NULLS LAST,
              anomaly_id
            """,
            (refresh_run_id,) if scope_value is None else (refresh_run_id, scope_value),
        )
        rows_by_section: dict[str, list[AnomalyReportRow]] = {}
        for row in cursor.fetchall():
            (
                anomaly_id,
                section,
                severity,
                account_code,
                account_name,
                anomaly_rule,
                cluster,
                market,
                mpg,
                material_code,
                material_name,
                actual,
                variance,
                budget,
                cost_delta,
                unassigned_variance,
                impact_ytd,
                projected_full_year_impact,
                projection_method,
                root_cause,
                evidence,
                action,
                comments,
                source_view,
            ) = row
            rows_by_section.setdefault(str(section), []).append(
                AnomalyReportRow(
                    severity=str(severity) if severity else None,
                    account_code=str(account_code),
                    account_name=str(account_name),
                    cluster=str(cluster or ""),
                    market=str(market or ""),
                    mpg=str(mpg) if mpg is not None else None,
                    material_code=(str(material_code) if material_code is not None else None),
                    material_name=(str(material_name) if material_name is not None else None),
                    drivers=drivers_by_anomaly.get(str(anomaly_id), []),
                    actual=float(actual) if actual is not None else None,
                    variance_vs_budget=float(variance) if variance is not None else None,
                    budget=float(budget) if budget is not None else None,
                    cost_delta=float(cost_delta) if cost_delta is not None else None,
                    unassigned_variance=(
                        float(unassigned_variance) if unassigned_variance is not None else None
                    ),
                    impact_ytd=float(impact_ytd) if impact_ytd is not None else None,
                    projected_full_year_impact=(
                        float(projected_full_year_impact)
                        if projected_full_year_impact is not None
                        else None
                    ),
                    projection_method=(str(projection_method) if projection_method else None),
                    anomaly_rule=str(anomaly_rule) if anomaly_rule else None,
                    source_view=str(source_view) if source_view else None,
                    root_cause=str(root_cause),
                    evidence=_user_facing_text(str(evidence)) if evidence else None,
                    action_suggested=_user_facing_text(str(action or "")),
                    comments=_user_facing_text(str(comments or "")),
                )
            )
        return [
            AnomalyReportSection(
                title=_section_title(section),
                kind=section,
                rows=rows_by_section[section],
            )
            for section in sorted(
                rows_by_section,
                key=lambda section: (
                    _SECTION_ORDER.index(section)
                    if section in _SECTION_ORDER
                    else len(_SECTION_ORDER)
                ),
            )
        ]

    @staticmethod
    def _read_drivers(
        cursor: Any,
        refresh_run_id: str,
        scope: ReportScope,
    ) -> dict[str, list[AnomalyReportDriver]]:
        scope_filter, scope_value = {
            "global": ("", None),
            "cluster": ("AND outcome.cluster_name = %s", scope.value),
            "market": ("AND outcome.market_code = %s", scope.value),
        }[scope.level]
        try:
            cursor.execute(
                f"""
            SELECT
              driver.anomaly_id,
              driver.driver_level,
              driver.driver_code,
              driver.driver_name,
              driver.driver_rank,
              driver.impact_amount,
              driver.actual_amount,
              driver.budget_amount,
              driver.variance_amount
            FROM COS_ANOMALY_REPORT_DRIVER_SNAPSHOT AS driver
            JOIN COS_ANOMALY_REPORT_OUTCOME_SNAPSHOT AS outcome
              ON outcome.refresh_run_id = driver.refresh_run_id
             AND outcome.anomaly_id = driver.anomaly_id
            WHERE driver.refresh_run_id = %s
              {scope_filter}
            ORDER BY driver.anomaly_id, driver.driver_rank
            """,
                (refresh_run_id,) if scope_value is None else (refresh_run_id, scope_value),
            )
        except ProgrammingError as error:
            if error.errno == 2003:
                return {}
            if error.errno != 904:
                raise
            cursor.execute(
                f"""
            SELECT
              driver.anomaly_id,
              driver.driver_level,
              driver.driver_code,
              driver.driver_name,
              driver.driver_rank,
              driver.impact_amount
            FROM COS_ANOMALY_REPORT_DRIVER_SNAPSHOT AS driver
            JOIN COS_ANOMALY_REPORT_OUTCOME_SNAPSHOT AS outcome
              ON outcome.refresh_run_id = driver.refresh_run_id
             AND outcome.anomaly_id = driver.anomaly_id
            WHERE driver.refresh_run_id = %s
              {scope_filter}
            ORDER BY driver.anomaly_id, driver.driver_rank
            """,
                (refresh_run_id,) if scope_value is None else (refresh_run_id, scope_value),
            )
            driver_rows = [(*row, None, None, None) for row in cursor.fetchall()]
        else:
            driver_rows = cursor.fetchall()
        drivers_by_anomaly: dict[str, list[AnomalyReportDriver]] = {}
        for (
            anomaly_id,
            level,
            code,
            name,
            rank,
            impact_amount,
            actual_amount,
            budget_amount,
            variance_amount,
        ) in driver_rows:
            drivers_by_anomaly.setdefault(str(anomaly_id), []).append(
                AnomalyReportDriver(
                    level=str(level),
                    code=str(code),
                    name=str(name) if name else None,
                    rank=int(rank),
                    impact_amount=float(impact_amount) if impact_amount is not None else None,
                    actual_amount=float(actual_amount) if actual_amount is not None else None,
                    budget_amount=float(budget_amount) if budget_amount is not None else None,
                    variance_amount=(
                        float(variance_amount) if variance_amount is not None else None
                    ),
                )
            )
        return drivers_by_anomaly

    @staticmethod
    def _not_available(request: AnomalyReportRequest) -> AnomalyReportResponse:
        return AnomalyReportResponse(
            outcome="not_supported",
            period=request.period,
            basis=request.basis,
            scope=request.scope,
            source_mode="live",
            message="No published anomaly report is available for this period and scope.",
        )
