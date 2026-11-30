import {
  Badge,
  Button,
  Caption1,
  mergeClasses,
  makeStyles,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Tooltip,
} from '@fluentui/react-components';
import { CheckmarkRegular, ChevronDownRegular, ChevronRightRegular, CopyRegular } from '@fluentui/react-icons';
import { useState, type ReactElement } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import type { ChatAgentAnswer } from '../services/agentPreview';

interface AgentAnswerProps {
  answer: ChatAgentAnswer;
}

const emptyPresentation: ChatAgentAnswer['presentation'] = {
  isElicitation: false,
  reasoningAvailable: false,
  citations: [],
  warnings: [],
  tools: [],
  chartSpecs: [],
};

const useStyles = makeStyles({
  answer: { padding: '20px', backgroundColor: '#FFFFFF', border: '1px solid rgba(13, 27, 111, 0.1)', borderRadius: '14px', boxShadow: '0 2px 7px rgba(13, 27, 111, 0.04)' },
  heading: { display: 'flex', alignItems: 'center', gap: '10px', color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '13px', fontWeight: 700 },
  dot: { width: '8px', height: '8px', backgroundColor: '#0095DA', borderRadius: '50%', boxShadow: '0 0 0 4px rgba(0, 149, 218, 0.12)' },
  summary: { marginTop: '12px', color: '#0D1B6F', fontSize: '13px', lineHeight: '1.6' },
  paragraph: { margin: '0 0 9px' },
  markdownList: { margin: '0 0 10px', paddingLeft: '20px' },
  tableScroll: { maxWidth: '100%', overflowX: 'auto', overscrollBehaviorX: 'contain' },
  markdownTable: { width: '100%', margin: '0 0 10px', borderCollapse: 'collapse', color: '#0D1B3E', fontSize: '12px' },
  markdownHeader: { padding: '7px 8px', color: '#3D4F6F', backgroundColor: '#F8FAFD', borderBottom: '1px solid rgba(13, 27, 111, 0.12)', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '10px', textAlign: 'left', textTransform: 'uppercase' },
  markdownCell: { padding: '7px 8px', borderBottom: '1px solid rgba(13, 27, 111, 0.08)' },
  inlineCode: { padding: '1px 4px', color: '#0D1B6F', backgroundColor: '#EEF1F6', borderRadius: '3px', fontFamily: 'Consolas, monospace', fontSize: '12px' },
  chips: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '14px' },
  resultBlock: { marginTop: '16px', overflow: 'hidden', border: '1px solid rgba(13, 27, 111, 0.1)', borderRadius: '10px' },
  resultTitle: { display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '10px 12px', color: '#3D4F6F', backgroundColor: '#F8FAFD', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '10px', fontWeight: 700, letterSpacing: '0.6px', textTransform: 'uppercase' },
  table: { width: '100%', tableLayout: 'fixed' },
  tableHeader: { color: '#8B9BB5', backgroundColor: '#F8FAFD', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '9px', fontWeight: 700, letterSpacing: '0.5px', textTransform: 'uppercase', overflowWrap: 'anywhere' },
  cell: { color: '#0D1B3E', fontSize: '12px', overflowWrap: 'anywhere', verticalAlign: 'top' },
  chartSummary: { padding: '11px 12px', color: '#3D4F6F', fontSize: '12px', lineHeight: '1.5' },
  warning: { display: 'grid', gap: '4px', marginTop: '14px', padding: '10px 12px', color: '#7A4A00', backgroundColor: '#FFF7E6', border: '1px solid rgba(163, 99, 0, 0.22)', borderRadius: '8px', fontSize: '12px', lineHeight: '1.45' },
  warningCode: { color: '#8A5B12', fontFamily: 'Consolas, monospace', fontSize: '10px' },
  evidenceToggle: { width: '100%', justifyContent: 'flex-start', marginTop: '10px', color: '#0058A4', backgroundColor: '#EEF1F6', border: '1px solid rgba(13, 27, 111, 0.1)', borderRadius: '9px', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase' },
  evidenceToggleOpen: { borderRadius: '9px 9px 0 0' },
  evidence: { display: 'grid', gap: '12px', padding: '13px', backgroundColor: '#EEF1F6', border: '1px solid rgba(13, 27, 111, 0.1)', borderTop: '0', borderRadius: '0 0 9px 9px' },
  evidenceLabel: { display: 'block', marginBottom: '5px', color: '#8B9BB5', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '9px', fontWeight: 700, letterSpacing: '0.6px', textTransform: 'uppercase' },
  evidenceText: { margin: 0, color: '#3D4F6F', fontSize: '11px', lineHeight: '1.55', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  evidenceChips: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
  sourceChip: { color: '#0058A4', backgroundColor: '#E7F4FC', fontFamily: 'Consolas, monospace', fontSize: '10px' },
  queryChip: { display: 'inline-flex', alignItems: 'center', gap: '4px', minHeight: '24px', padding: '2px 6px 2px 8px', color: '#3D4F6F', backgroundColor: '#FFFFFF', border: '1px solid rgba(13, 27, 111, 0.14)', borderRadius: '5px', fontFamily: 'Consolas, monospace', fontSize: '10px' },
  copyButton: { width: '20px', minWidth: '20px', height: '20px', padding: 0, color: '#0058A4', opacity: 0, '@media (hover: none)': { opacity: 1 }, ':focus-within': { opacity: 1 } },
  queryChipHover: { ':hover .copy-query-button': { opacity: 1 } },
  sql: { maxHeight: '220px', overflow: 'auto', padding: '12px', color: '#D6E4FF', backgroundColor: '#101B3D', border: '1px solid #223869', borderRadius: '6px', boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.05)', fontFamily: 'Consolas, monospace', fontSize: '10px', lineHeight: '1.6', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  sqlKeyword: { color: '#8FD3FF', fontWeight: 700 },
  sqlString: { color: '#A7E3B2' },
  sqlNumber: { color: '#F5C17B' },
  sqlComment: { color: '#7F93B8', fontStyle: 'italic' },
  toolRow: { display: 'grid', gridTemplateColumns: 'minmax(150px, 190px) auto', alignItems: 'center', columnGap: '8px', rowGap: '5px', marginBottom: '5px' },
  toolNameChip: { justifySelf: 'start' },
  toolStatus: { display: 'inline-flex', alignItems: 'center', gap: '6px', color: '#0D1B3E', fontFamily: 'Bricolage Grotesque, sans-serif', fontSize: '10px', fontWeight: 700 },
  toolStatusDot: { width: '6px', height: '6px', borderRadius: '50%' },
  toolStatusSuccess: { backgroundColor: '#107C10', boxShadow: '0 0 0 3px rgba(16, 124, 16, 0.14)' },
  toolStatusWarning: { backgroundColor: '#C87900', boxShadow: '0 0 0 3px rgba(200, 121, 0, 0.14)' },
  toolStatusDanger: { backgroundColor: '#C50F1F', boxShadow: '0 0 0 3px rgba(197, 15, 31, 0.14)' },
  toolStatusInformative: { backgroundColor: '#0095DA', boxShadow: '0 0 0 3px rgba(0, 149, 218, 0.12)' },
});

export function AgentAnswer({ answer }: AgentAnswerProps): ReactElement {
  const styles = useStyles();
  const [isEvidenceOpen, setIsEvidenceOpen] = useState(false);
  const isRestricted = answer.outcome === 'abstain';
  const confidenceLabel = answer.traceability.confidence === undefined ? undefined : `${Math.round(answer.traceability.confidence * 100)}% confidence`;
  const presentation = answer.presentation ?? emptyPresentation;

  return <section className={styles.answer} aria-labelledby="chat-answer-title">
    <div className={styles.heading}><span className={styles.dot} aria-hidden="true" />{isRestricted ? 'Request restricted' : 'Answer'}</div>
    <div id="chat-answer-title" className={styles.summary}><MarkdownText value={answer.summary} /></div>
    <div className={styles.chips}>
      <Badge appearance="outline">{isRestricted ? 'Restricted' : answer.outcome}</Badge>
      {confidenceLabel ? <Badge appearance="outline">{confidenceLabel}</Badge> : null}
      {answer.traceability.verifiedQuery ? <Badge appearance="filled" color="success">Verified query</Badge> : null}
      {presentation.status ? <Badge appearance="outline">{presentation.status}</Badge> : null}
      {presentation.isElicitation ? <Badge appearance="filled" color="warning">Clarification requested</Badge> : null}
    </div>
    {!isRestricted ? presentation.warnings.map((warning, index) => <div key={`${warning.code ?? 'warning'}-${index}`} className={styles.warning} role="status"><span>{warning.message}</span>{warning.code ? <span className={styles.warningCode}>{warning.code}</span> : null}</div>) : null}
    {!isRestricted && answer.table ? <ResultTable title="Agent result table" columns={answer.table.columns} rows={answer.table.rows} /> : null}
    {!isRestricted && answer.chart ? <ChartData chart={answer.chart} /> : null}
    {!isRestricted ? <Button appearance="subtle" className={mergeClasses(styles.evidenceToggle, isEvidenceOpen ? styles.evidenceToggleOpen : undefined)} icon={isEvidenceOpen ? <ChevronDownRegular /> : <ChevronRightRegular />} aria-expanded={isEvidenceOpen} onClick={() => setIsEvidenceOpen((open) => !open)}>Evidence for this answer</Button> : null}
    {!isRestricted && isEvidenceOpen ? <div className={styles.evidence} aria-label="Evidence and traceability">
      <SemanticSources sources={answer.traceability.sources} />
      <QueryIds queryIds={answer.traceability.queryIds} />
      {answer.traceability.query ? <div><Caption1 className={styles.evidenceLabel}>Generated SQL</Caption1><SqlCode value={answer.traceability.query} /></div> : null}
      {presentation.citations.length ? <CitationList citations={presentation.citations} /> : null}
      {presentation.tools.length ? <ToolList tools={presentation.tools} /> : null}
      {presentation.chartSpecs.length ? <ChartSpecList chartSpecs={presentation.chartSpecs} /> : null}
      {presentation.runId ? <EvidenceList label="Agent run ID" values={[presentation.runId]} /> : null}
      {presentation.requestId ? <EvidenceList label="Snowflake request ID" values={[presentation.requestId]} /> : null}
    </div> : null}
  </section>;
}

function ResultTable({ title, columns, rows }: { title: string; columns: string[]; rows: Array<Array<string | number | null>> }): ReactElement {
  const styles = useStyles();
  return <div className={styles.resultBlock}><div className={styles.resultTitle}><span>{title}</span><span>{rows.length} {rows.length === 1 ? 'row' : 'rows'}</span></div><div className={styles.tableScroll} data-testid="agent-result-table-scroll"><Table className={styles.table} size="small" aria-label={title}><TableHeader><TableRow>{columns.map((column) => <TableHeaderCell key={column} className={styles.tableHeader}>{column}</TableHeaderCell>)}</TableRow></TableHeader><TableBody>{rows.length ? rows.map((row, rowIndex) => <TableRow key={`${title}-${rowIndex}`}>{row.map((cell, columnIndex) => <TableCell key={`${title}-${rowIndex}-${columnIndex}`} className={styles.cell}>{cell ?? '—'}</TableCell>)}</TableRow>) : <TableRow><TableCell colSpan={columns.length} className={styles.cell}>No rows returned.</TableCell></TableRow>}</TableBody></Table></div></div>;
}

function ChartData({ chart }: { chart: NonNullable<ChatAgentAnswer['chart']> }): ReactElement {
  const columns = chart.data.length ? Object.keys(chart.data[0]) : [];
  const rows = chart.data.map((datum) => columns.map((column) => datum[column]));
  const styles = useStyles();
  return <figure className={styles.resultBlock} aria-label={`${chart.title} chart data`}><figcaption className={styles.resultTitle}><span>{chart.title}</span><span>{chart.chartType === 'heatmap' ? 'Heatmap' : 'Monthly tracking'}</span></figcaption><div className={styles.chartSummary}>Chart data supplied by the Agent. A visual chart is available when this data includes compatible measures.</div>{columns.length ? <ResultTable title={`${chart.title} data`} columns={columns} rows={rows} /> : null}</figure>;
}

function EvidenceList({ label, values }: { label: string; values: string[] }): ReactElement {
  const styles = useStyles();
  return <div><Caption1 className={styles.evidenceLabel}>{label}</Caption1><p className={styles.evidenceText}>{values.length ? values.join('\n') : 'No values returned.'}</p></div>;
}

function SemanticSources({ sources }: { sources: string[] }): ReactElement {
  const styles = useStyles();
  return <div><Caption1 className={styles.evidenceLabel}>Semantic sources</Caption1>{sources.length ? <div className={styles.evidenceChips}>{sources.map((source) => <Badge key={source} appearance="outline" className={styles.sourceChip}>{semanticViewName(source)}</Badge>)}</div> : <p className={styles.evidenceText}>No values returned.</p>}</div>;
}

function QueryIds({ queryIds }: { queryIds: string[] }): ReactElement {
  const styles = useStyles();
  const [copiedQueryId, setCopiedQueryId] = useState<string>();
  async function copyQueryId(queryId: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(queryId);
      setCopiedQueryId(queryId);
    } catch {
      setCopiedQueryId(undefined);
    }
  }
  return <div><Caption1 className={styles.evidenceLabel}>Snowflake query IDs</Caption1>{queryIds.length ? <div className={styles.evidenceChips}>{queryIds.map((queryId) => <span key={queryId} className={mergeClasses(styles.queryChip, styles.queryChipHover)}><span>{queryId}</span><Tooltip content={copiedQueryId === queryId ? 'Copied' : 'Copy query ID'} relationship="label"><Button appearance="subtle" className={mergeClasses(styles.copyButton, 'copy-query-button')} icon={copiedQueryId === queryId ? <CheckmarkRegular /> : <CopyRegular />} aria-label={`Copy query ID ${queryId}`} onClick={() => void copyQueryId(queryId)} /></Tooltip></span>)}</div> : <p className={styles.evidenceText}>No values returned.</p>}</div>;
}

