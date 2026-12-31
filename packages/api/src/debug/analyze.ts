import type { TDebugLogLine } from 'librechat-data-provider';
import { normalizeRoute } from './metrics';

/** A stored or in-memory line, with the fields persistence adds. */
export type DebugLine = TDebugLogLine & {
  source?: string;
  bootId?: string;
  version?: string;
  requestId?: string;
  route?: string;
};

const MAX_FINGERPRINT = 160;

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const HEX_ID = /\b[0-9a-f]{8,}\b/gi;
const NUMBER = /\b\d+(?:\.\d+)?\b/g;
const QUOTED = /"[^"\n]{0,200}"|'[^'\n]{0,200}'/g;
const USER_TAG = /\[User: [^\]]*\]/g;

/** A message without what varies between two occurrences of the same problem. */
export function fingerprintMessage(message: string): string {
  const firstLine = (message ?? '').split('\n', 1)[0];
  return firstLine
    .replace(USER_TAG, '[User: *]')
    .replace(UUID, '<uuid>')
    .replace(HEX_ID, '<id>')
    .replace(QUOTED, '"…"')
    .replace(NUMBER, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_FINGERPRINT);
}

const parsedMeta = new WeakMap<DebugLine, Record<string, unknown>>();

/** The line's meta as an object (it is stored as compact JSON, maybe cut at its cap). */
export function metaOf(line: DebugLine): Record<string, unknown> {
  const cached = parsedMeta.get(line);
  if (cached) {
    return cached;
  }
  let meta: Record<string, unknown> = {};
  if (line.meta) {
    try {
      const value = JSON.parse(line.meta) as unknown;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        meta = value as Record<string, unknown>;
      }
    } catch {
      /* A cut JSON still names its request: read the two fields the grouping needs */
      const path = /"request_path":"([^"]+)"/.exec(line.meta);
      const method = /"request_method":"([A-Z]+)"/.exec(line.meta);
      const id = /"request_id":"([A-Za-z0-9_.:-]+)"/.exec(line.meta);
      meta = {
        ...(path && { request_path: path[1] }),
        ...(method && { request_method: method[1] }),
        ...(id && { request_id: id[1] }),
      };
    }
  }
  parsedMeta.set(line, meta);
  return meta;
}

const str = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

export function lineRoute(line: DebugLine): string | undefined {
  if (line.route) {
    return line.route;
  }
  const meta = metaOf(line);
  const path = str(meta.request_path);
  if (!path) {
    return undefined;
  }
  const method = str(meta.request_method);
  return `${method ? `${method} ` : ''}${normalizeRoute(path)}`;
}

export function lineRequestId(line: DebugLine): string | undefined {
  if (line.requestId) {
    return line.requestId;
  }
  const meta = metaOf(line);
  return str(meta.request_id) ?? str(meta.requestId);
}

/** The stack frames an error line carries (its message holds them after the first line). */
export function extractStack(message: string, maxFrames = 12): string[] {
  return message
    .split('\n')
    .slice(1)
    .map((frame) => frame.trim())
    .filter((frame) => frame.startsWith('at '))
    .slice(0, maxFrames);
}

const countInto = (map: Map<string, number>, key: string | undefined) => {
  if (key) {
    map.set(key, (map.get(key) ?? 0) + 1);
  }
};

const top = (map: Map<string, number>, n = 3) =>
  [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([key, count]) => ({ key, count }));

export interface ErrorGroup {
  fingerprint: string;
  level: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  routes: Array<{ route: string; count: number }>;
  sampleRequestId?: string;
  sampleMessage: string;
  stack?: string[];
  /** Process starts it appeared in */
  boots: number;
}

