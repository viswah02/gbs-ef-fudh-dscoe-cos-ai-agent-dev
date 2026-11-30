export interface ChatAgentAnswer {
  conversationId: string;
  turnId?: string;
  outcome: 'answer' | 'clarify' | 'abstain';
  summary: string;
  table?: {
    columns: string[];
    rows: Array<Array<string | number | null>>;
  };
  chart?: {
    chartType: 'monthly_tracking' | 'heatmap';
    title: string;
    data: Array<Record<string, string | number | null>>;
  };
  traceability: {
    query?: string;
    sources: string[];
    queryIds: string[];
    confidence?: number;
    verifiedQuery: boolean;
  };
  presentation: {
    status?: string;
    runId?: string;
    requestId?: string;
    isElicitation: boolean;
    reasoningAvailable: boolean;
    citations: Array<{ title?: string; excerpt?: string; sourceId?: string }>;
    warnings: Array<{ message: string; code?: string }>;
    tools: Array<{ toolUseId: string; name?: string; toolType?: string; status?: string; requiresPermission: boolean }>;
    chartSpecs: Array<{ chartSpec: string; toolUseId?: string }>;
  };
}

export interface ChatConversationMessage {
  role: 'user' | 'assistant';
  message: string;
}

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';

export class AgentResponseError extends Error {
  constructor() {
    super('Agent response is invalid.');
  }
}

function parseAgentResponse(payload: unknown): ChatAgentAnswer {
  if (
    !isRecord(payload) ||
    typeof payload.conversation_id !== 'string' ||
    !payload.conversation_id ||
    !isOutcome(payload.outcome) ||
    typeof payload.summary !== 'string' ||
    !isRecord(payload.traceability)
  ) {
    throw new AgentResponseError();
  }
  const {
    query,
    sources,
    query_ids: queryIds,
    confidence,
    verified_query: verifiedQuery,
  } = payload.traceability;
  if (!isStringArray(sources) || !isStringArray(queryIds)) {
    throw new AgentResponseError();
  }
  if ((query !== null && query !== undefined && typeof query !== 'string') || !isBoolean(verifiedQuery)) {
    throw new AgentResponseError();
  }
  if (confidence !== null && confidence !== undefined && !isConfidence(confidence)) {
    throw new AgentResponseError();
  }

  const table = parseTable(payload.table);
  if (payload.table !== null && payload.table !== undefined && !table) {
    throw new AgentResponseError();
  }
  const chart = parseChart(payload.chart);
  if (payload.chart !== null && payload.chart !== undefined && !chart) {
    throw new AgentResponseError();
  }
  const presentation = parsePresentation(payload.presentation);
  if (payload.presentation !== null && payload.presentation !== undefined && !presentation) {
    throw new AgentResponseError();
  }
  return {
    conversationId: payload.conversation_id,
    ...(typeof payload.turn_id === 'string' && payload.turn_id ? { turnId: payload.turn_id } : {}),
    outcome: payload.outcome,
    summary: payload.summary,
    ...(table ? { table } : {}),
    ...(chart ? { chart } : {}),
    traceability: {
      ...(typeof query === 'string' && query ? { query } : {}),
      sources,
      queryIds,
      ...(isConfidence(confidence) ? { confidence } : {}),
      verifiedQuery,
    },
    presentation: presentation ?? emptyPresentation(),
  };
}

function emptyPresentation(): ChatAgentAnswer['presentation'] {
  return { isElicitation: false, reasoningAvailable: false, citations: [], warnings: [], tools: [], chartSpecs: [] };
}

