const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';

export type ReportBasis = 'YTD' | 'PTD';
export type ReportScopeLevel = 'global' | 'cluster' | 'market';

export interface AnomalyReportRequest {
  period: string;
  basis: ReportBasis;
  scope: {
    level: ReportScopeLevel;
    value?: string;
  };
}

export interface AnomalyReportDriver {
  level: 'MPG' | 'MATERIAL';
  code: string;
  name?: string;
  rank: number;
  impactAmount?: number;
  actualAmount?: number;
  budgetAmount?: number;
  varianceAmount?: number;
}

export interface AnomalyReportRow {
  severity: 'CRITICAL' | 'WARNING' | 'WATCH' | null;
  accountCode: string;
  accountName: string;
  cluster: string;
  market: string;
  mpg?: string;
  materialCode?: string;
  materialName?: string;
  drivers: AnomalyReportDriver[];
  actual?: number;
  varianceVsBudget?: number;
  budget?: number;
  costDelta?: number;
  unassignedVariance?: number;
  impactYtd?: number;
  projectedFullYearImpact?: number;
  projectionMethod?: 'ANNUALIZED_YTD_RUN_RATE';
  anomalyRule?: string;
  sourceView?: string;
  rootCause: string;
  actionSuggested: string;
  evidence?: string;
  comments: string;
}

export interface AnomalyScopeInfluence {
  level: 'cluster' | 'market';
  key: string;
  label: string;
  anomalyCount: number;
  shareOfParent: number;
  criticalCount: number;
  warningCount: number;
  watchCount: number;
  leadingRootCause?: string;
  leadingRootCauseCount: number;
}

export interface AnomalyReportResponse {
  outcome: 'ready' | 'not_supported';
  period: string;
  basis: ReportBasis;
  scope: AnomalyReportRequest['scope'];
  sourceMode: 'live';
  refreshRunId?: string;
  lastUpdatedAt?: string;
  materializationQueryId?: string;
  materializationQuerySql?: string;
  message?: string;
  summary?: string;
  kpis?: {
    ticketCount: number;
    anomalyCount: number;
    // Below-threshold A01 rows; absent on snapshots taken before this column existed.
    immaterialCount?: number;
    criticalCount: number;
    warningCount: number;
    watchCount: number;
    totalCos?: number;
    budgetCos?: number;
  };
  influences: AnomalyScopeInfluence[];
  sections: Array<{
    title: string;
    kind: string;
    rows: AnomalyReportRow[];
  }>;
}

export class AnomalyReportRequestError extends Error {
  constructor() {
    super('Anomaly report is unavailable.');
  }
}

export function isDeveloperLiveReportEnabled(): boolean {
  return import.meta.env.DEV && import.meta.env.VITE_DEVELOPER_LIVE_REPORT === 'true';
}

export async function getAnomalyReport(
  request: AnomalyReportRequest,
  accessToken?: string,
): Promise<AnomalyReportResponse> {
  const developerLiveReportEnabled = isDeveloperLiveReportEnabled();
  if (!accessToken && !developerLiveReportEnabled) {
    throw new AnomalyReportRequestError();
  }

  let response: Response;
  try {
    response = await fetch(
      `${API_BASE_URL}${developerLiveReportEnabled
        ? '/api/development/anomalies/report'
        : '/api/anomalies/report'}`,
      {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({
          period: request.period,
          basis: request.basis,
          scope: {
            level: request.scope.level,
            ...(request.scope.value ? { value: request.scope.value } : {}),
          },
        }),
      },
    );
  } catch {
    throw new AnomalyReportRequestError();
  }
  if (!response.ok) {
    throw new AnomalyReportRequestError();
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AnomalyReportRequestError();
  }
  return parseAnomalyReportResponse(payload);
}