/** Warnings and errors grouped by message pattern, errors first, then by count. */
export function groupErrors(lines: DebugLine[], limit = 30): ErrorGroup[] {
  const groups = new Map<
    string,
    ErrorGroup & { routeCounts: Map<string, number>; bootIds: Set<string> }
  >();
  for (const line of lines) {
    if (line.level !== 'error' && line.level !== 'warn') {
      continue;
    }
    const fingerprint = fingerprintMessage(line.message);
    const key = `${line.level}|${fingerprint}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        fingerprint,
        level: line.level,
        count: 0,
        firstSeen: line.at,
        lastSeen: line.at,
        routes: [],
        sampleMessage: line.message.split('\n', 1)[0].slice(0, 300),
        boots: 0,
        routeCounts: new Map(),
        bootIds: new Set(),
      };
      groups.set(key, group);
    }
    group.count += 1;
    if (line.at < group.firstSeen) {
      group.firstSeen = line.at;
    }
    if (line.at >= group.lastSeen) {
      group.lastSeen = line.at;
      group.sampleRequestId = lineRequestId(line) ?? group.sampleRequestId;
    }
    countInto(group.routeCounts, lineRoute(line));
    if (line.bootId) {
      group.bootIds.add(line.bootId);
    }
    if (!group.stack && line.level === 'error') {
      const stack = extractStack(line.message);
      if (stack.length) {
        group.stack = stack;
      }
    }
  }
  return [...groups.values()]
    .map(({ routeCounts, bootIds, ...group }) => ({
      ...group,
      routes: top(routeCounts).map(({ key, count }) => ({ route: key, count })),
      boots: bootIds.size,
    }))
    .sort((a, b) => Number(b.level === 'error') - Number(a.level === 'error') || b.count - a.count)
    .slice(0, limit);
}

const EXCEPTION = /uncaught|unhandled promise rejection|unhandledrejection|uncaughtexception/i;

/** Uncaught exceptions and unhandled rejections, grouped, with their stacks. */
export function collectExceptions(lines: DebugLine[], limit = 10): ErrorGroup[] {
  return groupErrors(
    lines.filter((line) => line.level === 'error' && EXCEPTION.test(line.message)),
    limit,
  );
}

export type McpIssueKind =
  | 'oauth_failed'
  | 'oauth_required'
  | 'connection_failed'
  | 'fetch_tools_failed'
  | 'other';

export interface McpIssueGroup {
  server: string;
  kind: McpIssueKind;
  count: number;
  /** Distinct users it happened for (their ids are not listed) */
  users: number;
  routes: Array<{ route: string; count: number }>;
  firstSeen: string;
  lastSeen: string;
  sampleRequestId?: string;
  hint: string;
}

const MCP_HINTS: Record<McpIssueKind, string> = {
  oauth_failed:
    'A user-level MCP server answered 401 and asked for OAuth, and nobody completed the sign-in in time, so the connection was dropped. On GET /api/mcp/tools this is the tools listing trying servers the user added but never connected (or whose token expired or was revoked): noisy, but harmless for chat. Fix: the user reconnects the server in the MCP panel; if every user sees it, check the server URL and its OAuth client settings, or make it lazy so the listing does not connect it.',
  oauth_required:
    'The server wants OAuth for this user. Normal right after adding it; repeated lines mean the sign-in is never finished or the token keeps being rejected.',
  connection_failed:
    'The connection to the MCP server failed (after an auth failure, a timeout or a refused connection). Read the lines just before it with the same requestId; if the server is internal (sitemcp), check its health in dependencies.',
  fetch_tools_failed:
    'The server connected but listing its tools failed. Check the server version and its logs; a 401 here means its token expired.',
  other: 'Other MCP warnings and errors; read sampleRequestId in logs.',
};

function mcpKind(message: string): McpIssueKind | null {
  if (!message.startsWith('[MCP]')) {
    return null;
  }
  if (/OAuth handling failed/i.test(message)) {
    return 'oauth_failed';
  }
  if (/OAuth authentication (required|error detected)/i.test(message)) {
    return 'oauth_required';
  }
  if (/Connection failed/i.test(message)) {
    return 'connection_failed';
  }
  if (/Failed to fetch tools/i.test(message)) {
    return 'fetch_tools_failed';
  }
  return 'other';
}

/** `[MCP][User: x][name]` or `[MCP][name]`: the bracket that is not the user's. */
function mcpServer(line: DebugLine): string {
  const meta = metaOf(line);
  const named = str(meta.serverName) ?? str(meta.server);
  if (named) {
    return named.slice(0, 80);
  }
  const tags = [...line.message.matchAll(/\[([^\]]{1,80})\]/g)].map((match) => match[1]);
  const server = tags.slice(1).find((tag) => !tag.startsWith('User:'));
  return server ?? 'unknown';
}

/** MCP connection and OAuth problems by server and kind, with a hint for each. */
export function groupMcpIssues(lines: DebugLine[]): McpIssueGroup[] {
  const groups = new Map<
    string,
    McpIssueGroup & { userSet: Set<string>; routeCounts: Map<string, number> }
  >();
  for (const line of lines) {
    if (line.level !== 'error' && line.level !== 'warn') {
      continue;
    }
    const kind = mcpKind(line.message);
    if (!kind) {
      continue;
    }
    const server = mcpServer(line);
    const key = `${server}|${kind}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        server,
        kind,
        count: 0,
        users: 0,
        routes: [],
        firstSeen: line.at,
        lastSeen: line.at,
        hint: MCP_HINTS[kind],
        userSet: new Set(),
        routeCounts: new Map(),
      };
      groups.set(key, group);
    }
    group.count += 1;
    group.firstSeen = line.at < group.firstSeen ? line.at : group.firstSeen;
    if (line.at >= group.lastSeen) {
      group.lastSeen = line.at;
      group.sampleRequestId = lineRequestId(line) ?? group.sampleRequestId;
    }
    const user = /\[User: ([^\]]+)\]/.exec(line.message)?.[1] ?? str(metaOf(line).userId);
    if (user) {
      group.userSet.add(user);
    }
    countInto(group.routeCounts, lineRoute(line));
  }
  return [...groups.values()]
    .map(({ userSet, routeCounts, ...group }) => ({
      ...group,
      users: userSet.size,
      routes: top(routeCounts).map(({ key, count }) => ({ route: key, count })),
    }))
    .sort((a, b) => b.count - a.count);
}