function parsePresentation(value: unknown): ChatAgentAnswer['presentation'] | undefined {
  if (!isRecord(value) || !Array.isArray(value.citations) || !Array.isArray(value.warnings) || !Array.isArray(value.tools) || !Array.isArray(value.chart_specs)) {
    return undefined;
  }
  if (!value.citations.every(isCitation) || !value.warnings.every(isWarning) || !value.tools.every(isTool) || !value.chart_specs.every(isChartSpec) || !isBoolean(value.is_elicitation) || !isBoolean(value.reasoning_available)) {
    return undefined;
  }
  if (!isOptionalString(value.status) || !isOptionalString(value.run_id) || !isOptionalString(value.request_id)) {
    return undefined;
  }
  return {
    ...(typeof value.status === 'string' && value.status ? { status: value.status } : {}),
    ...(typeof value.run_id === 'string' && value.run_id ? { runId: value.run_id } : {}),
    ...(typeof value.request_id === 'string' && value.request_id ? { requestId: value.request_id } : {}),
    isElicitation: value.is_elicitation,
    reasoningAvailable: value.reasoning_available,
    citations: value.citations.map((citation) => ({ ...(typeof citation.title === 'string' && citation.title ? { title: citation.title } : {}), ...(typeof citation.excerpt === 'string' && citation.excerpt ? { excerpt: citation.excerpt } : {}), ...(typeof citation.source_id === 'string' && citation.source_id ? { sourceId: citation.source_id } : {}) })),
    warnings: value.warnings.map((warning) => ({ message: warning.message, ...(typeof warning.code === 'string' && warning.code ? { code: warning.code } : {}) })),
    tools: value.tools.map((tool) => ({ toolUseId: tool.tool_use_id, ...(typeof tool.name === 'string' && tool.name ? { name: tool.name } : {}), ...(typeof tool.tool_type === 'string' && tool.tool_type ? { toolType: tool.tool_type } : {}), ...(typeof tool.status === 'string' && tool.status ? { status: tool.status } : {}), requiresPermission: tool.requires_permission })),
    chartSpecs: value.chart_specs.map((chartSpec) => ({ chartSpec: chartSpec.chart_spec, ...(typeof chartSpec.tool_use_id === 'string' && chartSpec.tool_use_id ? { toolUseId: chartSpec.tool_use_id } : {}) })),
  };
}

function parseTable(value: unknown): ChatAgentAnswer['table'] | undefined {
  if (!isRecord(value) || !isStringArray(value.columns) || !Array.isArray(value.rows)) {
    return undefined;
  }
  if (!value.rows.every(isTableRow)) {
    return undefined;
  }
  return { columns: value.columns, rows: value.rows };
}

