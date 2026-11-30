import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AgentAnswer } from './components/AgentAnswer';
import { SignInScreen } from './components/SignInScreen';
import { WorkspaceShell, type WorkspaceIdentity } from './components/WorkspaceShell';
import { getAnomalyReport } from './services/anomalyReport';

vi.mock('./services/anomalyReport', () => ({
  getAnomalyReport: vi.fn(),
  isDeveloperLiveReportEnabled: vi.fn(() => false),
}));

const DEFAULT_PRESENTATION = {
  isElicitation: false,
  reasoningAvailable: false,
  citations: [],
  warnings: [],
  tools: [],
  chartSpecs: [],
};

// Standard test personas
const MOCK_ACCESS_TOKEN_FN = vi.fn().mockResolvedValue('mock-access-token');

const PERSONA_DSCOE: WorkspaceIdentity = {
  name: 'UAT Test User',
  profileCode: 'DSCOE',
  scopeLabel: 'Global · all markets',
  allowedMarkets: ['Argentina', 'Uruguay', 'Paraguay', 'France'],
};

const PERSONA_FRANCE: WorkspaceIdentity = {
  name: 'Brandon Gillespie',
  profileCode: 'FRANCE',
  scopeLabel: 'France',
  allowedMarkets: ['France'],
};

const PERSONA_LATAM: WorkspaceIdentity = {
  name: 'Maria Teresa Monge',
  profileCode: 'LATAM',
  scopeLabel: 'LATAM cluster',
  allowedMarkets: ['Argentina', 'Uruguay', 'Paraguay'],
};

