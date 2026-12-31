import { DEBUG_LOG_LEVELS } from 'librechat-data-provider';
import type {
  TDebugProblem,
  TDebugSeverity,
  TDebugLogLine,
  TDebugReportSection,
  TDebugSectionStatus,
} from 'librechat-data-provider';
import type {
  DebugLogPage,
  DebugLogQuery,
  DebugLogSource,
  DebugMediaJobSummary,
} from '@librechat/data-schemas';
import type { RequestStats, RequestStatsSnapshot, ProcessMonitor, ProcessStats } from './metrics';
import type { DebugProbes, ProbeResult, ProbeRun } from './probes';
import type { DebugBootIdentity, DebugBootView } from './boot';
import type { ConfigSanityRow } from './sanity';
import type { DebugLine } from './analyze';
import type { DebugMode } from './mode';
import {
  groupErrors,
  groupMcpIssues,
  FEATURE_PATTERNS,
  collectExceptions,
  groupModelErrors,
  groupFeatureIssues,
  summarizeModelRuns,
  summarizeClipEvents,
} from './analyze';
import { checkConfigSanity } from './sanity';
import { maskShareLogText } from './redact';
import { withDebugTimeout } from './probes';

type Env = Readonly<Record<string, string | undefined>>;

/** Debug mode's tunables (`debug` in librechat.yaml); defaults reproduce the shipped behavior. */
export interface DebugSettings {
  retentionDays: number;
  maxLogLines: number;
  probeTimeoutMs: number;
  probeCacheSeconds: number;
  requiredLocalModels: string[];
}

export const DEFAULT_DEBUG_SETTINGS: DebugSettings = {
  retentionDays: 7,
  maxLogLines: 100_000,
  probeTimeoutMs: 3_000,
  probeCacheSeconds: 20,
  requiredLocalModels: ['hivegpt-local', 'hivegpt-uncensored'],
};

const clampInt = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.trunc(value)))
    : fallback;

/** `debug` from the app config, clamped to the schema's ranges, defaults for what is absent. */
export function resolveDebugSettings(raw: unknown): DebugSettings {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const models = Array.isArray(value.requiredLocalModels)
    ? value.requiredLocalModels.filter((name): name is string => typeof name === 'string' && !!name)
    : DEFAULT_DEBUG_SETTINGS.requiredLocalModels;
  return {
    retentionDays: clampInt(value.retentionDays, 1, 90, DEFAULT_DEBUG_SETTINGS.retentionDays),
    maxLogLines: clampInt(value.maxLogLines, 1_000, 2_000_000, DEFAULT_DEBUG_SETTINGS.maxLogLines),
    probeTimeoutMs: clampInt(
      value.probeTimeoutMs,
      500,
      20_000,
      DEFAULT_DEBUG_SETTINGS.probeTimeoutMs,
    ),
    probeCacheSeconds: clampInt(
      value.probeCacheSeconds,
      0,
      600,
      DEFAULT_DEBUG_SETTINGS.probeCacheSeconds,
    ),
    requiredLocalModels: models,
  };
}

/** What a share or the admin view asks for. */
export interface DebugReportParams {
  /** Lines and groups from this time on; default {@link DEFAULT_WINDOW_MS} back */
  since?: Date;
  /** This level and the more severe ones */
  levels?: string[];
  /** Only these sections (plus `problems`) */
  sections?: string[];
  q?: string;
  cursor?: string;
  limit?: number;
}

export const DEFAULT_WINDOW_MS: number = 24 * 60 * 60 * 1000;
export const DEFAULT_PAGE_LINES: number = 300;
export const MAX_PAGE_LINES: number = 1_000;
const ANALYSIS_LINES = 5_000;
export const REPORT_SECTIONS: readonly string[] = [
  'app',
  'boots',
  'dependencies',
  'errors',
  'features',
  'logs',
  'remotion',
  'hyperframes',
];