export interface ModelErrorGroup {
  model: string;
  endpoint?: string;
  fingerprint: string;
  count: number;
  lastSeen: string;
  sampleRequestId?: string;
}

const MODEL_ERROR =
  /LLM|provider|openrouter|ollama|model|completion|stream|rate.?limit|context length|\b(?:4\d\d|5\d\d)\b/i;

/** Errors of chat requests by model or spec, from the lines' request meta. */
export function groupModelErrors(lines: DebugLine[], limit = 20): ModelErrorGroup[] {
  const groups = new Map<string, ModelErrorGroup>();
  for (const line of lines) {
    if (line.level !== 'error') {
      continue;
    }
    const meta = metaOf(line);
    const model = str(meta.spec) ?? str(meta.model) ?? str(meta.agentId) ?? str(meta.modelName);
    const route = lineRoute(line) ?? '';
    const isChat = /\/api\/agents/.test(route);
    if (!model && !(isChat && MODEL_ERROR.test(line.message))) {
      continue;
    }
    const fingerprint = fingerprintMessage(line.message);
    const name = (model ?? 'unknown').slice(0, 120);
    const key = `${name}|${fingerprint}`;
    const group = groups.get(key) ?? {
      model: name,
      ...(str(meta.endpoint) && { endpoint: str(meta.endpoint) }),
      fingerprint,
      count: 0,
      lastSeen: line.at,
    };
    group.count += 1;
    if (line.at >= group.lastSeen) {
      group.lastSeen = line.at;
      group.sampleRequestId = lineRequestId(line) ?? group.sampleRequestId;
    }
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

export interface ModelRunStats {
  model: string;
  provider?: string;
  local: boolean;
  runs: number;
  avgSeconds: number | null;
  p95Seconds: number | null;
  avgOutputTokens: number | null;
  avgTokensPerSecond: number | null;
  /** Time to first token, when the run logged it; null when no run did */
  avgTtftMs: number | null;
}

const LOCAL = /ollama|hivegpt-local|hivegpt-uncensored|gemma|qwen|llama/i;
const num = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/**
 * Speed of model calls, from `[agents:graph] LLM call complete` lines (logged at debug level
 * while debug mode is on): seconds per call and output tokens per second, local models flagged.
 */
export function summarizeModelRuns(lines: DebugLine[]): ModelRunStats[] {
  const byModel = new Map<
    string,
    { provider?: string; seconds: number[]; tokens: number[]; tps: number[]; ttft: number[] }
  >();
  for (const line of lines) {
    if (!/LLM call complete/.test(line.message)) {
      continue;
    }
    const meta = metaOf(line);
    const seconds =
      num(meta.elapsedSeconds) ?? Number(/\(([\d.]+)s\)/.exec(line.message)?.[1] ?? NaN);
    const model = str(meta.model) ?? str(meta.agentId) ?? 'unknown';
    const provider = str(meta.provider);
    const entry = byModel.get(model) ?? { provider, seconds: [], tokens: [], tps: [], ttft: [] };
    if (Number.isFinite(seconds)) {
      entry.seconds.push(seconds);
    }
    const output = num(meta.output_tokens);
    if (output != null) {
      entry.tokens.push(output);
      if (Number.isFinite(seconds) && seconds > 0) {
        entry.tps.push(output / seconds);
      }
    }
    const ttft = num(meta.ttftMs) ?? num(meta.timeToFirstTokenMs) ?? num(meta.firstTokenMs);
    if (ttft != null) {
      entry.ttft.push(ttft);
    }
    byModel.set(model, entry);
  }
  const avg = (values: number[]) =>
    values.length
      ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10
      : null;
  return [...byModel.entries()]
    .map(([model, entry]) => {
      const sorted = [...entry.seconds].sort((a, b) => a - b);
      const p95 = sorted.length ? sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] : null;
      return {
        model: model.slice(0, 160),
        ...(entry.provider && { provider: entry.provider }),
        local: entry.provider === 'ollama' || LOCAL.test(model),
        runs: Math.max(entry.seconds.length, entry.tokens.length),
        avgSeconds: avg(entry.seconds),
        p95Seconds: p95 == null ? null : Math.round(p95 * 10) / 10,
        avgOutputTokens: avg(entry.tokens),
        avgTokensPerSecond: avg(entry.tps),
        avgTtftMs: avg(entry.ttft),
      };
    })
    .sort((a, b) => Number(b.local) - Number(a.local) || b.runs - a.runs);
}

const BILLING =
  /token_balance|\[Balance|insufficient|payment|zarinpal|idpay|timePack|billing|credit/i;
const BROWSER = /^\[browser\]/i;
const AUTH = /\[Login\]|Login failed|Password does not match|\[OpenID|passkey|\[phone\]|otp/i;

/** Warnings and errors of one feature, grouped by pattern. */
export function groupFeatureIssues(lines: DebugLine[], pattern: RegExp, limit = 10): ErrorGroup[] {
  return groupErrors(
    lines.filter((line) => pattern.test(line.message)),
    limit,
  );
}

export const FEATURE_PATTERNS: Readonly<Record<'billing' | 'browser' | 'auth', RegExp>> = {
  billing: BILLING,
  browser: BROWSER,
  auth: AUTH,
};

export interface ClipEventSummary {
  event: string;
  level: string;
  engine?: string;
  code?: string;
  count: number;
  lastSeen: string;
  sampleJobId?: string;
}

/** Stored clip tool events (source `clip`) by event, engine and failure code. */
export function summarizeClipEvents(lines: DebugLine[], limit = 30): ClipEventSummary[] {
  const groups = new Map<string, ClipEventSummary>();
  for (const line of lines) {
    if (line.source !== 'clip') {
      continue;
    }
    const meta = metaOf(line);
    const engine = str(meta.engine) ?? str(meta.provider) ?? str(meta.mode);
    const code = str(meta.code) ?? str(meta.errorCode) ?? str(meta.reason);
    const key = `${line.message}|${line.level}|${engine ?? ''}|${code ?? ''}`;
    const group = groups.get(key) ?? {
      event: line.message.slice(0, 60),
      level: line.level,
      ...(engine && { engine }),
      ...(code && { code: code.slice(0, 80) }),
      count: 0,
      lastSeen: line.at,
    };
    group.count += 1;
    if (line.at >= group.lastSeen) {
      group.lastSeen = line.at;
      const jobId = str(meta.jobId);
      if (jobId) {
        group.sampleJobId = jobId.slice(0, 40);
      }
    }
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort(
      (a, b) =>
        Number(b.level === 'error') - Number(a.level === 'error') ||
        Number(b.level === 'warn') - Number(a.level === 'warn') ||
        b.count - a.count,
    )
    .slice(0, limit);
}