function semanticViewName(source: string): string {
  const segments = source.split('.');
  return segments[segments.length - 1] || source;
}

export function MarkdownText({ value }: { value: string }): ReactElement {
  const styles = useStyles();
  return <ReactMarkdown
    remarkPlugins={[remarkGfm]}
    components={{
      h1: ({ children }) => <strong>{children}</strong>,
      h2: ({ children }) => <strong>{children}</strong>,
      h3: ({ children }) => <strong>{children}</strong>,
      p: ({ children }) => <p className={styles.paragraph}>{children}</p>,
      ul: ({ children }) => <ul className={styles.markdownList}>{children}</ul>,
      table: ({ children }) => <div className={styles.tableScroll} data-testid="agent-markdown-table-scroll"><table className={styles.markdownTable} aria-label="Agent markdown table">{children}</table></div>,
      th: ({ children }) => <th className={styles.markdownHeader}>{children}</th>,
      td: ({ children }) => <td className={styles.markdownCell}>{children}</td>,
      code: ({ children }) => <code className={styles.inlineCode}>{children}</code>,
    }}
  >
    {value}
  </ReactMarkdown>;
}

function CitationList({ citations }: { citations: ChatAgentAnswer['presentation']['citations'] }): ReactElement {
  const styles = useStyles();
  return <div><Caption1 className={styles.evidenceLabel}>Citations</Caption1>{citations.map((citation, index) => <p key={`${citation.sourceId ?? citation.title ?? 'citation'}-${index}`} className={styles.evidenceText}><strong>{citation.title ?? 'Snowflake source'}</strong>{citation.excerpt ? `\n${citation.excerpt}` : ''}{citation.sourceId ? `\n${citation.sourceId}` : ''}</p>)}</div>;
}

