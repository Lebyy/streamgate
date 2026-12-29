export interface SSEEvent {
  event: string;
  data: string;
  id: string | null;
  retry: number | null;
  index: number;
  line: number;
}

export interface Finding {
  code: string;
  severity: "error";
  message: string;
  eventIndex?: number;
  line?: number;
  toolCallIndex?: number | null;
  toolCallId?: string;
  firstEvent?: number;
  arrayIndex?: number;
  finishReasons?: string[];
  missingIndexes?: number[];
}

export interface ReconstructedToolCall {
  index: number | null;
  choice: number;
  id: string | null;
  name: string | null;
  arguments: string;
  argumentsParsed?: unknown;
  events: number;
}

export interface StreamSummary {
  events: number;
  chunks: number;
  done: boolean;
  doneCount: number;
  model: string | null;
  id: string | null;
  created: number | null;
  text: string;
  finishReasons: string[];
  toolCallCount: number;
}

export interface StreamReport {
  ok: boolean;
  summary: StreamSummary;
  toolCalls: ReconstructedToolCall[];
  findings: Finding[];
}

export function parseSSE(text: string): SSEEvent[];
export function splitSSEEvents(text: string): string[];
export function analyzeChatStream(sseText: string, options?: { requireDone?: boolean; parallelToolCalls?: boolean }): StreamReport;
export function formatReport(report: StreamReport): string;
export function analyzeResponsesStream(sseText: string, options?: { requireTerminal?: boolean }): StreamReport;
export function detectProtocol(sseText: string): "chat" | "responses";