/** `30m`, `2h`, `7d` back from now, or an ISO time. */
export function parseSince(value: unknown, now: number = Date.now()): Date | undefined {
  if (typeof value !== 'string' || !value.trim()) {
    return undefined;
  }
  const relative = /^(\d{1,4})([mhd])$/i.exec(value.trim());
  if (relative) {
    const unit = { m: 60_000, h: 3_600_000, d: 86_400_000 }[
      relative[2].toLowerCase() as 'm' | 'h' | 'd'
    ];
    return new Date(now - Number(relative[1]) * unit);
  }
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : new Date(at);
}

/** Reads `?since=&level=&section=&q=&cursor=&limit=`; anything unknown is ignored. */
export function parseReportParams(
  query: Record<string, unknown> | undefined,
  now: number = Date.now(),
): DebugReportParams {
  const value = (key: string) => {
    const raw = query?.[key];
    if (Array.isArray(raw)) {
      return String(raw[0] ?? '');
    }
    return typeof raw === 'string' ? raw : undefined;
  };
  const params: DebugReportParams = {};
  const since = parseSince(value('since'), now);
  if (since) {
    params.since = since;
  }
  const level = value('level');
  const index = (DEBUG_LOG_LEVELS as readonly string[]).indexOf(level ?? '');
  if (index >= 0) {
    params.levels = DEBUG_LOG_LEVELS.slice(0, index + 1) as unknown as string[];
  }
  const sections = (value('section') ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => REPORT_SECTIONS.includes(name));
  if (sections.length) {
    params.sections = sections;
  }
  const q = value('q')?.trim();
  if (q) {
    params.q = q.slice(0, 200);
  }
  const cursor = value('cursor');
  if (cursor && /^[A-Za-z0-9_-]{8,200}$/.test(cursor)) {
    params.cursor = cursor;
  }
  const limit = Number.parseInt(value('limit') ?? '', 10);
  if (Number.isFinite(limit)) {
    params.limit = Math.min(Math.max(1, limit), MAX_PAGE_LINES);
  }
  return params;
}

/** The stored-lines methods the report reads (`DebugLog` in data-schemas). */
export interface DebugLogReader {
  queryDebugLogs(query: DebugLogQuery): Promise<DebugLogPage>;
  countDebugLogs(query: Omit<DebugLogQuery, 'limit' | 'before'>): Promise<number>;
}

export interface StudioVoiceState {
  id: string;
  status: string;
  routeA?: { state?: string; errorCode?: string };
  routeB?: { state?: string; errorCode?: string };
  updatedAt?: Date | string;
}

export interface DebugReportDeps {
  identity: DebugBootIdentity;
  debugMode: DebugMode;
  probes: DebugProbes;
  processMonitor: ProcessMonitor;
  requests: RequestStats;
  settings: () => DebugSettings;
  boots?: () => Promise<DebugBootView[]>;
  logs?: DebugLogReader;
  /** This process's lines, when the store cannot be read */
  memoryLines?: () => { debug: TDebugLogLine[]; problems: TDebugLogLine[] };
  writerStats?: () => Record<string, number>;
  mediaJobs?: (since: Date) => Promise<DebugMediaJobSummary>;
  studioVoices?: () => Promise<StudioVoiceState[]>;
  /**
   * The fields the share had before (versions, build, code bridge, attach, browser flag,
   * remotion, hyperframes, notes), built by the api's snapshot.
   */
  baseSnapshot?: () => Promise<Record<string, unknown>>;
  env?: Env;
  now?: () => number;
}

const SEVERITY_WEIGHT: Record<TDebugSeverity, number> = { critical: 4, high: 3, medium: 2, low: 1 };

/** Highest severity first, then the most frequent. */
export function rankProblems(problems: TDebugProblem[]): TDebugProblem[] {
  return [...problems].sort(
    (a, b) =>
      SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity] || (b.count ?? 0) - (a.count ?? 0),
  );
}

function sectionStatus(problems: TDebugProblem[], section: string): TDebugSectionStatus {
  const own = problems.filter((problem) => problem.section === section);
  if (own.some((problem) => problem.severity === 'critical' || problem.severity === 'high')) {
    return 'error';
  }
  return own.some((problem) => problem.severity === 'medium') ? 'warning' : 'ok';
}

