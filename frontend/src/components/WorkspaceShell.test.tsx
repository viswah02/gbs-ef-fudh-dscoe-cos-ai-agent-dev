import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WorkspaceShell, toPlainConversationText } from './WorkspaceShell';
import * as agentPreview from '../services/agentPreview';
import { getAnomalyReport } from '../services/anomalyReport';

vi.mock('../services/anomalyReport', () => ({
  getAnomalyReport: vi.fn(),
  isDeveloperLiveReportEnabled: vi.fn(() => false),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('WorkspaceShell', () => {
  it('renders the signed-in identity, initials, and market scope in the account menu', async () => {
    render(<WorkspaceShell onSignOut={vi.fn()} identity={{ name: 'Alex Morgan', profileCode: 'DSCOE', scopeLabel: 'Global · all markets', allowedMarkets: ['Argentina', 'Uruguay', 'Paraguay', 'France'] }} />);

    expect(screen.getByText('Alex Morgan')).toBeInTheDocument();
    expect(screen.getByText('Global · all markets')).toBeInTheDocument();
    expect(screen.getByText('AM')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Account menu for Alex Morgan' }));

    expect(await screen.findByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.getByText('DSCOE · Global · all markets')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Authorized markets')).getByText('France')).toBeInTheDocument();
  });

  it('normalizes rendered Markdown before using an answer as conversation context', () => {
    expect(toPlainConversationText('**France** is *favorable*.\n\n| Metric | Value |\n| --- | --- |\n| Variance | -100 |')).toBe(
      'France is favorable. Metric Value --- --- Variance -100',
    );
  });

  it('shows KPI skeletons until the published report resolves', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    let resolveReport: (report: Awaited<ReturnType<typeof getAnomalyReport>>) => void;
    getReport.mockReturnValue(new Promise((resolve) => {
      resolveReport = resolve;
    }));

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={vi.fn().mockResolvedValue('entra-api-token')} />);

    expect(screen.getByText('Loading published report')).toBeInTheDocument();
    expect(screen.getByLabelText('Anomaly scan status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByLabelText('Close pulse')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getAllByTestId('close-pulse-skeleton')).toHaveLength(4);
    expect(screen.getByTestId('anomaly-briefing-skeleton')).toBeInTheDocument();
    expect(screen.getAllByTestId('anomaly-table-skeleton')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Data pending/i })).not.toBeInTheDocument();
    expect(screen.queryByText('--')).not.toBeInTheDocument();

    resolveReport!({
      outcome: 'ready',
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
      sourceMode: 'live',
      lastUpdatedAt: '2026-03-20T08:14:00Z',
      summary: '**Overview:** AP6 YTD snapshot identifies **27 material tickets**.\n\n**Severity:** **104 critical** outcomes.\n\n**Leading root causes:** Freight cost increase (`PRICE_COST`).',
      kpis: { ticketCount: 27, anomalyCount: 340, criticalCount: 104, warningCount: 221, watchCount: 15, totalCos: 111949478, budgetCos: 120563983 },
      influences: [],
      sections: [],
    });

    await waitFor(() => expect(screen.getByText('104')).toBeInTheDocument());
    expect(screen.getByLabelText('Close pulse')).toHaveAttribute('aria-busy', 'false');
    expect(screen.getByText('Total Cost of Sales')).toBeInTheDocument();
    expect(screen.getByText('$111.9M')).toBeInTheDocument();
    expect(screen.getByText('340')).toBeInTheDocument();
    expect(screen.getByText('-7.1%')).toBeInTheDocument();
    expect(screen.getByText('Below budget by $8.6M')).toBeInTheDocument();
    expect(screen.getByText('Standard CoS')).toBeInTheDocument();
    expect(screen.getByText(/Last update: 20 Mar 2026/)).toBeInTheDocument();
    expect(screen.getByText('Overview:', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText('27 material tickets', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText('104 critical', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText(/price and cost/)).toBeInTheDocument();
    expect(screen.queryByText('PRICE_COST')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Anomaly scan status')).toHaveAttribute('aria-busy', 'false');
    expect(screen.queryByTestId('anomaly-briefing-skeleton')).not.toBeInTheDocument();
    expect(screen.queryByTestId('anomaly-table-skeleton')).not.toBeInTheDocument();
  });

  it('loads the live report and refreshes it for the selected geography', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    getReport.mockResolvedValue({
      outcome: 'ready',
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'market', value: 'France' },
      sourceMode: 'live',
      lastUpdatedAt: '2026-03-20T08:14:00Z',
      materializationQueryId: 'query-1',
      materializationQuerySql: 'INSERT INTO COS_ANOMALY_REPORT_OUTCOME_SNAPSHOT ...',
      summary: 'Global AP6 YTD report is ready.',
      kpis: { ticketCount: 27, anomalyCount: 340, criticalCount: 104, warningCount: 221, watchCount: 15 },
      influences: [],
      sections: [{
        title: 'Critical outcomes',
        kind: 'PRICE_OR_OTHER',
        rows: [{
          severity: 'CRITICAL',
          accountCode: '700',
          accountName: 'Standard Cost of Sales',
          cluster: 'Global',
          market: 'France',
          mpg: 'M700',
          drivers: [
            { level: 'MPG', code: 'M700', name: 'Vyndaqel', rank: 1, impactAmount: 125000 },
          ],
          actual: 625000,
          varianceVsBudget: 125000,
          budget: 500000,
          impactYtd: 125000,
          projectedFullYearImpact: 250000,
          projectionMethod: 'ANNUALIZED_YTD_RUN_RATE',
          anomalyRule: 'A09',
          sourceView: 'VW_COS_PRICE_COST_CHECK',
          rootCause: 'Freight cost increase',
          evidence: 'Unit freight rates are above the approved plan.',
          actionSuggested: 'Review freight accruals.',
          comments: 'The outcome is material.',
        }, {
          severity: 'WARNING',
          accountCode: '700',
          accountName: 'Standard Cost of Sales',
          cluster: 'Global',
          market: 'France',
          drivers: [],
          actual: 300000,
          varianceVsBudget: 300000,
          budget: 0,
          anomalyRule: 'A15',
          rootCause: 'One-sided posting',
          actionSuggested: 'Highlight the MPG drivers and auto-close the analytical outcome.',
          comments: 'One-sided volume posting: ACTUAL_NO_BUDGET.',
        }, {
          severity: 'WATCH',
          accountCode: '700',
          accountName: 'Standard Cost of Sales',
          cluster: 'Global',
          market: 'France',
          mpg: 'M701',
          drivers: [
            { level: 'MATERIAL', code: 'F000000001', name: 'Volume SKU', rank: 1, impactAmount: 90000 },
          ],
          actual: 590000,
          varianceVsBudget: 90000,
          budget: 500000,
          anomalyRule: 'A03',
          rootCause: 'Mostly volume',
          actionSuggested: 'Highlight the top five SKU drivers, note the price offset, and auto-close.',
          comments: 'Volume explains the MPG variance.',
        }],
      }],
    });

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={vi.fn().mockResolvedValue('entra-api-token')} />);

    expect(await screen.findByText('Global AP6 YTD report is ready.')).toBeInTheDocument();
    expect(screen.getAllByText('Account · more coming soon').length).toBeGreaterThan(0);
    expect(screen.getByText('Product / driver')).toBeInTheDocument();
    expect(screen.getByLabelText('Driver chip legend')).toHaveTextContent('SKUMPG');
    expect(screen.getByText('Root cause')).toBeInTheDocument();
    expect(screen.getAllByText('Standard Cost of Sales')).toHaveLength(3);
    expect(screen.getByLabelText('Vyndaqel; MPG code M700')).toHaveTextContent('Vyndaqel');
    expect(screen.getByLabelText('Vyndaqel; MPG code M700')).toHaveTextContent('M700');
    expect(screen.getAllByText('Freight cost increase')).toHaveLength(1);
    expect(within(screen.getByRole('button', { name: /Freight cost increase/i })).getByText('Priority')).toBeInTheDocument();
    expect(screen.getByText('+25.0%')).toBeInTheDocument();
    expect(screen.queryByText('vs. budget')).not.toBeInTheDocument();
    expect(screen.getByText('One-sided volume posting: actual costs were posted without a corresponding budget.')).toBeInTheDocument();
    expect(screen.queryByText(/ACTUAL_NO_BUDGET/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /One sided posting/i }));
    expect(screen.queryByText('Recommended action')).not.toBeInTheDocument();
    expect(screen.queryByText('Auto-close the analytical outcome.')).not.toBeInTheDocument();
    expect(screen.queryByText(/Highlight the MPG drivers/)).not.toBeInTheDocument();
    expect(screen.getByText('+100.0%')).toBeInTheDocument();
    const oneSidedDeviation = screen.getByLabelText('Increase +100.0%').parentElement as HTMLElement;
    expect(within(oneSidedDeviation).getByText('$300,000')).toBeInTheDocument();
    expect(within(oneSidedDeviation).queryByText('Unbudgeted')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Mostly volume/i }));
    expect(screen.queryByText('Recommended action')).not.toBeInTheDocument();
    expect(screen.queryByText(/Highlight the top five SKU drivers/)).not.toBeInTheDocument();
    expect(screen.getByText(/The remaining variance reflects a price offset/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Freight cost increase/i }));
    expect(screen.getByText('Key figures')).toBeInTheDocument();
    expect(screen.getByText('AP6 2026', { selector: 'span' })).toBeInTheDocument();
    const keyFigures = screen.getByText('Key figures').closest('div')!.nextElementSibling as HTMLElement;
    expect(within(keyFigures).getByText('$625,000')).toBeInTheDocument();
    expect(within(keyFigures).getByText('$500,000')).toBeInTheDocument();
    expect(within(keyFigures).getByText('$125,000')).toBeInTheDocument();
    expect(screen.getByText('$250,000')).toBeInTheDocument();
    expect(screen.getByText(/If unresolved, the current YTD run-rate projects a full-year impact/)).toBeInTheDocument();
    expect(screen.getByText(/This is an annualized scenario, not a forecast/)).toBeInTheDocument();
    expect(screen.getByText('Unit freight rates are above the approved plan.')).toBeInTheDocument();

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy impact assessment' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('This is an annualized scenario, not a forecast.')));

    fireEvent.click(screen.getByRole('button', { name: /Data sources & lineage/ }));
    expect(screen.getAllByText('VW_COS_PRICE_COST_CHECK').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Unit freight rates are above the approved plan.')).toHaveLength(2);
    expect(screen.queryByText(/A09 classified/)).not.toBeInTheDocument();
    expect(screen.getByText('INSERT INTO COS_ANOMALY_REPORT_OUTCOME_SNAPSHOT ...')).toBeInTheDocument();
    expect(screen.getByText('Snowflake query ID: query-1')).toBeInTheDocument();
    expect(getReport).toHaveBeenCalledWith(
      { period: 'AP6', basis: 'YTD', scope: { level: 'global' } },
      'entra-api-token',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Geography: Global' }));
    expect(screen.getByRole('navigation', { name: 'Geography hierarchy' })).toHaveTextContent('Global');
    fireEvent.click(screen.getByRole('button', { name: 'Explore Europe' }));
    expect(screen.getByRole('navigation', { name: 'Geography hierarchy' })).toHaveTextContent('GlobalEurope');
    fireEvent.click(screen.getByRole('button', { name: /^France/ }));

    await waitFor(() => expect(getReport).toHaveBeenLastCalledWith({
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'market', value: 'France' },
    }, 'entra-api-token'));

    expect(screen.queryByLabelText('Choose geography')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Geography: France' }));
    expect(screen.getByRole('navigation', { name: 'Geography hierarchy' })).toHaveTextContent('GlobalEuropeFrance');
    fireEvent.click(screen.getByRole('button', { name: 'Global' }));
    expect(screen.getByRole('button', { name: 'Explore LATAM' })).toBeInTheDocument();
  }, 15000);

  it('passes the Entra access token when loading the production report', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    getReport.mockResolvedValue({
      outcome: 'ready',
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
      sourceMode: 'live',
      influences: [],
      sections: [],
    });
    const getAccessToken = vi.fn().mockResolvedValue('entra-api-token');

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={getAccessToken} />);

    await waitFor(() => expect(getReport).toHaveBeenCalledWith(
      { period: 'AP6', basis: 'YTD', scope: { level: 'global' } },
      'entra-api-token',
    ));
  });

  it('shows the available amount below the percentage for either one-sided posting direction', async () => {
    vi.mocked(getAnomalyReport).mockResolvedValue({
      outcome: 'ready',
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
      sourceMode: 'live',
      kpis: { ticketCount: 2, anomalyCount: 2, criticalCount: 0, warningCount: 0, watchCount: 2 },
      influences: [],
      sections: [{
        title: 'Watch outcomes',
        kind: 'PRICE_OR_OTHER',
        rows: [{
          severity: 'WATCH', accountCode: '700', accountName: 'Standard Cost of Sales', cluster: 'LATAM', market: 'Uruguay', mpg: '76158', drivers: [],
          actual: 388866, budget: 0, varianceVsBudget: 388866, anomalyRule: 'A15', rootCause: 'One-sided posting', actionSuggested: '', comments: 'ACTUAL_NO_BUDGET.',
        }, {
          severity: 'WATCH', accountCode: '700', accountName: 'Standard Cost of Sales', cluster: 'LATAM', market: 'Paraguay', mpg: 'MPG-SYNTH-001', drivers: [],
          actual: 0, budget: 608562, varianceVsBudget: -608562, anomalyRule: 'A15', rootCause: 'One-sided posting', actionSuggested: '', comments: 'BUDGET_NO_ACTUAL.',
        }],
      }],
    });

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={vi.fn().mockResolvedValue('token')} />);

    expect(await screen.findByText('+100.0%')).toBeInTheDocument();
    expect(screen.getByLabelText('Increase +100.0%')).toBeInTheDocument();
    expect(screen.getByText('$388,866')).toBeInTheDocument();
    expect(screen.queryByText('Unbudgeted')).not.toBeInTheDocument();
    expect(screen.getByText('-100.0%')).toBeInTheDocument();
    expect(screen.getByLabelText('Decrease -100.0%')).toBeInTheDocument();
    expect(screen.getByText('-$608,562')).toBeInTheDocument();
    expect(screen.queryByText('No actual posted')).not.toBeInTheDocument();
  });

  it('merges multiple severities and root causes without refetching', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    getReport.mockResolvedValue({
      outcome: 'ready',
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
      sourceMode: 'live',
      kpis: { ticketCount: 3, anomalyCount: 3, criticalCount: 1, warningCount: 1, watchCount: 1 },
      influences: [],
      sections: [{
        title: 'Outcomes',
        kind: 'PRICE_OR_OTHER',
        rows: [{
          severity: 'CRITICAL', accountCode: '700', accountName: 'Critical mapping account', cluster: 'LATAM', market: 'Argentina', mpg: 'MPG-SYNTH-001', drivers: [],
          actual: 200, budget: 100, varianceVsBudget: 100, rootCause: 'MAPPING_ISSUE', actionSuggested: 'Review mapping.', comments: 'Mapping issue.',
        }, {
          severity: 'WARNING', accountCode: '700', accountName: 'Warning material account', cluster: 'LATAM', market: 'Uruguay', mpg: '70551', drivers: [],
          actual: 200, budget: 100, varianceVsBudget: 100, rootCause: 'UNASSIGNED_MATERIAL', actionSuggested: 'Review material.', comments: 'Unassigned material.',
        }, {
          severity: 'WATCH', accountCode: '700', accountName: 'Watch mapping account', cluster: 'LATAM', market: 'Paraguay', mpg: 'MPG-SYNTH-001', drivers: [],
          actual: 90, budget: 100, varianceVsBudget: -10, rootCause: 'MAPPING_ISSUE', actionSuggested: 'Review mapping.', comments: 'Mapping issue.',
        }],
      }],
    });

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={vi.fn().mockResolvedValue('token')} />);

    expect(await screen.findByText('Showing 3 of 3 outcomes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: 'Filter anomalies by severity' }));
    fireEvent.click(screen.getByRole('option', { name: 'Priority' }));
    expect(screen.getByText('Showing 1 of 3 outcomes')).toBeInTheDocument();
    expect(screen.getByText('Critical mapping account')).toBeInTheDocument();
    expect(screen.queryByText('Warning material account')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'Relevant' }));
    expect(screen.getByText('Showing 2 of 3 outcomes')).toBeInTheDocument();
    expect(screen.getByText('Critical mapping account')).toBeInTheDocument();
    expect(screen.getByText('Warning material account')).toBeInTheDocument();
    expect(screen.queryByText('Watch mapping account')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filter anomalies by severity' })).toHaveTextContent('Priority +1');
    fireEvent.click(screen.getByRole('combobox', { name: 'Filter anomalies by severity' }));

    fireEvent.click(screen.getByRole('combobox', { name: 'Filter anomalies by root cause' }));
    fireEvent.click(screen.getByRole('option', { name: 'Mapping issue' }));
    expect(screen.getByText('Showing 1 of 3 outcomes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'Unassigned material' }));
    expect(screen.getByText('Showing 2 of 3 outcomes')).toBeInTheDocument();
    expect(screen.getByText('Critical mapping account')).toBeInTheDocument();
    expect(screen.getByText('Warning material account')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filter anomalies by root cause' })).toHaveTextContent('Mapping issue +1');
    fireEvent.click(screen.getByRole('combobox', { name: 'Filter anomalies by root cause' }));

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('Showing 3 of 3 outcomes')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: 'Filter anomalies by MPG' }));
    fireEvent.click(screen.getByRole('option', { name: 'MPG MPG-SYNTH-001' }));
    expect(screen.getByText('Showing 2 of 3 outcomes')).toBeInTheDocument();
    expect(screen.getByText('Critical mapping account')).toBeInTheDocument();
    expect(screen.getByText('Watch mapping account')).toBeInTheDocument();
    expect(screen.queryByText('Warning material account')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filter anomalies by MPG' })).toHaveTextContent('MPG MPG-SYNTH-001');

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('Showing 3 of 3 outcomes')).toBeInTheDocument();
    expect(screen.getByText('Warning material account')).toBeInTheDocument();
    expect(getReport).toHaveBeenCalledTimes(1);
  });

  it('offers a search box to narrow a long MPG filter list, but not a short one like severity', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    getReport.mockResolvedValue({
      outcome: 'ready',
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
      sourceMode: 'live',
      influences: [],
      sections: [{
        title: 'Outcomes',
        kind: 'PRICE_OR_OTHER',
        rows: Array.from({ length: 9 }, (_unused, index) => ({
          severity: 'WATCH' as const,
          accountCode: '700',
          accountName: `Account ${index}`,
          cluster: 'LATAM',
          market: 'Argentina',
          mpg: `MPG${index}`,
          drivers: [],
          rootCause: 'PRICE_OR_OTHER',
          actionSuggested: '',
          comments: '',
        })),
      }],
    });

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={vi.fn().mockResolvedValue('token')} />);
    expect(await screen.findByText('Showing 9 of 9 outcomes')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: 'Filter anomalies by severity' }));
    expect(screen.queryByRole('textbox', { name: /Search filter anomalies by severity/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: 'Filter anomalies by severity' }));

    fireEvent.click(screen.getByRole('combobox', { name: 'Filter anomalies by MPG' }));
    const mpgSearch = screen.getByRole('textbox', { name: 'Search filter anomalies by mpg' });
    expect(mpgSearch).toBeInTheDocument();
    expect(screen.getAllByRole('option').length).toBeGreaterThan(8);

    fireEvent.change(mpgSearch, { target: { value: 'MPG3' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option', { name: 'MPG MPG3' })).toBeInTheDocument();

    fireEvent.change(mpgSearch, { target: { value: 'no-such-mpg' } });
    expect(screen.getByText('No matches')).toBeInTheDocument();

    fireEvent.change(mpgSearch, { target: { value: 'MPG3' } });
    fireEvent.click(screen.getByRole('option', { name: 'MPG MPG3' }));
    expect(screen.getByText('Showing 1 of 9 outcomes')).toBeInTheDocument();
  });

  it('groups SKU drivers under their MPG and only reveals them on request', async () => {
    vi.mocked(getAnomalyReport).mockResolvedValue({
      outcome: 'ready',
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
      sourceMode: 'live',
      influences: [],
      sections: [{
        title: 'Outcomes',
        kind: 'PRICE_OR_OTHER',
        rows: [{
          severity: 'CRITICAL', accountCode: '700', accountName: 'Standard Cost of Sales', cluster: 'LATAM', market: 'Argentina', mpg: 'MPG-SYNTH-001',
          drivers: [
            { level: 'MPG', code: 'MPG-SYNTH-001', name: 'Synthetic Product', rank: 1 },
            { level: 'MATERIAL', code: 'SKU-SYNTH-010', name: 'Synthetic Product 10-pack', rank: 1 },
            { level: 'MATERIAL', code: 'SKU-SYNTH-005', name: 'Synthetic Product 5-pack', rank: 2 },
          ],
          actual: 200, budget: 100, varianceVsBudget: 100, rootCause: 'Price cost check', actionSuggested: 'Review pricing.', comments: 'Price outcome.',
        }],
      }],
    });

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={vi.fn().mockResolvedValue('token')} />);

    expect(await screen.findByLabelText('Synthetic Product; MPG code MPG-SYNTH-001')).toBeInTheDocument();
    const disclosure = screen.getByRole('button', { name: 'Show 2 SKU drivers' });
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Synthetic Product 10-pack; SKU code SKU-SYNTH-010')).not.toBeInTheDocument();

    fireEvent.click(disclosure);
    expect(screen.getByRole('button', { name: 'Hide 2 SKU drivers' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Synthetic Product 10-pack; SKU code SKU-SYNTH-010')).toBeInTheDocument();
    expect(screen.getByLabelText('Synthetic Product 5-pack; SKU code SKU-SYNTH-005')).toBeInTheDocument();
    expect(screen.queryByText('Key figures')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hide 2 SKU drivers' }));
    expect(screen.queryByLabelText('Synthetic Product 10-pack; SKU code SKU-SYNTH-010')).not.toBeInTheDocument();
  });

  it('shows child-scope influence and drills from global into a cluster', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    getReport.mockResolvedValue({
      outcome: 'ready',
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
      sourceMode: 'live',
      summary: 'Global influence summary.',
      kpis: { ticketCount: 40, anomalyCount: 100, criticalCount: 30, warningCount: 50, watchCount: 20 },
      influences: [{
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
      }],
      sections: [{
        title: 'Global outcomes',
        kind: 'PRICE_OR_OTHER',
        rows: [{
          severity: 'CRITICAL', accountCode: '700', accountName: 'Global anomaly account', cluster: 'LATAM', market: 'Argentina', drivers: [],
          rootCause: 'Global single anomaly', actionSuggested: 'Review the outcome.', comments: 'Visible below contributions.',
        }],
      }],
    });

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={vi.fn().mockResolvedValue('token')} />);

    const influenceRegion = await screen.findByRole('region', { name: 'Global anomaly influence' });
    expect(influenceRegion).toHaveTextContent('LATAM');
    const anomalyRow = screen.getByRole('button', { name: /Global anomaly account/i });
    expect(influenceRegion.compareDocumentPosition(anomalyRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'LATAM contributes 60.0% of anomalies' })).toHaveAttribute('aria-valuenow', '60');
    expect(influenceRegion).toHaveTextContent('20 priority · 30 relevant · 10 tracking');
    expect(screen.getByText('Mapping issue')).toBeInTheDocument();

    const detailToggle = screen.getByRole('button', { name: 'Show LATAM anomaly details' });
    const detailPanel = document.getElementById(detailToggle.getAttribute('aria-controls') ?? '');
    expect(detailPanel).toHaveAttribute('aria-hidden', 'true');
    fireEvent.click(detailToggle);

    expect(detailPanel).toHaveAttribute('aria-hidden', 'false');
    expect(screen.getByText(/LATAM contributes 60 of 100 anomalies/)).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Priority contribution: 66.7% (20 of 30)' })).toHaveAttribute('aria-valuenow', '66.7');
    expect(screen.getByRole('progressbar', { name: 'Relevant contribution: 60.0% (30 of 50)' })).toHaveAttribute('aria-valuenow', '60');
    expect(screen.getByRole('progressbar', { name: 'Tracking contribution: 50.0% (10 of 20)' })).toHaveAttribute('aria-valuenow', '50');
    expect(getReport).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Open LATAM view' }));

    await waitFor(() => expect(getReport).toHaveBeenLastCalledWith({
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'cluster', value: 'LATAM' },
    }, 'token'));
  });

  it('explains data-quality anomalies without internal rule IDs or repeated implementation evidence', async () => {
    vi.mocked(getAnomalyReport).mockResolvedValue({
      outcome: 'ready', period: 'AP6', basis: 'YTD', scope: { level: 'market', value: 'Argentina' }, sourceMode: 'live', influences: [],
      sections: [{ title: 'Data quality', kind: 'PRICE_OR_OTHER', rows: [{
        severity: 'CRITICAL', accountCode: '700', accountName: 'Standard Cost of Sales', cluster: 'LATAM', market: 'Argentina', mpg: 'MPG-SYNTH-001', materialCode: '#',
        drivers: [{ level: 'MPG', code: 'MPG-SYNTH-001', name: 'Synthetic Product', rank: 1 }], actual: 3251094, budget: 4262634, varianceVsBudget: -1011540,
        impactYtd: -4262633.6, projectedFullYearImpact: -8525267, projectionMethod: 'ANNUALIZED_YTD_RUN_RATE', anomalyRule: 'A08', sourceView: 'VW_COS_UNASSIGNED_MATERIAL',
        rootCause: 'UNASSIGNED_MATERIAL', evidence: 'Unassigned material variance is 421.40% of the absolute GM variance.', actionSuggested: 'Check SAP and highlight the affected SKU.', comments: '',
      }, {
        severity: 'CRITICAL', accountCode: '700', accountName: 'Standard Cost of Sales', cluster: 'LATAM', market: 'Argentina', materialCode: 'SKU-SYNTH-001', materialName: 'Synthetic Product 20 Pack',
        drivers: [{ level: 'MPG', code: '70551', name: 'MPG one', rank: 1, actualAmount: 300000, budgetAmount: 200000, varianceAmount: 100000 }, { level: 'MPG', code: '7939', name: 'MPG two', rank: 2, actualAmount: 100000, budgetAmount: 250000, varianceAmount: -150000 }],
        rootCause: 'MAPPING_ISSUE', anomalyRule: 'A07', sourceView: 'VW_COS_MAPPING_ISSUES', evidence: 'Material maps to 2 MPGs.', actionSuggested: 'Report the material and confirm the mapping.', comments: '',
      }] }],
    });

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={vi.fn().mockResolvedValue('token')} />);
    expect(await screen.findByText('Major 700 postings are not assigned to a SKU.')).toBeInTheDocument();
    expect(screen.getByText('Synthetic Product')).toHaveAccessibleName('Synthetic Product; MPG code MPG-SYNTH-001');
    const skuChip = screen.getByText('Synthetic Product 20 Pack');
    expect(skuChip).toHaveAccessibleName('Synthetic Product 20 Pack; SKU code SKU-SYNTH-001');
    expect(screen.getByText('MPG one')).toHaveAccessibleName('MPG one; MPG code 70551');
    expect(screen.getByText('MPG two')).toHaveAccessibleName('MPG two; MPG code 7939');
    fireEvent.mouseOver(skuChip);
    expect(await screen.findByText('SKU code: SKU-SYNTH-001')).toBeInTheDocument();
    expect(screen.getByLabelText('MPG 70551 deviation')).toHaveTextContent('+50.0%70551');
    expect(screen.getByLabelText('MPG 7939 deviation')).toHaveTextContent('-60.0%7939');
    expect(screen.queryByText('$300,000')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Unassigned material/i }));
    expect(screen.getByText(/Impact cannot be attributed to a SKU/)).toBeInTheDocument();
    expect(screen.getByText('Check SAP for a potential reclassification of the unassigned posting.')).toBeInTheDocument();
    expect(screen.queryByText(/annualized scenario/)).not.toBeInTheDocument();
    expect(screen.queryByText(/421.40%/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Data sources & lineage/ }));
    expect(screen.getByText(/postings use the unassigned material marker instead of a SKU/)).toBeInTheDocument();
    expect(screen.queryByText(/A08 classified/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Mapping issue/i }));
    expect(screen.getByRole('region', { name: 'MPG 70551 key figures' })).toHaveTextContent('MPG oneMPG 70551$300,000Actual$200,000Budget$100,000Actual vs budget');
    expect(screen.getByRole('region', { name: 'MPG 7939 key figures' })).toHaveTextContent('MPG twoMPG 7939$100,000Actual$250,000Budget-$150,000Actual vs budget');
    expect(screen.getByText(/Impact cannot be attributed reliably while one SKU maps to multiple MPGs/)).toBeInTheDocument();
    expect(screen.getByText('Confirm the mapping with the designated data owner.')).toBeInTheDocument();
  });

  it('opens anomaly details and its lineage accordion', () => {
    render(<WorkspaceShell onSignOut={vi.fn()} />);

    const detailToggle = screen.getByRole('button', { name: /Data pending/i });
    fireEvent.click(detailToggle);

    expect(screen.getByText('Actual, budget, and variance figures will be shown here when an outcome is returned.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Data sources & lineage/ }));
    expect(screen.getByText('Server-permitted generated SQL and query references will appear here when traceability data is available.')).toBeInTheDocument();
  });

  it('keeps report requests on YTD without exposing a basis switch', () => {
    render(<WorkspaceShell onSignOut={vi.fn()} />);

    expect(screen.queryByLabelText('Reporting basis')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'PTD' })).not.toBeInTheDocument();
  });

  it('shows all accounting periods and refreshes the report when one is selected', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    getReport.mockImplementation(async (request) => ({
      outcome: 'ready',
      period: request.period,
      basis: request.basis,
      scope: request.scope,
      sourceMode: 'live',
      kpis: request.period === 'AP9'
        ? { ticketCount: 1, anomalyCount: 1, criticalCount: 0, warningCount: 1, watchCount: 0 }
        : { ticketCount: 1, anomalyCount: 1, criticalCount: 1, warningCount: 0, watchCount: 0 },
      influences: [],
      sections: [],
    }));

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={vi.fn().mockResolvedValue('token')} />);
    await waitFor(() => expect(getReport).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Reporting period: AP6 2026' }));
    expect(getReport).toHaveBeenCalledTimes(1);
    expect(screen.getByText('2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous reporting year unavailable' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next reporting year unavailable' })).toBeDisabled();
    expect(screen.getByRole('group', { name: 'Reporting periods for 2026' }).querySelectorAll('button')).toHaveLength(12);
    expect(screen.getByRole('button', { name: 'AP6, highest severity priority' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'AP9' }));

    await waitFor(() => expect(getReport).toHaveBeenLastCalledWith({
      period: 'AP9', basis: 'YTD', scope: { level: 'global' },
    }, 'token'));
    expect(screen.getByRole('heading', { name: 'Close analysis, Global · AP9 2026' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Choose reporting period')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reporting period: AP9 2026' }));
    expect(screen.getByRole('button', { name: 'AP6, highest severity priority' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'AP9, highest severity relevant' })).toBeInTheDocument();
  });

  it('keeps row expansion isolated per section and labels key figures with the selected period', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    const sectionRow = (rootCause: string, actual: number) => ({
      severity: 'WATCH' as const,
      accountCode: '700',
      accountName: 'Standard Cost of Sales',
      cluster: 'Global',
      market: 'France',
      mpg: 'M700',
      drivers: [],
      actual,
      budget: 100000,
      varianceVsBudget: actual - 100000,
      anomalyRule: 'A09',
      rootCause,
      evidence: `${rootCause} evidence.`,
      actionSuggested: 'Check SAP',
      comments: '',
    });
    getReport.mockImplementation(async (request) => ({
      outcome: 'ready',
      period: request.period,
      basis: request.basis,
      scope: request.scope,
      sourceMode: 'live',
      influences: [],
      // Two sections whose first rows previously collided on a title-derived key.
      sections: [
        { title: 'Below materiality threshold', kind: 'BELOW_THRESHOLD_DEMO', rows: [sectionRow('Immaterial noise', 210000)] },
        { title: 'Price-or-other', kind: 'PRICE_OR_OTHER', rows: [sectionRow('Incorrect local cost', 320000)] },
      ],
    }));

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={vi.fn().mockResolvedValue('token')} />);
    await waitFor(() => expect(getReport).toHaveBeenCalled());

    fireEvent.click(await screen.findByRole('button', { name: /Immaterial noise/i }));
    // The lineage toggle only renders for an expanded row, so one match means one expansion.
    expect(screen.getAllByRole('button', { name: /Data sources & lineage/ })).toHaveLength(1);
    expect(screen.getAllByText('Key figures')).toHaveLength(1);
    expect(screen.getAllByText('AP6 2026', { selector: 'span' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Reporting period: AP6 2026' }));
    fireEvent.click(screen.getByRole('button', { name: 'AP4' }));
    await waitFor(() => expect(getReport).toHaveBeenLastCalledWith({
      period: 'AP4', basis: 'YTD', scope: { level: 'global' },
    }, 'token'));

    fireEvent.click(await screen.findByRole('button', { name: /Incorrect local cost/i }));
    expect(screen.getByText('Key figures')).toBeInTheDocument();
    expect(screen.getByText('AP4 2026', { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByText('AP6 2026', { selector: 'span' })).not.toBeInTheDocument();
  });

  it('reports below-threshold noise as context instead of an anomaly row', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    getReport.mockResolvedValue({
      outcome: 'ready',
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
      sourceMode: 'live',
      kpis: { ticketCount: 1, anomalyCount: 1, criticalCount: 1, warningCount: 0, watchCount: 0 },
      influences: [],
      sections: [
        {
          title: 'Price-or-other',
          kind: 'PRICE_OR_OTHER',
          rows: [{
            severity: 'CRITICAL', accountCode: '700', accountName: 'Standard Cost of Sales',
            cluster: 'LATAM', market: 'Argentina', mpg: 'M700', drivers: [],
            actual: 620000, budget: 500000, varianceVsBudget: 120000,
            anomalyRule: 'A09', rootCause: 'Incorrect local cost',
            evidence: 'Local cost differs from the GMX standard.', actionSuggested: 'Check SAP', comments: '',
          }],
        },
        {
          title: 'Below materiality threshold',
          kind: 'IMMATERIAL_NOISE',
          rows: [{
            severity: null, accountCode: '700', accountName: 'Standard Cost of Sales',
            cluster: 'LATAM', market: 'Argentina',
            drivers: [
              { level: 'MPG', code: 'MPG10', name: 'Cardiovascular', rank: 1, varianceAmount: -240000 },
              { level: 'MPG', code: 'MPG11', name: 'Oncology', rank: 2, varianceAmount: -180000 },
              { level: 'MPG', code: 'MPG12', name: 'Vaccines', rank: 3, varianceAmount: 120000 },
              { level: 'MPG', code: 'MPG13', name: 'Anti-infectives', rank: 4, varianceAmount: -90000 },
              { level: 'MPG', code: 'MPG14', name: 'Inflammation', rank: 5, varianceAmount: 60000 },
            ],
            actual: 15453180, budget: 16924866,
            rootCause: 'Immaterial noise',
            evidence: '98 MPG variances are individually below the materiality threshold.',
            actionSuggested: '', comments: '',
          }, {
            severity: null, accountCode: '700', accountName: 'Standard Cost of Sales',
            cluster: 'EUROPE', market: 'France',
            drivers: [
              { level: 'MPG', code: 'MPG20', name: 'Rare Disease', rank: 1, varianceAmount: -230000 },
              { level: 'MPG', code: 'MPG21', name: 'Hospital', rank: 2, varianceAmount: 70000 },
            ],
            actual: 4000000, budget: 4160000,
            rootCause: 'Immaterial noise',
            evidence: '41 MPG variances are individually below the materiality threshold.',
            actionSuggested: '', comments: '',
          }],
        },
      ],
    });

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={vi.fn().mockResolvedValue('token')} />);

    expect(await screen.findByText('Showing 1 of 1 outcomes')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Immaterial noise/i })).not.toBeInTheDocument();

    const note = screen.getByRole('region', { name: 'Below materiality threshold' });
    expect(screen.getByText(/Net/)).toHaveTextContent('-$1,631,686');
    expect(screen.getByText(/Net/)).toHaveTextContent('2 markets');

    // Ranked by absolute variance across every market in scope, tagged with its cluster at global scope.
    expect(within(note).getByText('Cardiovascular')).toBeInTheDocument();
    expect(within(note).getByText('-$240,000')).toBeInTheDocument();
    expect(within(note).getByText('EUROPE')).toBeInTheDocument();
    expect(within(note).getByText('France')).toBeInTheDocument();
    expect(within(note).getByText('Rare Disease')).toBeInTheDocument();
    expect(within(note).getByText('Anti-infectives')).toBeInTheDocument();
    expect(within(note).queryByText('Inflammation')).not.toBeInTheDocument();
  });

  it('opens and closes the chat side panel', () => {
    render(<WorkspaceShell onSignOut={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open Cost of Sales chat' }));
    expect(screen.getByRole('heading', { name: 'Ask about Cost of Sales' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close Cost of Sales chat' }));
    expect(screen.queryByRole('heading', { name: 'Ask about Cost of Sales' })).not.toBeInTheDocument();
  });

  it('keeps the dashboard visible and interactive while the chat side panel is open', () => {
    render(<WorkspaceShell onSignOut={vi.fn()} />);

    const geographyButton = screen.getByRole('button', { name: 'Geography: Global' });
    fireEvent.click(screen.getByRole('button', { name: 'Open Cost of Sales chat' }));

    expect(screen.getByRole('heading', { name: 'Ask about Cost of Sales' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Close analysis/ })).toBeInTheDocument();
    expect(geographyButton).not.toHaveAttribute('aria-hidden');
    expect(geographyButton).toBeEnabled();
    fireEvent.click(geographyButton);
    expect(screen.getByRole('navigation', { name: 'Geography hierarchy' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open Cost of Sales chat' })).not.toBeInTheDocument();
  });

  it('allows resizing the chat side panel width with keyboard controls and double click', () => {
    vi.stubGlobal('innerWidth', 1400);
    render(<WorkspaceShell onSignOut={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open Cost of Sales chat' }));
    const splitter = screen.getByRole('separator', { name: 'Resize Cost of Sales chat panel' });
    expect(splitter).toHaveAttribute('aria-valuenow', '640');

    fireEvent.keyDown(splitter, { key: 'ArrowLeft' });
    expect(splitter).toHaveAttribute('aria-valuenow', '664');

    fireEvent.keyDown(splitter, { key: 'ArrowRight' });
    expect(splitter).toHaveAttribute('aria-valuenow', '640');

    fireEvent.keyDown(splitter, { key: 'Home' });
    expect(splitter).toHaveAttribute('aria-valuenow', '400');

    fireEvent.doubleClick(splitter);
    expect(Number(splitter.getAttribute('aria-valuenow'))).toBeGreaterThan(640);

    fireEvent.doubleClick(splitter);
    expect(splitter).toHaveAttribute('aria-valuenow', '640');
    vi.unstubAllGlobals();
  });

  it('toggles maximized chat overlay mode and restores docked size while preserving layout width', async () => {
    render(<WorkspaceShell onSignOut={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open Cost of Sales chat' }));
    const maximizeButton = screen.getByRole('button', { name: 'Maximize Cost of Sales chat' });
    expect(screen.getByRole('separator', { name: 'Resize Cost of Sales chat panel' })).toBeInTheDocument();
    expect(screen.queryByTestId('chat-dock-spacer')).not.toBeInTheDocument();

    fireEvent.click(maximizeButton);
    expect(screen.getByRole('button', { name: 'Restore Cost of Sales chat size' })).toBeInTheDocument();
    expect(screen.queryByRole('separator', { name: 'Resize Cost of Sales chat panel' })).not.toBeInTheDocument();
    expect(screen.getByTestId('chat-dock-spacer')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    // During collapse transition (240ms), spacer remains and separator is hidden
    expect(screen.getByTestId('chat-dock-spacer')).toBeInTheDocument();

    // After animation finishes, returns to docked state
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });

    expect(screen.getByRole('button', { name: 'Maximize Cost of Sales chat' })).toBeInTheDocument();
    expect(screen.getByRole('separator', { name: 'Resize Cost of Sales chat panel' })).toBeInTheDocument();
    expect(screen.queryByTestId('chat-dock-spacer')).not.toBeInTheDocument();
  });

  it('shows a safe Agent activity trail while an authenticated request is running', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    getReport.mockResolvedValue({
      outcome: 'ready',
      period: 'AP6',
      basis: 'YTD',
      scope: { level: 'global' },
      sourceMode: 'live',
      influences: [],
      sections: [],
    });
    let resolveAnswer: (answer: agentPreview.ChatAgentAnswer) => void;
    vi.spyOn(agentPreview, 'runAuthenticatedAgentStream').mockImplementation(
      async (_question, _accessToken, onProgress, onTextDelta) => {
        onProgress({ phase: 'planning', message: 'Planning the analysis.' });
        onProgress({ phase: 'analysis', message: 'Analyzing the request.' });
        onTextDelta?.({ text: '**France** is `under budget`.\n\n| Metric | Value |\n| --- | --- |\n| Variance | -$2.4M |\n\n**favor' });
        return new Promise((resolve) => {
          resolveAnswer = resolve;
        });
      },
    );

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={vi.fn().mockResolvedValue('api-token')} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Cost of Sales chat' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Cost of Sales question' }), {
      target: { value: 'How is France performing in AP6?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));

    expect(await screen.findByText('Analyzing the request.')).toBeInTheDocument();
    expect(screen.getByLabelText('Agent activity')).toHaveTextContent('Planning');
    expect(screen.getByLabelText('Streaming Agent answer')).toHaveTextContent('France is under budget.');
    expect(screen.getByText('France', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText('under budget', { selector: 'code' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Agent markdown table' })).toBeInTheDocument();
    expect(screen.getByLabelText('Streaming Agent answer')).toHaveTextContent('favor');
    expect(screen.queryByText('**favor')).not.toBeInTheDocument();

    resolveAnswer!({
      conversationId: 'conversation-1',
      outcome: 'answer',
      summary: 'France is favorable in AP6.',
      traceability: { sources: [], queryIds: [], verifiedQuery: false },
      presentation: { isElicitation: false, reasoningAvailable: true, citations: [], warnings: [], tools: [], chartSpecs: [] },
    });
    expect(await screen.findByText('France is favorable in AP6.')).toBeInTheDocument();
  });

  it('shows a clear restricted-market outcome for a forbidden agent request', async () => {
    vi.spyOn(agentPreview, 'runAuthenticatedAgentStream').mockRejectedValue(
      new agentPreview.AgentStreamRequestError('forbidden'),
    );

    render(<WorkspaceShell onSignOut={vi.fn()} getAccessToken={vi.fn().mockResolvedValue('api-token')} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Cost of Sales chat' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Cost of Sales question' }), {
      target: { value: 'How is LATAM performing in AP6?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This request is outside your available market scope.');
    expect(screen.queryByText('The Cost of Sales Agent is unavailable. Try again later.')).not.toBeInTheDocument();
  });

  it('streams local service-account Agent activity when explicitly enabled without Entra', async () => {
    vi.stubEnv('VITE_DEVELOPER_SERVICE_ACCOUNT', 'true');
    let resolveAnswer: (answer: agentPreview.ChatAgentAnswer) => void;
    vi.spyOn(agentPreview, 'runDeveloperServiceAccountAgentStream').mockImplementation(
      async (_question, onProgress, onTextDelta) => {
        onProgress({ phase: 'planning', message: 'Planning the analysis.' });
        onProgress({ phase: 'query', message: 'Executing the governed query.' });
        onTextDelta({ text: 'France is favorable' });
        return new Promise((resolve) => {
          resolveAnswer = resolve;
        });
      },
    );

    render(<WorkspaceShell onSignOut={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Cost of Sales chat' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Cost of Sales question' }), {
      target: { value: 'How is France performing in AP6?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));

    expect(await screen.findByText('Executing the governed query.')).toBeInTheDocument();
    expect(screen.getByLabelText('Agent activity')).toHaveTextContent('Planning the analysis.');
    expect(screen.getByLabelText('Streaming Agent answer')).toHaveTextContent('France is favorable');

    resolveAnswer!({
      conversationId: 'developer-conversation-1',
      outcome: 'answer',
      summary: 'France is favorable through the service-account Agent.',
      traceability: { sources: [], queryIds: [], verifiedQuery: false },
      presentation: { isElicitation: false, reasoningAvailable: true, citations: [], warnings: [], tools: [], chartSpecs: [] },
    });
    expect(await screen.findByText('France is favorable through the service-account Agent.')).toBeInTheDocument();
    expect(agentPreview.runDeveloperServiceAccountAgentStream).toHaveBeenCalledWith(
      'How is France performing in AP6?',
      expect.any(Function),
      expect.any(Function),
      [],
      undefined,
    );
    expect(agentPreview.runAuthenticatedAgentStream).not.toHaveBeenCalled();
  });

});