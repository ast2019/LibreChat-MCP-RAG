import type { TClipToolsConfig } from 'librechat-data-provider';
import type { RemotionWorkerLogLine } from '../probe';
import type { ClipEvent } from '../diagnostics';
import { createEffectsServiceClient } from './client';
import { getEffectsServiceTarget } from '../config';
import { RemotionServiceError } from '../client';
import { getClipEvents } from '../diagnostics';

const PROBE_TIMEOUT_MS = 5_000;
const WORKER_LOG_LIMIT = 150;
const LOG_MESSAGE_CHARS = 300;

export interface HyperframesDiagnostics {
  configured: boolean;
  /** Why the effects mode is off, in plain words; absent when it can run */
  reason?: string;
  /** Host name only: no scheme, port, path or credentials */
  urlHost?: string;
  /** Number of templates allowed by `clipTools.hyperframes.templates` */
  allowedTemplates: number;
  health?: { ok: boolean; ms: number; error?: string };
  /** Worker `/status` (queue, counters, templates, memory); absent when it could not be read */
  status?: Record<string, unknown>;
  statusError?: string;
  workerLogs: RemotionWorkerLogLine[];
  workerLogsError?: string;
  /** The api's recent clip events of the effects mode (wizard planning, render submit, jobs) */
  clipEvents: ClipEvent[];
  hints: string[];
}