function isTableRow(value: unknown): value is Array<string | number | null> {
  return (
    Array.isArray(value) &&
    value.every((cell) => typeof cell === 'string' || typeof cell === 'number' || cell === null)
  );
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseChart(value: unknown): ChatAgentAnswer['chart'] | undefined {
  if (!isRecord(value) || !isChartType(value.chart_type) || typeof value.title !== 'string') {
    return undefined;
  }
  if (!Array.isArray(value.data) || !value.data.every(isChartDatum)) {
    return undefined;
  }
  return { chartType: value.chart_type, title: value.title, data: value.data };
}

function isChartDatum(value: unknown): value is Record<string, string | number | null> {
  return (
    isRecord(value) &&
    Object.values(value).every(
      (item) => typeof item === 'string' || (typeof item === 'number' && Number.isFinite(item)) || item === null,
    )
  );
}

function isChartType(value: unknown): value is NonNullable<ChatAgentAnswer['chart']>['chartType'] {
  return value === 'monthly_tracking' || value === 'heatmap';
}

function isOutcome(value: unknown): value is ChatAgentAnswer['outcome'] {
  return value === 'answer' || value === 'clarify' || value === 'abstain';
}

function isConfidence(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function isOptionalString(value: unknown): value is string | null | undefined {
  return value === null || value === undefined || typeof value === 'string';
}

function isCitation(value: unknown): value is { title?: string; excerpt?: string; source_id?: string } {
  return isRecord(value) && isOptionalString(value.title) && isOptionalString(value.excerpt) && isOptionalString(value.source_id);
}

function isWarning(value: unknown): value is { message: string; code?: string } {
  return isRecord(value) && typeof value.message === 'string' && value.message.length > 0 && isOptionalString(value.code);
}

function isTool(value: unknown): value is { tool_use_id: string; name?: string; tool_type?: string; status?: string; requires_permission: boolean } {
  return isRecord(value) && typeof value.tool_use_id === 'string' && value.tool_use_id.length > 0 && isOptionalString(value.name) && isOptionalString(value.tool_type) && isOptionalString(value.status) && isBoolean(value.requires_permission);
}

function isChartSpec(value: unknown): value is { chart_spec: string; tool_use_id?: string } {
  return isRecord(value) && typeof value.chart_spec === 'string' && value.chart_spec.length > 0 && value.chart_spec.length <= 100_000 && isOptionalString(value.tool_use_id);
}

export type AgentStreamRequestFailureKind =
  | 'unauthenticated'
  | 'forbidden'
  | 'unavailable'
  | 'invalidResponse';

export class AgentStreamRequestError extends Error {
  constructor(public readonly kind: AgentStreamRequestFailureKind = 'unavailable') {
    super('Agent streaming request failed.');
    this.name = 'AgentStreamRequestError';
  }
}

export function isDeveloperServiceAccountEnabled(): boolean {
  return import.meta.env.DEV && import.meta.env.VITE_DEVELOPER_SERVICE_ACCOUNT === 'true';
}

export async function runDeveloperServiceAccountAgentStream(
  question: string,
  onProgress: (event: AgentProgressEvent) => void,
  onTextDelta: (event: AgentTextDeltaEvent) => void,
  conversation: ChatConversationMessage[] = [],
  conversationId?: string,
): Promise<ChatAgentAnswer> {
  return runAgentStreamRequest(
    `${API_BASE_URL}/api/dev-service-agent/run/stream`,
    question,
    { 'Content-Type': 'application/json' },
    onProgress,
    onTextDelta,
    conversation,
    conversationId,
  );
}

export type FeedbackRating = 'helpful' | 'not_helpful';
export type FeedbackReason = 'correct_and_clear' | 'incorrect_result' | 'unclear_response' | 'missing_detail';

export class FeedbackSubmissionError extends Error {
  constructor() {
    super('Feedback submission is unavailable.');
  }
}

export async function submitAnswerFeedback(
  conversationId: string,
  rating: FeedbackRating,
  reason: FeedbackReason | null,
  accessToken: string,
  turnId?: string,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/feedback`, {
      method: 'POST',
      credentials: 'include',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversation_id: conversationId,
        ...(turnId ? { turn_id: turnId } : {}),
        rating,
        ...(reason ? { reason } : {}),
      }),
    });
  } catch {
    throw new FeedbackSubmissionError();
  }
  if (!response.ok) {
    throw new FeedbackSubmissionError();
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new FeedbackSubmissionError();
  }
  if (!isRecord(payload) || typeof payload.feedback_id !== 'string' || !payload.feedback_id || payload.accepted !== true || payload.cortex_submitted !== true) {
    throw new FeedbackSubmissionError();
  }
}

export interface AgentProgressEvent {
  phase: 'planning' | 'analysis' | 'tool' | 'query' | 'result' | 'answer' | 'warning';
  message: string;
}

export interface AgentTextDeltaEvent {
  text: string;
}

export async function runAuthenticatedAgentStream(
  question: string,
  accessToken: string,
  onProgress: (event: AgentProgressEvent) => void,
  onTextDelta: (event: AgentTextDeltaEvent) => void = () => {},
  conversation: ChatConversationMessage[] = [],
  conversationId?: string,
): Promise<ChatAgentAnswer> {
  return runAgentStreamRequest(
    `${API_BASE_URL}/api/agent/run/stream`,
    question,
    { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    onProgress,
    onTextDelta,
    conversation,
    conversationId,
  );
}

async function runAgentStreamRequest(
  url: string,
  question: string,
  headers: HeadersInit,
  onProgress: (event: AgentProgressEvent) => void,
  onTextDelta: (event: AgentTextDeltaEvent) => void,
  conversation: ChatConversationMessage[],
  conversationId: string | undefined,
): Promise<ChatAgentAnswer> {
  const timings = createStreamTimings(url);
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({
        message: question,
        ...(conversation.length ? { conversation } : {}),
        ...(conversationId ? { conversation_id: conversationId } : {}),
      }),
    });
  } catch {
    throw new AgentStreamRequestError();
  }
  timings.mark('responseHeaders');
  if (response.status === 401) {
    throw new AgentStreamRequestError('unauthenticated');
  }
  if (response.status === 403) {
    throw new AgentStreamRequestError('forbidden');
  }
  if (!response.ok || !response.body) {
    throw new AgentStreamRequestError();
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  let finalAnswer: ChatAgentAnswer | undefined;
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffered += decoder.decode(value, { stream: !done });
      const frames = buffered.split('\n\n');
      buffered = frames.pop() ?? '';
      for (const frame of frames) {
        const event = parseSseFrame(frame);
        if (!event) {
          throw new AgentStreamRequestError();
        }
        if (event.name === 'progress') {
          const progress = parseProgressEvent(event.payload);
          if (!progress) {
            throw new AgentStreamRequestError();
          }
          timings.mark('firstProgress');
          onProgress(progress);
        } else if (event.name === 'delta') {
          const textDelta = parseTextDeltaEvent(event.payload);
          if (!textDelta) {
            throw new AgentStreamRequestError();
          }
          timings.mark('firstDelta');
          onTextDelta(textDelta);
        } else if (event.name === 'final') {
          timings.mark('final');
          finalAnswer = parseAgentResponse(event.payload);
        } else if (event.name === 'error') {
          throw new AgentStreamRequestError();
        }
      }
      if (done) {
        break;
      }
    }
  } catch (error) {
    if (error instanceof AgentStreamRequestError) {
      throw error;
    }
    if (error instanceof AgentResponseError) {
      throw new AgentStreamRequestError('invalidResponse');
    }
    throw new AgentStreamRequestError();
  } finally {
    reader.releaseLock();
    timings.report();
  }
  if (!finalAnswer) {
    throw new AgentStreamRequestError('invalidResponse');
  }
  return finalAnswer;
}

type StreamTimingMark = 'responseHeaders' | 'firstProgress' | 'firstDelta' | 'final';

// Dev-only turn latency instrumentation. Records durations and event counts only:
// never the question, the answer text, or any identity value.
function createStreamTimings(url: string): {
  mark: (name: StreamTimingMark) => void;
  report: () => void;
} {
  if (!import.meta.env.DEV) {
    return { mark: () => {}, report: () => {} };
  }
  const startedAt = performance.now();
  const marks = new Map<StreamTimingMark, number>();
  let progressEvents = 0;
  let deltaEvents = 0;
  return {
    mark(name) {
      if (name === 'firstProgress') {
        progressEvents += 1;
      }
      if (name === 'firstDelta') {
        deltaEvents += 1;
      }
      if (!marks.has(name)) {
        marks.set(name, performance.now() - startedAt);
      }
    },
    report() {
      const elapsed = (name: StreamTimingMark): number | null => {
        const value = marks.get(name);
        return value === undefined ? null : Math.round(value);
      };
      console.info('[agent-turn-timings]', {
        endpoint: new URL(url, window.location.origin).pathname,
        timeToResponseHeadersMs: elapsed('responseHeaders'),
        timeToFirstProgressMs: elapsed('firstProgress'),
        timeToFirstDeltaMs: elapsed('firstDelta'),
        timeToFinalMs: elapsed('final'),
        totalMs: Math.round(performance.now() - startedAt),
        progressEvents,
        deltaEvents,
      });
    },
  };
}

function parseSseFrame(frame: string): { name: string; payload: unknown } | undefined {
  const eventLine = frame.split('\n').find((line) => line.startsWith('event:'));
  const dataLine = frame.split('\n').find((line) => line.startsWith('data:'));
  if (!eventLine || !dataLine) {
    return undefined;
  }
  try {
    return {
      name: eventLine.slice('event:'.length).trim(),
      payload: JSON.parse(dataLine.slice('data:'.length).trim()) as unknown,
    };
  } catch {
    return undefined;
  }
}

function parseProgressEvent(payload: unknown): AgentProgressEvent | undefined {
  if (
    !isRecord(payload)
    || !isProgressPhase(payload.phase)
    || typeof payload.message !== 'string'
    || !payload.message.trim()
  ) {
    return undefined;
  }
  return { phase: payload.phase, message: payload.message };
}

function parseTextDeltaEvent(payload: unknown): AgentTextDeltaEvent | undefined {
  if (!isRecord(payload) || typeof payload.text !== 'string' || !payload.text || payload.text.length > 8_000) {
    return undefined;
  }
  return { text: payload.text };
}

function isProgressPhase(value: unknown): value is AgentProgressEvent['phase'] {
  return value === 'planning'
    || value === 'analysis'
    || value === 'tool'
    || value === 'query'
    || value === 'result'
    || value === 'answer'
    || value === 'warning';
}