function ToolList({ tools }: { tools: ChatAgentAnswer['presentation']['tools'] }): ReactElement {
  const styles = useStyles();
  return <div><Caption1 className={styles.evidenceLabel}>Agent tools</Caption1>{tools.map((tool) => <div key={tool.toolUseId} className={styles.toolRow}><Badge appearance="outline" className={mergeClasses(styles.sourceChip, styles.toolNameChip)}>{tool.name ?? tool.toolType ?? 'Agent tool'}</Badge>{tool.status ? <span className={styles.toolStatus}><span className={mergeClasses(styles.toolStatusDot, toolStatusDotClassName(tool.status, styles))} aria-hidden="true" />{tool.status}</span> : null}{tool.requiresPermission ? <Badge appearance="filled" color="warning">Permission required</Badge> : null}</div>)}</div>;
}

function toolStatusDotClassName(status: string, styles: ReturnType<typeof useStyles>): string {
  const normalizedStatus = status.toLowerCase();
  if (normalizedStatus === 'success' || normalizedStatus === 'completed') return styles.toolStatusSuccess;
  if (normalizedStatus === 'failed' || normalizedStatus === 'error') return styles.toolStatusDanger;
  if (normalizedStatus === 'pending' || normalizedStatus === 'running') return styles.toolStatusInformative;
  return styles.toolStatusWarning;
}

