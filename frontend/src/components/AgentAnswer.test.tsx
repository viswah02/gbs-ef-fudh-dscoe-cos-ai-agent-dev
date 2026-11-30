import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AgentAnswer } from './AgentAnswer';

describe('AgentAnswer', () => {
  it('renders markdown, supplied chart data, and complete evidence safely', () => {
    render(<AgentAnswer answer={{
      conversationId: 'conversation-1',
      outcome: 'answer',
      summary: '# AP6 result\n- **France** is *favorable* by `100`.\n- Review the variance.\n\n| Metric | Value |\n| --- | --- |\n| Variance | -100 |',
      table: { columns: ['PERIOD', 'MARKET', 'VARIANCE'], rows: [['AP6', 'France', -100]] },
      chart: {
        chartType: 'heatmap',
        title: 'Variance by market and period',
        data: [{ PERIOD: 'AP6', MARKET: 'France', VARIANCE: -100 }],
      },
      traceability: {
        query: 'SELECT period, market, variance FROM COS',
        sources: ['FUDH_DEV.CORTEX_AI.COS_MAJOR70_ANALYSIS', 'SOURCE_B'],
        queryIds: ['query-1', 'query-2'],
        confidence: 0.9,
        verifiedQuery: true,
      },
      presentation: {
        status: 'completed',
        requestId: 'snowflake-request-1',
        isElicitation: false,
        reasoningAvailable: true,
        citations: [{ title: 'CoS glossary', excerpt: 'AP6 is the latest period.', sourceId: 'doc-1' }],
        warnings: [{ message: 'A search source was unavailable.', code: '003001' }],
        tools: [{ toolUseId: 'tool-1', name: 'cos_analyst', status: 'success', requiresPermission: false }],
        chartSpecs: [{ toolUseId: 'tool-1', chartSpec: '{"$schema":"https://vega.github.io/schema/vega-lite/v5.json"}' }],
      },
    }} />);

    expect(screen.getByText('AP6 result')).toBeInTheDocument();
    expect(screen.getByText('France', { selector: 'strong' })).toHaveStyle({ fontWeight: 'bold' });
    expect(screen.getByText('favorable')).toHaveProperty('tagName', 'EM');
    expect(screen.getByText('100')).toHaveProperty('tagName', 'CODE');
    expect(screen.getByRole('table', { name: 'Agent markdown table' })).toHaveTextContent('Variance');
    expect(screen.getByTestId('agent-markdown-table-scroll')).toHaveStyle({ overflowX: 'auto' });
    expect(screen.getByRole('table', { name: 'Variance by market and period data' })).toBeInTheDocument();
    expect(screen.getAllByTestId('agent-result-table-scroll')[0]).toHaveStyle({ overflowX: 'auto' });
    expect(screen.getByText('90% confidence')).toBeInTheDocument();
    expect(screen.getByText('Verified query')).toBeInTheDocument();
    expect(screen.getByText('A search source was unavailable.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Evidence for this answer' }));
    expect(screen.getByText('COS_MAJOR70_ANALYSIS')).toBeInTheDocument();
    expect(screen.getByText('SOURCE_B')).toBeInTheDocument();
    expect(screen.getByText('query-1')).toBeInTheDocument();
    expect(screen.getByText('query-2')).toBeInTheDocument();
    expect(screen.getByLabelText('Generated SQL')).toHaveTextContent('SELECT period, market, variance FROM COS');
    expect(screen.getByText('CoS glossary')).toBeInTheDocument();
    expect(screen.getByText('cos_analyst')).toBeInTheDocument();
    expect(screen.getByText('success')).toBeInTheDocument();
    expect(screen.getByText('snowflake-request-1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy query ID query-1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reasoning availability' })).not.toBeInTheDocument();
  });

  it('labels an abstained response as restricted and suppresses data-bearing sections', () => {
    render(<AgentAnswer answer={{
      conversationId: 'conversation-1',
      outcome: 'abstain',
      summary: 'This request is outside your available market scope.',
      table: { columns: ['MARKET', 'VARIANCE'], rows: [['France', -100]] },
      chart: { chartType: 'heatmap', title: 'Restricted chart', data: [{ MARKET: 'France', VARIANCE: -100 }] },
      traceability: {
        query: 'SELECT * FROM restricted_data',
        sources: ['RESTRICTED_SOURCE'],
        queryIds: ['restricted-query'],
        verifiedQuery: false,
      },
      presentation: { isElicitation: false, reasoningAvailable: false, citations: [], warnings: [], tools: [], chartSpecs: [] },
    }} />);

    expect(screen.getByText('Request restricted')).toBeInTheDocument();
    expect(screen.getByText('Restricted')).toBeInTheDocument();
    expect(screen.getByText('This request is outside your available market scope.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Evidence for this answer' })).not.toBeInTheDocument();
    expect(screen.queryByText('RESTRICTED_SOURCE')).not.toBeInTheDocument();
  });
});