function parseAnomalyReportResponse(payload: unknown): AnomalyReportResponse {
  if (
    !isRecord(payload) ||
    !isReportOutcome(payload.outcome) ||
    typeof payload.period !== 'string' ||
    !isReportBasis(payload.basis) ||
    !isScope(payload.scope) ||
    !isSourceMode(payload.source_mode) ||
    !isOptionalString(payload.refresh_run_id) ||
    !isOptionalString(payload.last_updated_at) ||
    !isOptionalString(payload.materialization_query_id) ||
    !isOptionalString(payload.materialization_query_sql) ||
    !isOptionalString(payload.message) ||
    !isOptionalString(payload.summary) ||
    !Array.isArray(payload.influences) ||
    !payload.influences.every(isInfluence) ||
    !Array.isArray(payload.sections) ||
    !payload.sections.every(isSection)
  ) {
    throw new AnomalyReportRequestError();
  }

  const kpis = parseKpis(payload.kpis);
  if (payload.kpis !== null && payload.kpis !== undefined && !kpis) {
    throw new AnomalyReportRequestError();
  }

  return {
    outcome: payload.outcome,
    period: payload.period,
    basis: payload.basis,
    scope: payload.scope,
    sourceMode: payload.source_mode,
    ...(typeof payload.refresh_run_id === 'string' && payload.refresh_run_id ? { refreshRunId: payload.refresh_run_id } : {}),
    ...(typeof payload.last_updated_at === 'string' && payload.last_updated_at ? { lastUpdatedAt: payload.last_updated_at } : {}),
    ...(typeof payload.materialization_query_id === 'string' && payload.materialization_query_id ? { materializationQueryId: payload.materialization_query_id } : {}),
    ...(typeof payload.materialization_query_sql === 'string' && payload.materialization_query_sql ? { materializationQuerySql: payload.materialization_query_sql } : {}),
    ...(typeof payload.message === 'string' && payload.message ? { message: payload.message } : {}),
    ...(typeof payload.summary === 'string' && payload.summary ? { summary: payload.summary } : {}),
    ...(kpis ? { kpis } : {}),
    influences: payload.influences.map((influence) => ({
      level: influence.level,
      key: influence.key,
      label: influence.label,
      anomalyCount: influence.anomaly_count,
      shareOfParent: influence.share_of_parent,
      criticalCount: influence.critical_count,
      warningCount: influence.warning_count,
      watchCount: influence.watch_count,
      ...(typeof influence.leading_root_cause === 'string' && influence.leading_root_cause ? { leadingRootCause: influence.leading_root_cause } : {}),
      leadingRootCauseCount: influence.leading_root_cause_count,
    })),
    sections: payload.sections.map((section) => ({
      title: section.title,
      kind: typeof section.kind === 'string' ? section.kind : 'PRICE_OR_OTHER',
      rows: section.rows.map((row) => ({
        severity: row.severity ?? null,
        accountCode: row.account_code,
        accountName: row.account_name,
        cluster: row.cluster,
        market: row.market,
        ...(typeof row.mpg === 'string' && row.mpg ? { mpg: row.mpg } : {}),
        ...(typeof row.material_code === 'string' && row.material_code ? { materialCode: row.material_code } : {}),
        ...(typeof row.material_name === 'string' && row.material_name ? { materialName: row.material_name } : {}),
        drivers: row.drivers.map((driver) => ({
          level: driver.level,
          code: driver.code,
          ...(typeof driver.name === 'string' && driver.name ? { name: driver.name } : {}),
          rank: driver.rank,
          ...(typeof driver.impact_amount === 'number' ? { impactAmount: driver.impact_amount } : {}),
          ...(typeof driver.actual_amount === 'number' ? { actualAmount: driver.actual_amount } : {}),
          ...(typeof driver.budget_amount === 'number' ? { budgetAmount: driver.budget_amount } : {}),
          ...(typeof driver.variance_amount === 'number' ? { varianceAmount: driver.variance_amount } : {}),
        })),
        ...(typeof row.actual === 'number' ? { actual: row.actual } : {}),
        ...(typeof row.variance_vs_budget === 'number' ? { varianceVsBudget: row.variance_vs_budget } : {}),
        ...(typeof row.budget === 'number' ? { budget: row.budget } : {}),
        ...(typeof row.cost_delta === 'number' ? { costDelta: row.cost_delta } : {}),
        ...(typeof row.unassigned_variance === 'number' ? { unassignedVariance: row.unassigned_variance } : {}),
        ...(typeof row.impact_ytd === 'number' ? { impactYtd: row.impact_ytd } : {}),
        ...(typeof row.projected_full_year_impact === 'number' ? { projectedFullYearImpact: row.projected_full_year_impact } : {}),
        ...(row.projection_method === 'ANNUALIZED_YTD_RUN_RATE' ? { projectionMethod: row.projection_method } : {}),
        ...(typeof row.anomaly_rule === 'string' && row.anomaly_rule ? { anomalyRule: row.anomaly_rule } : {}),
        ...(typeof row.source_view === 'string' && row.source_view ? { sourceView: row.source_view } : {}),
        rootCause: row.root_cause,
        ...(typeof row.evidence === 'string' && row.evidence ? { evidence: row.evidence } : {}),
        actionSuggested: row.action_suggested,
        comments: row.comments,
      })),
    })),
  };
}

function parseKpis(value: unknown): AnomalyReportResponse['kpis'] | undefined {
  if (!isRecord(value) || !isFiniteNumber(value.ticket_count) || !isFiniteNumber(value.anomaly_count) || !isFiniteNumber(value.critical_count) || !isFiniteNumber(value.warning_count) || !isFiniteNumber(value.watch_count)) {
    return undefined;
  }
  return {
    ticketCount: value.ticket_count,
    anomalyCount: value.anomaly_count,
    // Older snapshots predate this column; treat a missing value as zero immaterial rows.
    ...(isFiniteNumber(value.immaterial_count) ? { immaterialCount: value.immaterial_count } : {}),
    criticalCount: value.critical_count,
    warningCount: value.warning_count,
    watchCount: value.watch_count,
    ...(isFiniteNumber(value.total_cos) ? { totalCos: value.total_cos } : {}),
    ...(isFiniteNumber(value.budget_cos) ? { budgetCos: value.budget_cos } : {}),
  };
}