function withTimeout(fetchImpl: typeof fetch): typeof fetch {
  return ((input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    fetchImpl(input, {
      ...init,
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })) as typeof fetch;
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

function errorText(error: unknown): string {
  if (error instanceof RemotionServiceError) {
    return `${error.code}${error.status ? ` (HTTP ${error.status})` : ''}: ${error.message}`;
  }
  return String((error as Error)?.message ?? error).slice(0, LOG_MESSAGE_CHARS);
}

function shortJson(value: unknown): string | undefined {
  if (value == null) {
    return undefined;
  }
  try {
    return JSON.stringify(value).slice(0, LOG_MESSAGE_CHARS);
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Events of the effects mode: its own events, and the job events that name the engine. */
const isEffectsEvent = (event: ClipEvent): boolean =>
  event.event.startsWith('effects.') || event.data.engine === 'hyperframes';

/** Why the mode is off, or undefined when it can run. */
function unconfiguredReason(
  config: Pick<TClipToolsConfig, 'hyperframes'>,
  env: Record<string, string | undefined>,
): string | undefined {
  if (!config.hyperframes.enabled) {
    return 'clipTools.hyperframes.enabled is false in the config.';
  }
  if (config.hyperframes.templates.length === 0) {
    return 'clipTools.hyperframes.templates is empty: no template is allowed.';
  }
  const url = env.HYPERFRAMES_SERVICE_URL?.trim();
  if (!url) {
    return 'HYPERFRAMES_SERVICE_URL is not set on the api service.';
  }
  if (!/^https?:\/\//.test(url)) {
    return 'HYPERFRAMES_SERVICE_URL must start with http:// or https://.';
  }
  const token = env.HYPERFRAMES_SERVICE_TOKEN?.trim() ?? '';
  if (!token) {
    return 'HYPERFRAMES_SERVICE_TOKEN is missing on the api service.';
  }
  if (token.length < 32) {
    return 'HYPERFRAMES_SERVICE_TOKEN is shorter than 32 characters on the api service.';
  }
  return undefined;
}

function computeHints(d: HyperframesDiagnostics): string[] {
  const hints: string[] = [];
  if (!d.configured) {
    hints.push(
      `The effects mode is hidden: ${d.reason ?? 'not configured'} In docker-compose.yml the token comes from SERVICE_HEX_64_HYPERFRAMES.`,
    );
    return hints;
  }
  if (d.health && !d.health.ok) {
    hints.push(
      'The effects worker did not answer /health: the hyperframes container is down, still starting, unhealthy or was OOM-killed. Check its state and restart count in Coolify.',
    );
  }
  if (d.statusError?.startsWith('unauthorized')) {
    hints.push(
      'The effects worker rejected the bearer token (401): HYPERFRAMES_SERVICE_TOKEN differs between the api and hyperframes services. Both take SERVICE_HEX_64_HYPERFRAMES.',
    );
  }
  const status = asRecord(d.status);
  const templates = Array.isArray(status.templates) ? status.templates.length : undefined;
  if (templates === 0) {
    hints.push(
      'The worker reports no templates: its template allow-list (HYPERFRAMES_TEMPLATES) excludes all of them or the image has none.',
    );
  } else if (templates != null && templates < d.allowedTemplates) {
    hints.push(
      `The config allows ${d.allowedTemplates} templates but the worker offers ${templates}: scenes using the others are refused by the worker.`,
    );
  }
  const memory = asRecord(status.memory);
  const waiting = Number(status.waiting);
  const maxQueue = Number(status.maxQueue);
  if (maxQueue > 0 && waiting >= maxQueue) {
    hints.push('The worker queue is full: new effects clips are refused with "busy".');
  }
  if (Number(memory.rssMb) > 4_000) {
    hints.push(
      `The worker uses ${Math.round(Number(memory.rssMb))} MB of memory; an OOM kill is likely. Raise HYPERFRAMES_MEMORY or lower HYPERFRAMES_MAX_CONCURRENT.`,
    );
  }
  const lastProblem = d.clipEvents.filter((e) => e.level !== 'info').slice(-1)[0];
  if (lastProblem) {
    hints.push(
      `Last effects problem on the api side: ${lastProblem.event} at ${lastProblem.at}${lastProblem.data.code ? ` (code ${lastProblem.data.code})` : ''}.`,
    );
  }
  if (d.health?.ok && hints.length === 0) {
    hints.push(
      'The effects worker answers and nothing looks wrong. Read clipEvents and workerLogs for the failing job.',
    );
  }
  return hints;
}

/**
 * Everything needed to diagnose the effects mode (HyperFrames worker) from one place: whether it
 * is configured and why not, worker health, worker status (queue, templates) and its own logs
 * (bearer token), the api's recent effects events and plain-language hints. Each probe has a 5 s
 * timeout; this never throws. Contains no secrets, no message text and no media. Callers that
 * publish it must still run strings through their masker.
 */
export async function getHyperframesDiagnostics({
  config,
  env = process.env,
  fetch: fetchImpl = fetch,
}: {
  config: Pick<TClipToolsConfig, 'hyperframes'>;
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
}): Promise<HyperframesDiagnostics> {
  const diagnostics: HyperframesDiagnostics = {
    configured: false,
    allowedTemplates: config.hyperframes.templates.length,
    workerLogs: [],
    clipEvents: [],
    hints: [],
  };
  try {
    diagnostics.clipEvents = getClipEvents().filter(isEffectsEvent);
    const reason = unconfiguredReason(config, env);
    const target = getEffectsServiceTarget(env);
    if (reason || !target) {
      diagnostics.reason = reason ?? 'The effects worker target is not usable.';
      diagnostics.hints = computeHints(diagnostics);
      return diagnostics;
    }
    diagnostics.configured = true;
    diagnostics.urlHost = hostOf(target.url);
    const client = createEffectsServiceClient(target, withTimeout(fetchImpl));

    const started = Date.now();
    try {
      await client.health();
      diagnostics.health = { ok: true, ms: Date.now() - started };
    } catch (error) {
      diagnostics.health = { ok: false, ms: Date.now() - started, error: errorText(error) };
    }

    const [status, logs] = await Promise.allSettled([
      client.status(),
      client.logs({ limit: WORKER_LOG_LIMIT, level: 'info' }),
    ]);
    if (status.status === 'fulfilled') {
      diagnostics.status = status.value;
    } else {
      diagnostics.statusError = errorText(status.reason);
    }
    if (logs.status === 'fulfilled') {
      diagnostics.workerLogs = logs.value.entries.slice(-WORKER_LOG_LIMIT).map((entry) => ({
        ...(typeof entry.id === 'number' && { id: entry.id }),
        ...(typeof entry.at === 'string' && { at: entry.at }),
        ...(typeof entry.level === 'string' && { level: entry.level }),
        ...(typeof entry.event === 'string' && { event: entry.event }),
        ...(typeof entry.jobId === 'string' && { jobId: entry.jobId }),
        ...(shortJson(entry.data) && { data: shortJson(entry.data) }),
      }));
    } else {
      diagnostics.workerLogsError = errorText(logs.reason);
    }
    diagnostics.hints = computeHints(diagnostics);
  } catch (error) {
    diagnostics.hints.push(`Hyperframes diagnostics failed: ${errorText(error)}`);
  }
  return diagnostics;
}
