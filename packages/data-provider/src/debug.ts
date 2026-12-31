/**
 * Debug mode: an admin turns it on from the admin panel («دیباگ»). While it is on, every chat
 * request records a trace (the toggles it sent, the tools each step kept or dropped, the tools
 * the model got, and the log lines it caused), and the server stores its log lines in Mongo.
 * It stays on across restarts until an admin turns it off, or until the optional time runs out.
 */

/** Log levels debug mode can capture, least to most verbose. */
export const DEBUG_LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const;
export type TDebugLogLevel = (typeof DEBUG_LOG_LEVELS)[number];

/** Minutes the admin can pick; the server clamps anything else into this range. */
export const DEBUG_MODE_MINUTES = [15, 30, 60, 120] as const;
export const DEBUG_MODE_MAX_MINUTES = 240;
export const DEBUG_MODE_DEFAULT_MINUTES = 30;
/** Hours a recorded trace stays before Mongo removes it. */
export const DEBUG_TRACE_KEEP_HOURS = 48;

export interface TDebugModeState {
  enabled: boolean;
  /** ISO time debug mode turns itself off; null while off, or while on until an admin turns it off */
  enabledUntil: string | null;
  /** ISO time it was turned on; null while off */
  enabledAt?: string | null;
  /** The admin who turned it on */
  enabledBy: string | null;
  level: TDebugLogLevel;
}

/** Expiry choices for a share link, in hours; 0 keeps it until revoked or debug mode goes off. */
export const DEBUG_SHARE_TTL_HOURS = [0, 1, 24, 168] as const;

export interface TDebugShareCreateRequest {
  /** Milliseconds the link lasts; null or 0: until revoked (or until debug mode goes off) */
  ttlMs?: number | null;
}

export interface TDebugShareCreateResponse {
  id?: string;
  code: string;
  /** null: no expiry of its own */
  expiresAt: string | null;
  url: string;
  /** `session`: ends when debug mode is turned off; `standalone`: minted while it was off */
  scope?: 'session' | 'standalone';
}

/** A share link as the admin tab lists it. */
export interface TDebugShareSummary {
  id: string;
  scope: 'session' | 'standalone';
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  revokedReason?: string;
  lastUsedAt: string | null;
  uses: number;
  /** Still opens */
  active: boolean;
  /** Present for open links whose code could be read back */
  url?: string;
  code?: string;
}

export interface TDebugShareListResponse {
  shares: TDebugShareSummary[];
}

export interface TDebugModeUpdate {
  enabled: boolean;
  /** Minutes until it turns itself off; omitted, null or 0: until an admin turns it off */
  minutes?: number | null;
  level?: TDebugLogLevel;
}

export interface TDebugModeResponse extends TDebugModeState {
  /** Log lines this server process holds in memory */
  systemLogLines: number;
  /** This process start, so the tab can show a restart */
  bootId?: string;
  startedAt?: string;
}

export type TDebugSeverity = 'critical' | 'high' | 'medium' | 'low';

/** One ranked issue of the report's `problems` summary. */
export interface TDebugProblem {
  /** Stable machine code the UI maps to localized copy, e.g. `mcp_oauth_failed` */
  code: string;
  severity: TDebugSeverity;
  /** The report section to read next */
  section: string;
  /** English one-line title */
  title: string;
  /** English plain-language hint */
  hint: string;
  /** Where to look next: a section path, a log query or a file */
  where?: string;
  count?: number;
  lastSeen?: string;
  /** Short values the localized copy may show (a server name, a route) */
  params?: Record<string, string | number>;
}

export type TDebugSectionStatus = 'ok' | 'warning' | 'error' | 'off' | 'unknown';

/** One report section: its status, plain-language hints and whatever the section measures. */
export type TDebugReportSection = {
  status?: TDebugSectionStatus;
  hints?: string[];
} & Record<string, unknown>;

/** The whole report: the share link's body and the admin tab's view. */
export interface TDebugReport {
  generatedAt: string;
  expiresAt?: string | null;
  appVersion?: string;
  problems: TDebugProblem[];
  sections: Record<string, TDebugReportSection>;
  notes: string[];
  [key: string]: unknown;
}

export type TDebugReportParams = {
  since?: string;
  level?: string;
  section?: string;
  q?: string;
  cursor?: string;
  limit?: number;
};

/** One step a traced request went through, with what it decided. */
export interface TDebugTraceStage {
  name: string;
  at: string;
  data?: unknown;
}

export interface TDebugLogLine {
  at: string;
  level: string;
  message: string;
  /** Extra fields the log call carried, as compact JSON */
  meta?: string;
  /** The traced request it belongs to, when it came from one */
  traceId?: string;
  /** The request it was logged for (`request_id`), to find every line of one request */
  requestId?: string;
  /** `METHOD /path` of that request, ids replaced */
  route?: string;
  /** Stored lines: where it came from (`debug`, `problems`, `clip`, `boot`, `http`) */
  source?: string;
  /** Stored lines: the process start that wrote it */
  bootId?: string;
  version?: string;
}

export interface TDebugTraceSummary {
  id: string;
  user: { id: string; name?: string; email?: string } | null;
  conversationId?: string;
  endpoint?: string;
  model?: string;
  spec?: string;
  path?: string;
  startedAt: string;
  status?: number;
  stageCount: number;
  logCount: number;
  errorCount: number;
  warnCount: number;
}

export interface TDebugTrace extends TDebugTraceSummary {
  stages: TDebugTraceStage[];
  logs: TDebugLogLine[];
}

export type TDebugTraceListParams = {
  /** A user's name or email, or a conversation id */
  search?: string;
  /** Only traces that logged an error or a warning */
  problems?: boolean;
  limit?: number;
  offset?: number;
};

export interface TDebugTraceListResponse {
  total: number;
  limit: number;
  offset: number;
  entries: TDebugTraceSummary[];
}

export interface TDebugSystemLogResponse {
  lines: TDebugLogLine[];
  /** Lines dropped since debug mode came on, because the buffer was full */
  dropped: number;
}