const DEPENDENCY_SEVERITY: Record<string, TDebugSeverity> = {
  mongo: 'critical',
  openrouter: 'critical',
  ollama: 'high',
  rag_api: 'high',
  code_bridge: 'medium',
  browser: 'medium',
  meilisearch: 'medium',
  searxng: 'medium',
  voices: 'medium',
  piper: 'low',
  site_mcp: 'medium',
  web_search: 'high',
  payments: 'low',
};

const RESTART_HINTS: Record<'crash' | 'oom_suspected' | 'killed_unknown', string> = {
  oom_suspected:
    'The process ended close to its memory limit. Check NODE_MAX_OLD_SPACE_SIZE, the container memory limit and what ran just before (logs with the previous bootId).',
  crash: 'An uncaught exception stopped the process. Read errors.exceptions for its stack.',
  killed_unknown:
    'The process was killed without a clean shutdown (OOM killer, docker kill, host restart). Check the container events in Coolify.',
};

interface ProblemInput {
  debugEnabled: boolean;
  probes: ProbeRun | null;
  processStats: ProcessStats | null;
  requests: RequestStatsSnapshot;
  boots: DebugBootView[];
  config: ConfigSanityRow[];
  errorGroups: ReturnType<typeof groupErrors>;
  exceptions: ReturnType<typeof collectExceptions>;
  mcp: ReturnType<typeof groupMcpIssues>;
  modelErrors: ReturnType<typeof groupModelErrors>;
  billing: ReturnType<typeof groupErrors>;
  clipFailures: number;
  writer?: Record<string, number>;
  remotionOk?: boolean | null;
  hyperframesOk?: boolean | null;
  now: number;
}