type ParsedRow = {
  severity: AnomalyReportRow['severity'];
  account_code: string;
  account_name: string;
  cluster: string;
  market: string;
  mpg?: string | null;
  material_code?: string | null;
  material_name?: string | null;
  drivers: ParsedDriver[];
  actual?: number | null;
  variance_vs_budget?: number | null;
  budget?: number | null;
  cost_delta?: number | null;
  unassigned_variance?: number | null;
  impact_ytd?: number | null;
  projected_full_year_impact?: number | null;
  projection_method?: 'ANNUALIZED_YTD_RUN_RATE' | null;
  anomaly_rule?: string | null;
  source_view?: string | null;
  root_cause: string;
  evidence?: string | null;
  action_suggested: string;
  comments: string;
};

type ParsedDriver = {
  level: AnomalyReportDriver['level'];
  code: string;
  name?: string | null;
  rank: number;
  impact_amount?: number | null;
  actual_amount?: number | null;
  budget_amount?: number | null;
  variance_amount?: number | null;
};

type ParsedInfluence = {
  level: AnomalyScopeInfluence['level'];
  key: string;
  label: string;
  anomaly_count: number;
  share_of_parent: number;
  critical_count: number;
  warning_count: number;
  watch_count: number;
  leading_root_cause?: string | null;
  leading_root_cause_count: number;
};

function isInfluence(value: unknown): value is ParsedInfluence {
  return isRecord(value) &&
    (value.level === 'cluster' || value.level === 'market') &&
    typeof value.key === 'string' &&
    typeof value.label === 'string' &&
    isFiniteNumber(value.anomaly_count) &&
    isFiniteNumber(value.share_of_parent) &&
    value.share_of_parent >= 0 &&
    value.share_of_parent <= 1 &&
    isFiniteNumber(value.critical_count) &&
    isFiniteNumber(value.warning_count) &&
    isFiniteNumber(value.watch_count) &&
    isOptionalString(value.leading_root_cause) &&
    isFiniteNumber(value.leading_root_cause_count);
}

function isSection(value: unknown): value is { title: string; kind?: string; rows: ParsedRow[] } {
  return isRecord(value) && typeof value.title === 'string' && Array.isArray(value.rows) && value.rows.every(isRow);
}

function isRow(value: unknown): value is ParsedRow {
  return isRecord(value) && isSeverity(value.severity) && typeof value.account_code === 'string' && typeof value.account_name === 'string' && typeof value.cluster === 'string' && typeof value.market === 'string' && isOptionalString(value.mpg) && isOptionalString(value.material_code) && isOptionalString(value.material_name) && Array.isArray(value.drivers) && value.drivers.every(isDriver) && isOptionalFiniteNumber(value.actual) && isOptionalFiniteNumber(value.variance_vs_budget) && isOptionalFiniteNumber(value.budget) && isOptionalFiniteNumber(value.cost_delta) && isOptionalFiniteNumber(value.unassigned_variance) && isOptionalFiniteNumber(value.impact_ytd) && isOptionalFiniteNumber(value.projected_full_year_impact) && isOptionalProjectionMethod(value.projection_method) && isOptionalString(value.anomaly_rule) && isOptionalString(value.source_view) && typeof value.root_cause === 'string' && isOptionalString(value.evidence) && typeof value.action_suggested === 'string' && typeof value.comments === 'string';
}

function isDriver(value: unknown): value is ParsedDriver {
  // Rank 1 is the leading MPG for every outcome except mapping issue; ranks 2-6 are its up-to-five SKU drivers.
  return isRecord(value) && (value.level === 'MPG' || value.level === 'MATERIAL') && typeof value.code === 'string' && isOptionalString(value.name) && Number.isInteger(value.rank) && (value.rank as number) >= 1 && (value.rank as number) <= 6 && isOptionalFiniteNumber(value.impact_amount) && isOptionalFiniteNumber(value.actual_amount) && isOptionalFiniteNumber(value.budget_amount) && isOptionalFiniteNumber(value.variance_amount);
}

function isOptionalProjectionMethod(value: unknown): value is ParsedRow['projection_method'] | undefined {
  return value === null || value === undefined || value === 'ANNUALIZED_YTD_RUN_RATE';
}

function isScope(value: unknown): value is AnomalyReportRequest['scope'] {
  return isRecord(value) && isScopeLevel(value.level) && isOptionalString(value.value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isReportOutcome(value: unknown): value is AnomalyReportResponse['outcome'] {
  return value === 'ready' || value === 'not_supported';
}

function isReportBasis(value: unknown): value is ReportBasis {
  return value === 'YTD' || value === 'PTD';
}

function isScopeLevel(value: unknown): value is ReportScopeLevel {
  return value === 'global' || value === 'cluster' || value === 'market';
}

function isSeverity(value: unknown): value is AnomalyReportRow['severity'] {
  return value === 'CRITICAL' || value === 'WARNING' || value === 'WATCH' || value === null || value === undefined;
}

function isSourceMode(value: unknown): value is AnomalyReportResponse['sourceMode'] {
  return value === 'live';
}

function isOptionalString(value: unknown): value is string | null | undefined {
  return value === null || value === undefined || typeof value === 'string';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isOptionalFiniteNumber(value: unknown): value is number | null | undefined {
  return value === null || value === undefined || isFiniteNumber(value);
}
