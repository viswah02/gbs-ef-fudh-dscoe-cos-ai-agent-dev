import { afterEach, describe, expect, it, vi } from 'vitest';

import { getAnomalyReport } from './anomalyReport';

describe('getAnomalyReport', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('uses the authenticated report endpoint', async () => {
    vi.stubEnv('VITE_DEVELOPER_LIVE_REPORT', 'false');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      outcome: 'ready',
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
      source_mode: 'live',
      influences: [],
      sections: [],
    })));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getAnomalyReport({
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
    }, 'entra-api-token')).resolves.toMatchObject({ sourceMode: 'live' });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/anomalies\/report$/),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer entra-api-token' },
        credentials: 'include',
        body: JSON.stringify({
          period: 'AP6',
          basis: 'YTD',
          scope: { level: 'global' },
        }),
      },
    );
  });

  it('uses the loopback development report endpoint only when explicitly enabled', async () => {
    vi.stubEnv('VITE_DEVELOPER_LIVE_REPORT', 'true');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      outcome: 'ready',
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
      source_mode: 'live',
      influences: [],
      sections: [],
    })));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getAnomalyReport({
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
    })).resolves.toMatchObject({ sourceMode: 'live' });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/development\/anomalies\/report$/),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          period: 'AP6',
          basis: 'YTD',
          scope: { level: 'global' },
        }),
      },
    );
  });

  it('parses account, ranked drivers, and governed impact projection fields', async () => {
    vi.stubEnv('VITE_DEVELOPER_LIVE_REPORT', 'true');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
        outcome: 'ready',
        period: 'AP6',
        basis: 'YTD',
        scope: { level: 'global' },
        source_mode: 'live',
        influences: [{
          level: 'cluster',
          key: 'LATAM',
          label: 'LATAM',
          anomaly_count: 60,
          share_of_parent: 0.6,
          critical_count: 20,
          warning_count: 30,
          watch_count: 10,
          leading_root_cause: 'mapping issue',
          leading_root_cause_count: 18,
        }],
        sections: [{
          title: 'Price-or-other',
          rows: [{
            severity: 'CRITICAL',
            account_code: '700',
            account_name: 'Standard Cost of Sales',
            cluster: 'Europe',
            market: 'France',
            material_code: 'SKU-1',
            material_name: 'SKU one',
            drivers: [{
              level: 'MATERIAL',
              code: 'SKU-1',
              name: 'Vyndaqel',
              rank: 1,
              impact_amount: 125000,
              actual_amount: 625000,
              budget_amount: 500000,
              variance_amount: 125000,
            }, {
              level: 'MATERIAL',
              code: 'SKU-6',
              name: 'Vyndaqel PN',
              rank: 6,
            }],
            impact_ytd: 125000,
            projected_full_year_impact: 250000,
            projection_method: 'ANNUALIZED_YTD_RUN_RATE',
            root_cause: 'INCORRECT_LOCAL_COST',
            action_suggested: 'Check SAP for incorrect local cost and highlight the affected SKU.',
            comments: 'Local cost differs from the approved submission.',
          }],
        }],
    }))));

    const report = await getAnomalyReport({
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
    });

    expect(report.sections[0]?.rows[0]).toMatchObject({
      accountCode: '700',
      accountName: 'Standard Cost of Sales',
      materialCode: 'SKU-1',
      materialName: 'SKU one',
      // Rank 1 is the leading MPG for most outcomes; ranks 2-6 are its up-to-five SKU drivers (regression for the rank<=5 -> rank<=6 cap fix).
      drivers: [{ level: 'MATERIAL', code: 'SKU-1', name: 'Vyndaqel', rank: 1, impactAmount: 125000, actualAmount: 625000, budgetAmount: 500000, varianceAmount: 125000 }, { level: 'MATERIAL', code: 'SKU-6', name: 'Vyndaqel PN', rank: 6 }],
      impactYtd: 125000,
      projectedFullYearImpact: 250000,
      projectionMethod: 'ANNUALIZED_YTD_RUN_RATE',
      rootCause: 'INCORRECT_LOCAL_COST',
    });
    expect(report.influences).toEqual([{
      level: 'cluster',
      key: 'LATAM',
      label: 'LATAM',
      anomalyCount: 60,
      shareOfParent: 0.6,
      criticalCount: 20,
      warningCount: 30,
      watchCount: 10,
      leadingRootCause: 'mapping issue',
      leadingRootCauseCount: 18,
    }]);
  });
});