/** The ranked `problems` summary from every section's findings. */
export function findProblems(input: ProblemInput): TDebugProblem[] {
  const problems: TDebugProblem[] = [];
  const add = (problem: TDebugProblem) => problems.push(problem);

  for (const probe of Object.values(input.probes?.probes ?? {})) {
    if (probe.configured && probe.ok === false) {
      const missingModels =
        probe.id === 'ollama' && (probe.error === 'missing_models' || probe.error === 'no_models');
      add({
        code: missingModels ? 'local_model_missing' : 'dependency_down',
        severity: DEPENDENCY_SEVERITY[probe.id] ?? 'medium',
        section: 'dependencies',
        title: missingModels
          ? 'A local model the specs need is not installed'
          : `${probe.id} is not healthy (${probe.error ?? 'error'})`,
        hint: probe.hints[0] ?? `${probe.id} failed its health check.`,
        where: `sections.dependencies.probes.${probe.id}`,
        params: { service: probe.id, error: probe.error ?? '' },
      });
    }
  }
  if (input.remotionOk === false) {
    add({
      code: 'dependency_down',
      severity: 'medium',
      section: 'dependencies',
      title: 'The storyboard clip worker (remotion) is not healthy',
      hint: 'Read remotion.hints first, then remotion.workerLogs.',
      where: 'remotion',
      params: { service: 'remotion', error: '' },
    });
  }
  if (input.hyperframesOk === false) {
    add({
      code: 'dependency_down',
      severity: 'medium',
      section: 'dependencies',
      title: 'The effects clip worker (hyperframes) is not healthy',
      hint: 'Read hyperframes.hints first, then hyperframes.workerLogs.',
      where: 'hyperframes',
      params: { service: 'hyperframes', error: '' },
    });
  }

  const dayAgo = input.now - 24 * 60 * 60 * 1000;
  for (const boot of input.boots) {
    if (Date.parse(boot.startedAt) < dayAgo) {
      continue;
    }
    if (
      boot.cause === 'crash' ||
      boot.cause === 'oom_suspected' ||
      boot.cause === 'killed_unknown'
    ) {
      add({
        code: `restart_${boot.cause}`,
        severity: 'high',
        section: 'boots',
        title: `The api restarted after a ${boot.cause.replace('_', ' ')} at ${boot.startedAt}`,
        hint: RESTART_HINTS[boot.cause],
        where: 'sections.boots.history',
        params: { at: boot.startedAt },
      });
    }
  }

  const stats = input.processStats;
  if (stats) {
    const heapRatio = stats.memory.heapUsedMb / Math.max(1, stats.heapLimitMb);
    const containerRatio =
      stats.container.memoryLimitMb && stats.container.memoryUsedMb
        ? stats.container.memoryUsedMb / stats.container.memoryLimitMb
        : 0;
    if (heapRatio > 0.85 || containerRatio > 0.9) {
      add({
        code: 'memory_high',
        severity: 'high',
        section: 'app',
        title: 'The api is close to its memory limit',
        hint: 'An out-of-memory restart is likely soon. Check for a leak (heap grows between reads) or raise the limit.',
        where: 'sections.app.memory',
        params: { heap: Math.round(heapRatio * 100), container: Math.round(containerRatio * 100) },
      });
    }
    if (stats.eventLoop && stats.eventLoop.p99Ms > 200) {
      add({
        code: 'event_loop_lag',
        severity: stats.eventLoop.p99Ms > 1_000 ? 'high' : 'medium',
        section: 'app',
        title: `Event loop lag p99 ${stats.eventLoop.p99Ms} ms`,
        hint: 'Something blocks the event loop (heavy JSON, sync work, a big regex): every request waits. Check errors.http.slowest for the route.',
        where: 'sections.app.eventLoop',
        params: { ms: stats.eventLoop.p99Ms },
      });
    }
  }

  const missingConfig = input.config.filter(
    (row) => row.status === 'missing' || row.status === 'partial',
  );
  if (missingConfig.length) {
    add({
      code: 'config_missing',
      severity: missingConfig.some(
        (row) => row.feature === 'core' || row.feature === 'hosted_models',
      )
        ? 'critical'
        : 'medium',
      section: 'app',
      title: `Missing environment for: ${missingConfig.map((row) => row.feature).join(', ')}`,
      hint: 'Set the missing variables on the api service in Coolify (names in sections.app.config) and redeploy.',
      where: 'sections.app.config',
      count: missingConfig.length,
      params: { features: missingConfig.map((row) => row.feature).join(', ') },
    });
  }

  if (input.exceptions.length) {
    const total = input.exceptions.reduce((sum, group) => sum + group.count, 0);
    add({
      code: 'uncaught_exception',
      severity: 'high',
      section: 'errors',
      title: `${total} uncaught exception(s) or unhandled rejection(s)`,
      hint: 'Read errors.exceptions: each group has its stack (paths kept) and a sample request id.',
      where: 'sections.errors.exceptions',
      count: total,
      lastSeen: input.exceptions[0].lastSeen,
    });
  }

  const req = input.requests;
  if (req.c5xx > 0) {
    const worst = req.routes.find((route) => route.c5xx > 0);
    add({
      code: 'http_5xx',
      severity: req.rate5xx >= 0.02 ? 'high' : 'medium',
      section: 'errors',
      title: `${req.c5xx} server errors (5xx) since this start, ${(req.rate5xx * 100).toFixed(1)}%`,
      hint: worst
        ? `Most on ${worst.route}. Search logs for its sample request id.`
        : 'Read errors.http.routes.',
      where: 'sections.errors.http',
      count: req.c5xx,
      params: { route: worst?.route ?? '', requestId: worst?.sampleErrorRequestId ?? '' },
    });
  }
  const slow = req.routes.filter((route) => (route.p95Ms ?? 0) > 10_000 && route.count >= 3);
  if (slow.length) {
    add({
      code: 'slow_route',
      severity: 'medium',
      section: 'errors',
      title: `Slow routes (p95 over 10 s): ${slow
        .map((route) => route.route)
        .slice(0, 3)
        .join(', ')}`,
      hint: 'Streaming chat is excluded. Check the dependency the route calls (dependencies latency) and errors.http.slowest.',
      where: 'sections.errors.http.slowest',
      count: slow.length,
      params: { route: slow[0].route },
    });
  }

  for (const group of input.mcp.slice(0, 5)) {
    if (group.kind === 'other' || group.kind === 'oauth_required') {
      continue;
    }
    add({
      code: group.kind === 'oauth_failed' ? 'mcp_oauth_failed' : 'mcp_connection_failed',
      severity:
        group.kind === 'oauth_failed' && group.routes.every((r) => /mcp\/tools/.test(r.route))
          ? 'low'
          : 'medium',
      section: 'features',
      title: `MCP ${group.kind.replace('_', ' ')} on ${group.server}: ${group.count} times, ${group.users} user(s)`,
      hint: group.hint,
      where: 'sections.features.mcp',
      count: group.count,
      lastSeen: group.lastSeen,
      params: { server: group.server, users: group.users },
    });
  }

  if (input.modelErrors.length) {
    const total = input.modelErrors.reduce((sum, group) => sum + group.count, 0);
    add({
      code: 'model_errors',
      severity: total >= 5 ? 'high' : 'medium',
      section: 'features',
      title: `${total} model or endpoint error(s), most on ${input.modelErrors[0].model}`,
      hint: 'Read features.models.errors: each group names the model or spec and a sample request id.',
      where: 'sections.features.models.errors',
      count: total,
      lastSeen: input.modelErrors[0].lastSeen,
      params: { model: input.modelErrors[0].model },
    });
  }

  if (input.billing.length) {
    const total = input.billing.reduce((sum, group) => sum + group.count, 0);
    add({
      code: 'billing_failures',
      severity: 'medium',
      section: 'features',
      title: `${total} billing or balance problem(s)`,
      hint: 'Read features.billing: a token_balance error is a user out of credit (expected); payment errors need a look.',
      where: 'sections.features.billing',
      count: total,
    });
  }

  if (input.clipFailures > 0) {
    add({
      code: 'clip_failures',
      severity: 'medium',
      section: 'features',
      title: `${input.clipFailures} clip job(s) failed in the window`,
      hint: 'Read features.clip.jobs.byEngine for the failure codes, then remotion or hyperframes for the worker side.',
      where: 'sections.features.clip',
      count: input.clipFailures,
    });
  }

  for (const group of input.errorGroups
    .filter((g) => g.level === 'error' && g.count >= 3)
    .slice(0, 3)) {
    add({
      code: 'error_group',
      severity: 'medium',
      section: 'errors',
      title: `Repeated error (${group.count}×): ${group.fingerprint}`,
      hint: 'Search logs with q= and the sample request id to see the request around it.',
      where: 'sections.errors.groups',
      count: group.count,
      lastSeen: group.lastSeen,
      params: { requestId: group.sampleRequestId ?? '' },
    });
  }

  if ((input.writer?.dropped ?? 0) > 0 || (input.writer?.failedWrites ?? 0) > 0) {
    add({
      code: 'debug_store_failing',
      severity: 'medium',
      section: 'app',
      title: 'Some debug lines could not be stored',
      hint: 'Mongo was slow or down for a while; lines from then are missing from this report.',
      where: 'sections.app.store',
      count: input.writer?.dropped ?? 0,
    });
  }

  if (!input.debugEnabled) {
    add({
      code: 'debug_off',
      severity: 'low',
      section: 'app',
      title: 'Debug mode is off',
      hint: 'Only warnings, errors and clip events are kept. Turn it on (level info or debug), reproduce, then open this link again.',
      where: 'debugMode',
    });
  }
  return rankProblems(problems);
}