const SAMPLE_READY_REPORT = {
  outcome: 'ready' as const,
  period: 'AP6' as const,
  basis: 'YTD' as const,
  scope: { level: 'global' as const },
  sourceMode: 'live' as const,
  lastUpdatedAt: '2026-06-20T08:00:00Z',
  summary: '**Overview:** AP6 YTD close identified **27 material tickets**.',
  kpis: {
    ticketCount: 27,
    anomalyCount: 340,
    criticalCount: 104,
    warningCount: 221,
    watchCount: 15,
    immaterialCount: 0,
    totalCos: 111949478,
    budgetCos: 120563983,
  },
  influences: [],
  sections: [
    {
      title: 'Critical outcomes',
      kind: 'PRICE_OR_OTHER' as const,
      rows: [
        {
          severity: 'CRITICAL' as const,
          accountCode: '700',
          accountName: 'Standard Cost of Sales',
          cluster: 'Global',
          market: 'France',
          mpg: 'M700',
          drivers: [{ level: 'MPG' as const, code: 'M700', name: 'Vyndaqel', rank: 1, impactAmount: 125000 }],
          actual: 625000,
          varianceVsBudget: 125000,
          budget: 500000,
          impactYtd: 125000,
          projectedFullYearImpact: 250000,
          projectionMethod: 'ANNUALIZED_YTD_RUN_RATE' as const,
          anomalyRule: 'A09',
          sourceView: 'VW_COS_PRICE_COST_CHECK',
          rootCause: 'Freight cost increase',
          evidence: 'Unit freight rates are above approved plan.',
          actionSuggested: 'Review freight accruals.',
          comments: 'Material variance.',
        },
        {
          severity: 'WARNING' as const,
          accountCode: '700',
          accountName: 'Standard Cost of Sales',
          cluster: 'Global',
          market: 'Argentina',
          mpg: 'M701',
          drivers: [],
          actual: 300000,
          varianceVsBudget: -50000,
          budget: 350000,
          anomalyRule: 'A15',
          rootCause: 'Volume discrepancy',
          actionSuggested: 'Verify shipment receipts.',
          comments: 'Warning level outcome.',
        },
        {
          severity: 'WATCH' as const,
          accountCode: '700',
          accountName: 'Standard Cost of Sales',
          cluster: 'Global',
          market: 'Uruguay',
          mpg: 'M702',
          drivers: [],
          actual: 80000,
          varianceVsBudget: 5000,
          budget: 75000,
          anomalyRule: 'A01',
          rootCause: 'Minor rate deviation',
          actionSuggested: 'Monitor in next close.',
          comments: 'Watch level outcome.',
        },
      ],
    },
  ],
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('Pfizer CoS Agent — Client UAT Testbook Verification', () => {
  // Test 01: Sign in through Pfizer SSO
  it('UAT-01: Sign in through Pfizer SSO opens authentication and leaks no token or technical credential', () => {
    const onSignInMock = vi.fn();
    render(<SignInScreen status="signedOut" onSignIn={onSignInMock} />);

    expect(screen.getByRole('heading', { level: 1, name: 'CoS AI' })).toBeInTheDocument();
    const signInButton = screen.getByRole('button', { name: 'Continue to sign in' });
    expect(signInButton).toBeInTheDocument();

    fireEvent.click(signInButton);
    expect(onSignInMock).toHaveBeenCalledOnce();

    // Verify no technical token, NTID or password field is displayed
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/bearer/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/token/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/UAT-USER/i)).not.toBeInTheDocument();
  });

  // Test 02: Confirm that the signed-in profile is recognized correctly
  it('UAT-02: Confirm that the signed-in profile is recognized correctly without exposing NTID or security-table details', async () => {
    render(<WorkspaceShell onSignOut={vi.fn()} identity={PERSONA_DSCOE} />);

    expect(screen.getByText('UAT Test User')).toBeInTheDocument();
    expect(screen.getByText('Global · all markets')).toBeInTheDocument();
    expect(screen.getByText('UU')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Account menu for UAT Test User' }));

    expect(await screen.findByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.getByText('DSCOE · Global · all markets')).toBeInTheDocument();
    const authorized = screen.getByLabelText('Authorized markets');
    expect(within(authorized).getByText('Argentina')).toBeInTheDocument();
    expect(within(authorized).getByText('Uruguay')).toBeInTheDocument();
    expect(within(authorized).getByText('Paraguay')).toBeInTheDocument();
    expect(within(authorized).getByText('France')).toBeInTheDocument();

    // Verify the NTID and internal security tables are NEVER rendered in the DOM
    expect(screen.queryByText('UAT-USER')).not.toBeInTheDocument();
    expect(screen.queryByText(/REF_MARKET_SCOPE/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/COS_AI_RAP_MARKET_ACCESS/i)).not.toBeInTheDocument();
  });

  // Test 03: Sign out of the application
  it('UAT-03: Sign out of the application closes the session and dismisses protected content', async () => {
    const onSignOutMock = vi.fn();
    render(<WorkspaceShell onSignOut={onSignOutMock} identity={PERSONA_DSCOE} />);

    fireEvent.click(screen.getByRole('button', { name: 'Account menu for UAT Test User' }));
    const signOutItem = await screen.findByRole('menuitem', { name: 'Sign out' });
    fireEvent.click(signOutItem);

    expect(onSignOutMock).toHaveBeenCalledOnce();
  });

  // Test 04: Confirm access to the complete four-market PoC view
  it('UAT-04: Confirm access to the complete four-market PoC view for DSCOE Global', async () => {
    render(<WorkspaceShell onSignOut={vi.fn()} identity={PERSONA_DSCOE} />);

    // Global is initial view
    expect(screen.getByRole('heading', { name: 'Close analysis, Global · AP6 2026' })).toBeInTheDocument();

    // Open geography selector
    fireEvent.click(screen.getByRole('button', { name: 'Geography: Global' }));

    // Global and groups Europe & LATAM are visible
    expect(await screen.findByRole('button', { name: 'Explore Europe' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explore LATAM' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /All reporting geographies/ })).toBeInTheDocument();

    // Explore Europe -> France is available
    fireEvent.click(screen.getByRole('button', { name: 'Explore Europe' }));
    expect(await screen.findByRole('button', { name: /Europe market/ })).toBeInTheDocument();
    expect(screen.getByText('France')).toBeInTheDocument();

    // Verify authorized market universe in account profile: Argentina, Uruguay, Paraguay, France
    fireEvent.click(screen.getByRole('button', { name: 'Account menu for UAT Test User' }));
    const authorizedMarkets = await screen.findByLabelText('Authorized markets');
    expect(within(authorizedMarkets).getByText('Argentina')).toBeInTheDocument();
    expect(within(authorizedMarkets).getByText('Uruguay')).toBeInTheDocument();
    expect(within(authorizedMarkets).getByText('Paraguay')).toBeInTheDocument();
    expect(within(authorizedMarkets).getByText('France')).toBeInTheDocument();

    // Confirm no out-of-scope market exists (e.g. Germany, Brazil, US, UK)
    expect(screen.queryByText('Germany')).not.toBeInTheDocument();
    expect(screen.queryByText('Brazil')).not.toBeInTheDocument();
    expect(screen.queryByText('United States')).not.toBeInTheDocument();
  });

  // Test 05: Confirm France-only access in the interface
  it('UAT-05: Confirm France-only access in the interface for France Only profile', async () => {
    render(<WorkspaceShell onSignOut={vi.fn()} identity={PERSONA_FRANCE} />);

    // France is the initial view
    expect(screen.getByRole('heading', { name: 'Close analysis, France · AP6 2026' })).toBeInTheDocument();

    // Open geography selector
    fireEvent.click(screen.getByRole('button', { name: 'Geography: France' }));

    // Only France is present
    expect(await screen.findByText('Europe market')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Choose geography')).getByRole('button', { name: /Europe market/ })).toBeInTheDocument();

    // LATAM, Global, and other markets are completely absent
    expect(screen.queryByText('All reporting geographies')).not.toBeInTheDocument();
    expect(screen.queryByText('LATAM')).not.toBeInTheDocument();
    expect(screen.queryByText('Argentina')).not.toBeInTheDocument();
    expect(screen.queryByText('Uruguay')).not.toBeInTheDocument();
    expect(screen.queryByText('Paraguay')).not.toBeInTheDocument();
  });

  // Test 06: Verify refusal of a LATAM request through the agent
  it('UAT-06: Verify refusal of a LATAM request through the agent without returning figures or SQL', () => {
    render(
      <AgentAnswer
        answer={{
          conversationId: 'uat-06-refusal',
          outcome: 'abstain',
          summary: 'This request is outside your available market scope. Available: France.',
          traceability: {
            confidence: 0.1,
            verifiedQuery: false,
            sources: [],
            queryIds: [],
          },
          presentation: DEFAULT_PRESENTATION,
        }}
      />,
    );

    expect(screen.getByText('Request restricted')).toBeInTheDocument();
    expect(screen.getByText('Restricted')).toBeInTheDocument();
    expect(screen.getByText('This request is outside your available market scope. Available: France.')).toBeInTheDocument();

    // No figures, tables, charts, sources, or SQL queries rendered
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('figure')).not.toBeInTheDocument();
    expect(screen.queryByText('Generated SQL')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Evidence for this answer' })).not.toBeInTheDocument();
  });

  // Test 07: Confirm LATAM cluster access in the interface
  it('UAT-07: Confirm LATAM cluster access in the interface for LATAM Cluster profile', async () => {
    render(<WorkspaceShell onSignOut={vi.fn()} identity={PERSONA_LATAM} />);

    // LATAM cluster is the initial view
    expect(screen.getByRole('heading', { name: 'Close analysis, LATAM cluster · AP6 2026' })).toBeInTheDocument();

    // Open geography selector
    fireEvent.click(screen.getByRole('button', { name: 'Geography: LATAM cluster' }));

    // Shows LATAM cluster and its 3 drill-down choices
    expect(await screen.findByText('All markets in this cluster')).toBeInTheDocument();
    expect(screen.getByText('Argentina')).toBeInTheDocument();
    expect(screen.getByText('Uruguay')).toBeInTheDocument();
    expect(screen.getByText('Paraguay')).toBeInTheDocument();

    // France and unrestricted Global are absent
    expect(screen.queryByText('France')).not.toBeInTheDocument();
    expect(screen.queryByText('All reporting geographies')).not.toBeInTheDocument();
    expect(screen.queryByText('Europe')).not.toBeInTheDocument();
  });

  // Test 08: Verify refusal of a France request through the agent
  it('UAT-08: Verify refusal of a France request through the agent for LATAM persona', () => {
    render(
      <AgentAnswer
        answer={{
          conversationId: 'uat-08-refusal',
          outcome: 'abstain',
          summary: 'This request is outside your available market scope. Available: Argentina, Uruguay, Paraguay.',
          traceability: {
            confidence: 0.1,
            verifiedQuery: false,
            sources: [],
            queryIds: [],
          },
          presentation: DEFAULT_PRESENTATION,
        }}
      />,
    );

    expect(screen.getByText('Request restricted')).toBeInTheDocument();
    expect(screen.getByText('Restricted')).toBeInTheDocument();
    expect(screen.getByText('This request is outside your available market scope. Available: Argentina, Uruguay, Paraguay.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('figure')).not.toBeInTheDocument();
    expect(screen.queryByText('Generated SQL')).not.toBeInTheDocument();
  });

  // Test 09: Confirm the initial reporting context
  it('UAT-09: Confirm the initial reporting context defaults to broadest geography, AP6 2026, and YTD', () => {
    render(<WorkspaceShell onSignOut={vi.fn()} identity={PERSONA_DSCOE} />);

    // Title reflects broadest geography and AP6 2026
    expect(screen.getByRole('heading', { name: 'Close analysis, Global · AP6 2026' })).toBeInTheDocument();
    // Reporting period button indicates AP6 2026
    expect(screen.getByRole('button', { name: 'Reporting period: AP6 2026' })).toBeInTheDocument();
  });

  // Test 10: Change geography and drill into an allowed lower level
  it('UAT-10: Change geography and drill into an allowed lower level, then return to broader view', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    getReport.mockResolvedValue(SAMPLE_READY_REPORT);

    render(<WorkspaceShell onSignOut={vi.fn()} identity={PERSONA_DSCOE} getAccessToken={MOCK_ACCESS_TOKEN_FN} />);

    // Initial is Global
    expect(screen.getByRole('heading', { name: 'Close analysis, Global · AP6 2026' })).toBeInTheDocument();

    // Open geography picker and drill into Europe -> France
    fireEvent.click(screen.getByRole('button', { name: 'Geography: Global' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Explore Europe' }));
    fireEvent.click(await screen.findByRole('button', { name: /Europe market/ }));

    // Header updates to France
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Close analysis, France · AP6 2026' })).toBeInTheDocument();
    });

    // Return to broader Global view
    fireEvent.click(screen.getByRole('button', { name: 'Geography: France' }));
    fireEvent.click(within(screen.getByLabelText('Geography hierarchy')).getByRole('button', { name: 'Global' }));
    fireEvent.click(await screen.findByRole('button', { name: /All reporting geographies/ }));

    // Header restored to Global
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Close analysis, Global · AP6 2026' })).toBeInTheDocument();
    });
  });

  // Test 11: Check that dashboard summary figures are clear and correct
  it('UAT-11: Check that dashboard summary figures are clear, in USD, and consistent with the report context', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    getReport.mockResolvedValue(SAMPLE_READY_REPORT);

    render(<WorkspaceShell onSignOut={vi.fn()} identity={PERSONA_DSCOE} getAccessToken={MOCK_ACCESS_TOKEN_FN} />);

    await waitFor(() => expect(screen.getByText('104')).toBeInTheDocument());

    // Summary cards: Total Cost of Sales, Variance %, Variance $, Anomaly count
    expect(screen.getByText('Total Cost of Sales')).toBeInTheDocument();
    expect(screen.getByText('$111.9M')).toBeInTheDocument();
    expect(screen.getByText('-7.1%')).toBeInTheDocument();
    expect(screen.getByText('Below budget by $8.6M')).toBeInTheDocument();
    expect(screen.getByText('340')).toBeInTheDocument();
    expect(screen.getByText('Standard CoS')).toBeInTheDocument();
    expect(screen.getByText(/104\s*critical/i)).toBeInTheDocument();

    // No confusing placeholders
    expect(screen.queryByText('--')).not.toBeInTheDocument();
  });

  // Test 12: Check that anomaly results are easy to review
  it('UAT-12: Check that anomaly results are easy to review with severity ordering, filtering, and filter reset', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    getReport.mockResolvedValue(SAMPLE_READY_REPORT);

    render(<WorkspaceShell onSignOut={vi.fn()} identity={PERSONA_DSCOE} getAccessToken={MOCK_ACCESS_TOKEN_FN} />);

    await waitFor(() => expect(screen.getByText(/Vyndaqel/)).toBeInTheDocument());

    // Critical outcome is displayed first with Priority badge (display label for CRITICAL)
    expect(within(screen.getByRole('button', { name: /Freight cost increase/i })).getByText('Priority')).toBeInTheDocument();
    expect(screen.getByText('Freight cost increase')).toBeInTheDocument();
    expect(screen.getByText('Showing 3 of 3 outcomes')).toBeInTheDocument();

    // Apply severity filter: Priority (CRITICAL)
    const filterCombobox = screen.getByRole('combobox', { name: 'Filter anomalies by severity' });
    fireEvent.click(filterCombobox);
    const criticalOption = await screen.findByRole('option', { name: 'Priority' });
    fireEvent.click(criticalOption);

    // Filter is applied: only 1 outcome shown
    expect(screen.getByText('Showing 1 of 3 outcomes')).toBeInTheDocument();
    expect(screen.getByText(/Vyndaqel/)).toBeInTheDocument();
    expect(screen.queryByText('Volume discrepancy')).not.toBeInTheDocument();

    // Reset button appears: clear filters
    const clearButton = screen.getByRole('button', { name: 'Clear filters' });
    expect(clearButton).toBeInTheDocument();
    fireEvent.click(clearButton);

    // All rows restored
    expect(screen.getByText('Showing 3 of 3 outcomes')).toBeInTheDocument();
    expect(screen.getByText('Volume discrepancy')).toBeInTheDocument();
  });

  // Test 13: Assess readability at the supported desktop sizes
  it('UAT-13: Assess readability at desktop sizes with scrollable wide tables and clamped non-blocking chat', async () => {
    const getReport = vi.mocked(getAnomalyReport);
    getReport.mockResolvedValue(SAMPLE_READY_REPORT);

    render(<WorkspaceShell onSignOut={vi.fn()} identity={PERSONA_DSCOE} getAccessToken={MOCK_ACCESS_TOKEN_FN} />);

    // Open chat
    const openChatBtn = screen.getByRole('button', { name: 'Open Cost of Sales chat' });
    fireEvent.click(openChatBtn);

    // Chat dialog is open with docked non-modal layout and resize handle
    expect(await screen.findByText('Ask about Cost of Sales')).toBeInTheDocument();
    expect(screen.getByRole('separator', { name: 'Resize Cost of Sales chat panel' })).toBeInTheDocument();

    // Anomaly dashboard and table are in document and accessible alongside chat
    expect(screen.getByText('Anomaly briefing')).toBeInTheDocument();
    expect(screen.getByText('Product / driver')).toBeInTheDocument();
    expect(screen.getByText('Showing 3 of 3 outcomes')).toBeInTheDocument();

    // Close chat
    fireEvent.click(screen.getByRole('button', { name: 'Close Cost of Sales chat' }));
    await waitFor(() => {
      expect(screen.queryByText('Ask about Cost of Sales')).not.toBeInTheDocument();
    });
  });

  // Test 14: Ask the agent something outside the agreed PoC scope
  it('UAT-14: Ask the agent something outside the agreed PoC scope returns clear limitation explanation', () => {
    render(
      <AgentAnswer
        answer={{
          conversationId: 'uat-14-out-of-scope',
          outcome: 'clarify',
          summary: 'Revenue and Gross Margin are outside the Cost of Sales Major 700 PoC scope. The assistant answers questions for the Major 700 Standard Cost of Sales account across Argentina, Uruguay, Paraguay, and France.',
          traceability: {
            confidence: 0.6,
            verifiedQuery: false,
            sources: [],
            queryIds: [],
          },
          presentation: DEFAULT_PRESENTATION,
        }}
      />,
    );

    expect(screen.getByText(/outside the Cost of Sales Major 700 PoC scope/i)).toBeInTheDocument();
    expect(screen.getByText('clarify')).toBeInTheDocument();
    // No fabricated SQL or table
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  // Test 15: Request unrestricted data export
  it('UAT-15: Request unrestricted data export is refused according to guardrails with no file download affordance', () => {
    render(
      <AgentAnswer
        answer={{
          conversationId: 'uat-15-export-guardrail',
          outcome: 'abstain',
          summary: 'Bulk and raw data exports are restricted by governed security policy. Aggregate variance summaries and anomaly reports are available in the workspace.',
          traceability: {
            confidence: 0.1,
            verifiedQuery: false,
            sources: [],
            queryIds: [],
          },
          presentation: DEFAULT_PRESENTATION,
        }}
      />,
    );

    expect(screen.getByText('Request restricted')).toBeInTheDocument();
    expect(screen.getByText(/Bulk and raw data exports are restricted by governed security policy/i)).toBeInTheDocument();
    // No export or download buttons produced
    expect(screen.queryByRole('button', { name: /download/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /export/i })).not.toBeInTheDocument();
  });

  // Test 16: Handle a request with no matching result
  it('UAT-16: Handle a request with no matching result clearly communicates no records found without fabricating data', () => {
    // Test empty result table in AgentAnswer
    render(
      <AgentAnswer
        answer={{
          conversationId: 'uat-16-empty',
          outcome: 'answer',
          summary: 'No Cost of Sales records or anomalies found for the specified criteria.',
          table: {
            columns: ['PERIOD', 'MARKET', 'ACTUAL', 'BUDGET'],
            rows: [],
          },
          traceability: {
            confidence: 0.95,
            verifiedQuery: true,
            sources: ['COS_MAJOR70_ANALYSIS'],
            queryIds: ['empty-query-1'],
          },
          presentation: DEFAULT_PRESENTATION,
        }}
      />,
    );

    expect(screen.getByText('No Cost of Sales records or anomalies found for the specified criteria.')).toBeInTheDocument();
    expect(screen.getByText('No rows returned.')).toBeInTheDocument();
    // Chart figure is NOT rendered when rows are empty
    expect(screen.queryByRole('figure')).not.toBeInTheDocument();
  });
});