function ChartSpecList({ chartSpecs }: { chartSpecs: ChatAgentAnswer['presentation']['chartSpecs'] }): ReactElement {
  const styles = useStyles();
  return <div><Caption1 className={styles.evidenceLabel}>Agent chart definitions</Caption1>{chartSpecs.map((chartSpec, index) => <pre key={`${chartSpec.toolUseId ?? 'chart'}-${index}`} className={styles.sql}>{formatChartSpec(chartSpec.chartSpec)}</pre>)}</div>;
}

function formatChartSpec(chartSpec: string): string {
  try {
    return JSON.stringify(JSON.parse(chartSpec), null, 2);
  } catch {
    return chartSpec;
  }
}

const sqlKeywords = new Set([
  'AS', 'BY', 'CASE', 'CREATE', 'CROSS', 'DELETE', 'DISTINCT', 'DROP', 'ELSE', 'END',
  'FROM', 'FULL', 'GROUP', 'HAVING', 'INNER', 'INSERT', 'INTO', 'JOIN', 'LEFT', 'LIMIT',
  'ON', 'ORDER', 'OUTER', 'RIGHT', 'SELECT', 'THEN', 'UNION', 'UPDATE', 'VALUES', 'WHEN',
  'WHERE', 'WITH',
]);

function SqlCode({ value }: { value: string }): ReactElement {
  const styles = useStyles();
  const tokens = value.match(/--[^\n]*|'(?:''|[^'])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_$]*\b|\s+|./g) ?? [];
  return <pre className={styles.sql} aria-label="Generated SQL">{tokens.map((token, index) => <span key={`${token}-${index}`} className={sqlTokenClassName(token, styles)}>{token}</span>)}</pre>;
}

function sqlTokenClassName(token: string, styles: ReturnType<typeof useStyles>): string | undefined {
  if (token.startsWith('--')) return styles.sqlComment;
  if (token.startsWith("'")) return styles.sqlString;
  if (/^\d/.test(token)) return styles.sqlNumber;
  return sqlKeywords.has(token.toUpperCase()) ? styles.sqlKeyword : undefined;
}