const isoOf = (value: Date | string) => (value instanceof Date ? value.toISOString() : value);

function toLine(entry: DebugLogPage['lines'][number]): DebugLine {
  return {
    at: isoOf(entry.at),
    level: entry.level,
    message: maskShareLogText(entry.message),
    ...(entry.meta && { meta: maskShareLogText(entry.meta) }),
    ...(entry.traceId && { traceId: entry.traceId }),
    ...(entry.requestId && { requestId: entry.requestId }),
    ...(entry.route && { route: entry.route }),
    source: entry.source,
    bootId: entry.bootId,
    ...(entry.version && { version: entry.version }),
  };
}

function compactProbeSummary(diagnostics: unknown): { ok: boolean | null; ms?: number } | null {
  const value = diagnostics as { configured?: boolean; health?: { ok?: boolean; ms?: number } };
  if (!value || typeof value !== 'object') {
    return null;
  }
  if (value.configured === false) {
    return { ok: null };
  }
  return {
    ok: value.health?.ok ?? false,
    ...(value.health?.ms != null && { ms: value.health.ms }),
  };
}

async function settle<T>(work: (() => Promise<T>) | undefined, ms: number): Promise<T | null> {
  if (!work) {
    return null;
  }
  try {
    return await withDebugTimeout(work(), ms);
  } catch {
    return null;
  }
}

export interface DebugReportBuilder {
  build(params?: DebugReportParams): Promise<Record<string, unknown>>;
}

/**
 * One report of the whole system for the share link and the admin tab: app, process starts,
 * dependencies, errors, features and stored logs, each with plain-language hints, and a
 * ranked `problems` summary. Every part is read in parallel under a time limit, so a service
 * that hangs leaves its part empty and the report still answers in a few seconds.
 */
export function createDebugReportBuilder(deps: DebugReportDeps): DebugReportBuilder {
  const now = deps.now ?? Date.now;

  async function readLines(query: DebugLogQuery, ms: number): Promise<DebugLogPage | null> {
    if (!deps.logs) {
      return null;
    }
    const reader = deps.logs;
    return settle(() => reader.queryDebugLogs(query), ms);
  }

  async function build(params: DebugReportParams = {}) {
    const settings = deps.settings();
    const limitMs = settings.probeTimeoutMs * 2 + 1_500;
    const at = now();
    const since = params.since ?? new Date(at - DEFAULT_WINDOW_MS);
    const wanted = (name: string) => !params.sections || params.sections.includes(name);
    const needAnalysis = wanted('errors') || wanted('features');
    const pageLimit = params.limit ?? DEFAULT_PAGE_LINES;

    const [
      state,
      base,
      probes,
      processStats,
      boots,
      page,
      total,
      problemsPage,
      runsPage,
      clipPage,
      mediaJobs,
      voices,
    ] = await Promise.all([
      deps.debugMode.getState().catch(() => null),
      settle(deps.baseSnapshot, limitMs),
      wanted('dependencies') || !params.sections ? settle(() => deps.probes.run(), limitMs) : null,
      settle(() => deps.processMonitor.read(), 1_000),
      settle(deps.boots, limitMs),
      wanted('logs')
        ? readLines(
            {
              since,
              ...(params.levels && { levels: params.levels }),
              ...(params.q && { q: params.q }),
              ...(params.cursor && { before: params.cursor }),
              limit: pageLimit,
            },
            limitMs,
          )
        : null,
      wanted('logs') && deps.logs
        ? settle(
            () =>
              deps.logs!.countDebugLogs({
                since,
                ...(params.levels && { levels: params.levels }),
                ...(params.q && { q: params.q }),
              }),
            limitMs,
          )
        : null,
      needAnalysis
        ? readLines(
            {
              since,
              levels: ['error', 'warn'],
              ...(params.q && { q: params.q }),
              limit: ANALYSIS_LINES,
            },
            limitMs,
          )
        : null,
      wanted('features')
        ? readLines({ since, q: 'LLM call complete', limit: 2_000 }, limitMs)
        : null,
      wanted('features')
        ? readLines({ since, sources: ['clip' as DebugLogSource], limit: 1_000 }, limitMs)
        : null,
      wanted('features') && deps.mediaJobs ? settle(() => deps.mediaJobs!(since), limitMs) : null,
      wanted('features') ? settle(deps.studioVoices, limitMs) : null,
    ]);

    const notes: string[] = Array.isArray(base?.notes) ? [...(base!.notes as string[])] : [];
    const memory = deps.memoryLines?.();
    const storeRead = problemsPage != null || page != null;
    const sinceIso = since.toISOString();
    const inWindow = (line: TDebugLogLine) => line.at >= sinceIso;

    /** Stored lines when the store answered, this process's lines otherwise */
    const analysisLines: DebugLine[] = problemsPage
      ? problemsPage.lines.map(toLine)
      : [...(memory?.problems ?? []), ...(memory?.debug ?? [])]
          .filter((line) => inWindow(line) && (line.level === 'error' || line.level === 'warn'))
          .map((line) => ({ ...line, message: maskShareLogText(line.message) }));
    if (needAnalysis && !problemsPage) {
      notes.push(
        'The debug store could not be read: errors and features use this process’s lines only.',
      );
    }
    const runLines: DebugLine[] = runsPage
      ? runsPage.lines.map(toLine)
      : (memory?.debug ?? []).filter(
          (line) => inWindow(line) && /LLM call complete/.test(line.message),
        );
    const clipLines: DebugLine[] = clipPage ? clipPage.lines.map(toLine) : [];

    const requests = deps.requests.snapshot();
    const config = checkConfigSanity(deps.env ?? process.env);
    const errorGroups = groupErrors(analysisLines);
    const exceptions = collectExceptions(analysisLines);
    const mcp = groupMcpIssues(analysisLines);
    const modelErrors = groupModelErrors(analysisLines);
    const billing = groupFeatureIssues(analysisLines, FEATURE_PATTERNS.billing);
    const browserIssues = groupFeatureIssues(analysisLines, FEATURE_PATTERNS.browser);
    const authIssues = groupFeatureIssues(analysisLines, FEATURE_PATTERNS.auth);
    const runs = summarizeModelRuns(runLines);
    const clipEvents = summarizeClipEvents(clipLines);
    const clipFailures = (mediaJobs?.byEngine ?? [])
      .filter((row) => row.kind === 'clip')
      .reduce((sum, row) => sum + row.failed, 0);
    const bootViews = boots ?? [];
    const writer = deps.writerStats?.();
    const debugEnabled = state?.enabled === true;

    const problems = findProblems({
      debugEnabled,
      probes,
      processStats,
      requests,
      boots: bootViews,
      config,
      errorGroups,
      exceptions,
      mcp,
      modelErrors,
      billing,
      clipFailures,
      writer,
      remotionOk: compactProbeSummary(base?.remotion)?.ok,
      hyperframesOk: compactProbeSummary(base?.hyperframes)?.ok,
      now: at,
    });

    const sections: Record<string, TDebugReportSection> = {};
    if (wanted('app')) {
      sections.app = {
        status: sectionStatus(problems, 'app'),
        version: deps.identity.version,
        bootId: deps.identity.bootId,
        startedAt: deps.identity.startedAt.toISOString(),
        ...(processStats ?? {}),
        debugMode: state,
        store: {
          ...(writer ?? {}),
          readable: storeRead,
          retentionDays: settings.retentionDays,
          maxLogLines: settings.maxLogLines,
        },
        config: {
          ok: config.filter((row) => row.status === 'ok').map((row) => row.feature),
          off: config.filter((row) => row.status === 'off').map((row) => row.feature),
          problems: config.filter((row) => row.status === 'missing' || row.status === 'partial'),
        },
        hints: [
          'uptimeSec is this process; boots lists the starts before it and why each happened.',
          'eventLoop p99 above 200 ms means requests wait on blocked JavaScript.',
          'config lists variable names only, never values.',
        ],
      };
    }
    if (wanted('boots')) {
      const restarts = bootViews.filter((boot) => Date.parse(boot.startedAt) >= at - 86_400_000);
      sections.boots = {
        status: sectionStatus(problems, 'boots'),
        current: deps.identity.bootId,
        restartsLast24h: Math.max(0, restarts.length - 1),
        history: bootViews,
        hints: [
          'cause is read from how the start before ended: deploy (clean stop, new version), restart (clean stop, same version), crash (uncaught exception), oom_suspected (silent end near the memory limit), killed_unknown (silent end).',
          'Every log line carries bootId: lines of an earlier start are from before a restart.',
        ],
      };
    }
    if (wanted('dependencies')) {
      sections.dependencies = {
        status: sectionStatus(problems, 'dependencies'),
        checkedAt: probes?.checkedAt ?? null,
        cached: probes?.cached ?? false,
        probes: probes?.probes ?? {},
        remotion: compactProbeSummary(base?.remotion),
        hyperframes: compactProbeSummary(base?.hyperframes),
        hints: [
          'Every check runs in parallel with its own short time limit; ok=null means not configured.',
          'remotion and hyperframes have their own sections with worker logs.',
          ...Object.values(probes?.probes ?? {})
            .filter((probe: ProbeResult) => probe.ok === false)
            .flatMap((probe: ProbeResult) => probe.hints.map((hint) => `${probe.id}: ${hint}`)),
        ],
      };
    }
    if (wanted('errors')) {
      sections.errors = {
        status: sectionStatus(problems, 'errors'),
        window: { since: sinceIso },
        groups: errorGroups,
        exceptions,
        http: requests,
        hints: [
          'groups: warnings and errors by message pattern (ids and numbers replaced), with routes and a sample request id to search in logs (q=<id>).',
          'http covers this process start only; slowest excludes streaming chat.',
        ],
      };
    }
    if (wanted('features')) {
      sections.features = {
        status: sectionStatus(problems, 'features'),
        clip: { jobs: mediaJobs, events: clipEvents },
        studioVoices: voices
          ? voices.map((voice) => ({
              id: voice.id,
              status: voice.status,
              routeA: voice.routeA
                ? { state: voice.routeA.state, errorCode: voice.routeA.errorCode }
                : null,
              routeB: voice.routeB
                ? { state: voice.routeB.state, errorCode: voice.routeB.errorCode }
                : null,
              ...(voice.updatedAt && { updatedAt: isoOf(voice.updatedAt as Date | string) }),
            }))
          : null,
        mcp,
        models: { errors: modelErrors, runs },
        browser: { issues: browserIssues, service: probes?.probes.browser?.details ?? null },
        billing,
        auth: authIssues,
        hints: [
          'mcp: connection and OAuth failures by server and kind, each with its own hint.',
          'models.runs: seconds per call and output tokens per second from [agents:graph] lines, which are logged only while debug mode is on at level debug. avgTtftMs stays null until the run logs a first-token time.',
          'clip.jobs: background clip and video jobs by engine with failure codes; clip.events: the clip tool’s own events, kept with debug mode off.',
        ],
      };
    }

    let logs: Record<string, unknown> | undefined;
    if (wanted('logs')) {
      if (page) {
        const lines = page.lines.map(toLine).reverse();
        logs = {
          lines,
          total: total ?? lines.length,
          windowMinutes: Math.round((at - since.getTime()) / 60_000),
          since: sinceIso,
          sources: [...new Set(lines.map((line) => line.source).filter(Boolean))],
          stored: true,
          ...(page.nextCursor && { nextCursor: page.nextCursor }),
          bootIds: [...new Set(lines.map((line) => line.bootId).filter(Boolean))],
        };
      } else if (base?.logs) {
        logs = { ...(base.logs as Record<string, unknown>), stored: false };
        notes.push('Logs come from this process only: the debug store could not be read.');
      }
    }

    const { notes: _notes, logs: _logs, remotion, hyperframes, ...rest } = base ?? {};
    notes.push(
      'Read problems first: ranked by severity, each says which section to read next. Every section has hints.',
      'Filters: ?since=2h|7d|<ISO>, ?level=error|warn|info|debug, ?section=app,boots,dependencies,errors,features,logs,remotion,hyperframes, ?q=<text or request id>, ?limit=<lines, max 1000>, ?cursor=<logs.nextCursor> for older lines.',
    );
    return {
      ...rest,
      ...(deps.identity.version && !rest.appVersion && { appVersion: deps.identity.version }),
      bootId: deps.identity.bootId,
      debugMode: state
        ? {
            enabled: state.enabled,
            level: state.level,
            enabledUntil: state.enabledUntil,
            enabledAt: state.enabledAt ?? null,
          }
        : { enabled: false },
      filters: {
        since: sinceIso,
        ...(params.levels && { levels: params.levels }),
        ...(params.sections && { sections: params.sections }),
        ...(params.q && { q: params.q }),
        ...(params.cursor && { cursor: params.cursor }),
        limit: pageLimit,
      },
      problems,
      sections,
      ...(logs && { logs }),
      ...(wanted('remotion') && remotion !== undefined && { remotion }),
      ...(wanted('hyperframes') && hyperframes !== undefined && { hyperframes }),
      notes,
    };
  }

  return { build };
}
