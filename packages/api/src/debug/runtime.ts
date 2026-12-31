import { logger } from '@librechat/data-schemas';
import type { DebugLogEntry, DebugLogSource } from '@librechat/data-schemas';
import type { TDebugLogLine } from 'librechat-data-provider';
import type { DebugLogReader, DebugReportDeps, DebugSettings } from './report';
import type { DebugSettingMethods, DebugLogSink } from './persist';
import type { DebugShareMethods, DebugShareStore } from './share';
import type { DebugBootMethods, DebugBootTracker } from './boot';
import type { BrowserStatusLike, DebugProbes } from './probes';
import type { DebugRequestMiddleware } from './metrics';
import type { ClipEvent } from '~/clip/diagnostics';
import type { DebugMode } from './mode';
import { createDebugRequestMiddleware, createProcessMonitor, createRequestStats } from './metrics';
import { createDebugShareHandlers, createPersistentDebugShareStore } from './share';
import { createDebugLogWriter, createPersistentDebugModeStore } from './persist';
import { createDebugReportBuilder, DEFAULT_DEBUG_SETTINGS } from './report';
import { createDebugBootTracker, createDebugBootIdentity } from './boot';
import { createDebugProbes, withDebugTimeout } from './probes';
import { fingerprintMessage } from './analyze';
import { maskShareLogText } from './redact';
import { createDebugMode } from './mode';

const STORED_CHARS = 4_000;
const HEARTBEAT_MS = 60_000;
const CRASH_FLUSH_MS = 1_500;

/** Everything debug mode needs from the database (data-schemas methods). */
export type DebugRuntimeDb = DebugSettingMethods &
  DebugLogSink &
  DebugLogReader &
  DebugShareMethods &
  DebugBootMethods;

export interface DebugRuntimeDeps {
  db: DebugRuntimeDb;
  version?: string;
  /** `debug` from the config, resolved; read on every use */
  settings?: () => DebugSettings;
  /** `serviceStatus.ollamaUrl` from the config */
  ollamaUrl?: () => string | undefined;
  pingMongo?: () => Promise<unknown>;
  browserStatus?: (() => Promise<BrowserStatusLike>) | null;
  mediaJobs?: DebugReportDeps['mediaJobs'];
  studioVoices?: DebugReportDeps['studioVoices'];
  baseSnapshot?: DebugReportDeps['baseSnapshot'];
  /** This process's in-memory lines, for when the store cannot be read */
  memoryLines?: () => { debug: TDebugLogLine[]; problems: TDebugLogLine[] };
  publicBaseUrl?: () => string | undefined;
  seal?: (code: string) => string;
  open?: (sealed: string) => string;
  env?: Readonly<Record<string, string | undefined>>;
}

export interface DebugRuntime {
  debugMode: DebugMode;
  identity: ReturnType<typeof createDebugBootIdentity>;
  tracker: DebugBootTracker;
  probes: DebugProbes;
  shareStore: DebugShareStore;
  shares: ReturnType<typeof createDebugShareHandlers>;
  report: ReturnType<typeof createDebugReportBuilder>;
  requestMiddleware: DebugRequestMiddleware;
  /** For the capture transport: stores a kept line */
  persistLine(line: TDebugLogLine, source: 'debug' | 'problems'): void;
  /** For `setClipEventSink`: stores a clip event */
  persistClipEvent(event: ClipEvent): void;
  writerStats(): Record<string, number>;
  /** Writes the queued lines now */
  flushStore(): Promise<void>;
  /** Records this start (one read, one write); never awaited on the startup path */
  startBoot(): Promise<void>;
  /** Writes the clean end and the queued lines (shutdown) */
  shutdown(): Promise<void>;
  /** Writes the crash and the queued lines, within a short limit (before `process.exit`) */
  recordCrash(error: unknown): Promise<void>;
  /** Ends the share links of a debug session (debug mode turned off) */
  endSessionShares(): Promise<number>;
}

/**
 * Debug mode for one api process: the switch and share links in Mongo, a batched writer for
 * log lines, problems and clip events (with this process start's id on each), boot history,
 * request and process stats, dependency probes and the report the share link returns.
 * Nothing here blocks a request: writes are queued, probes run on a report read only.
 */
export function createDebugRuntime(deps: DebugRuntimeDeps): DebugRuntime {
  const settings = deps.settings ?? (() => DEFAULT_DEBUG_SETTINGS);
  const identity = createDebugBootIdentity(deps.version);
  const debugMode = createDebugMode({ store: createPersistentDebugModeStore(deps.db) });
  const writer = createDebugLogWriter({
    sink: deps.db,
    settings,
    onError: (error) =>
      logger.warn('[debug/store] Could not store debug lines', {
        error: (error as Error)?.message,
      }),
  });
  const processMonitor = createProcessMonitor();
  const requests = createRequestStats();
  const tracker = createDebugBootTracker({ db: deps.db, identity });
  const shareStore = createPersistentDebugShareStore(deps.db);

  const entry = (
    fields: Omit<DebugLogEntry, 'bootId' | 'version' | 'source' | 'at'> & {
      at?: Date;
      source: DebugLogSource;
    },
  ): DebugLogEntry => ({
    ...fields,
    at: fields.at ?? new Date(),
    message: maskShareLogText(fields.message, STORED_CHARS),
    ...(fields.meta && { meta: maskShareLogText(fields.meta, STORED_CHARS) }),
    bootId: identity.bootId,
    ...(identity.version && { version: identity.version }),
  });

  function persistLine(line: TDebugLogLine, source: 'debug' | 'problems') {
    const at = new Date(line.at);
    writer.push(
      entry({
        at: Number.isNaN(at.getTime()) ? new Date() : at,
        level: line.level,
        source,
        message: line.message,
        ...(line.meta && { meta: line.meta }),
        ...(line.traceId && { traceId: line.traceId }),
        ...(line.requestId && { requestId: line.requestId }),
        ...(line.route && { route: line.route }),
      }),
    );
  }

  function persistClipEvent(event: ClipEvent) {
    let meta: string | undefined;
    try {
      meta = JSON.stringify(event.data);
    } catch {
      meta = undefined;
    }
    writer.push(
      entry({
        at: new Date(event.at),
        level: event.level,
        source: 'clip',
        message: event.event,
        ...(meta && meta !== '{}' && { meta }),
      }),
    );
  }

  const requestMiddleware = createDebugRequestMiddleware({
    stats: requests,
    onServerError: (sample) =>
      writer.push(
        entry({
          level: 'error',
          source: 'http',
          message: `HTTP ${sample.status} ${sample.method} ${sample.route} in ${Math.round(sample.ms)} ms`,
          route: `${sample.method} ${sample.route}`,
          ...(sample.requestId && { requestId: sample.requestId }),
        }),
      ),
  });

  const probes = createDebugProbes({
    env: deps.env,
    timeoutMs: () => settings().probeTimeoutMs,
    cacheMs: () => settings().probeCacheSeconds * 1_000,
    pingMongo: deps.pingMongo,
    browserStatus: deps.browserStatus ?? null,
    ollamaUrl: deps.ollamaUrl,
    requiredLocalModels: () => settings().requiredLocalModels,
  });

  /** The legacy snapshot reads probes too; reuse it for the probe cache's time */
  let baseCache: { at: number; value: Record<string, unknown> } | null = null;
  let baseInFlight: Promise<Record<string, unknown>> | null = null;
  const baseSnapshot = deps.baseSnapshot
    ? async () => {
        const ttl = settings().probeCacheSeconds * 1_000;
        if (baseCache && Date.now() - baseCache.at < ttl) {
          return baseCache.value;
        }
        baseInFlight ??= deps.baseSnapshot!()
          .then((value) => {
            baseCache = { at: Date.now(), value };
            return value;
          })
          .finally(() => {
            baseInFlight = null;
          });
        return baseInFlight;
      }
    : undefined;

  const report = createDebugReportBuilder({
    identity,
    debugMode,
    probes,
    processMonitor,
    requests,
    settings,
    boots: () => tracker.history(20),
    logs: deps.db,
    memoryLines: deps.memoryLines,
    writerStats: () => writer.stats(),
    mediaJobs: deps.mediaJobs,
    studioVoices: deps.studioVoices,
    baseSnapshot,
    env: deps.env,
  });

  const endSessionShares = () => shareStore.revokeAll('session', 'debug_off');

  const shares = createDebugShareHandlers({
    store: shareStore,
    buildSnapshot: (params) => report.build(params),
    publicBaseUrl: deps.publicBaseUrl,
    isDebugOn: async () => (await debugMode.getState()).enabled,
    seal: deps.seal,
    open: deps.open,
  });

  /* A timed window that runs out ends its links too, on whichever replica reads it first */
  let wasOn = false;
  debugMode.onChange((state) => {
    if (wasOn && !state.enabled) {
      void endSessionShares().catch(() => undefined);
    }
    wasOn = state.enabled;
  });

  let heartbeat: NodeJS.Timeout | null = null;

  async function startBoot() {
    try {
      const views = await tracker.start(processMonitor.memory());
      const previous = views[1];
      writer.push(
        entry({
          level: 'info',
          source: 'boot',
          message: `Process started: version ${identity.version ?? 'unknown'}, node ${identity.node}${
            previous ? `, after ${views[0].cause} (previous start ${previous.bootId})` : ''
          }`,
        }),
      );
    } catch (error) {
      logger.warn('[debug/store] Could not record this process start', {
        error: (error as Error)?.message,
      });
    }
    heartbeat = setInterval(() => {
      if (!debugMode.isActiveNow()) {
        return;
      }
      void processMonitor
        .read()
        .then(() =>
          tracker.heartbeat(processMonitor.memory(), JSON.stringify(requests.snapshot(10))),
        )
        .catch(() => undefined);
    }, HEARTBEAT_MS);
    heartbeat.unref?.();
  }

  async function shutdown() {
    if (heartbeat) {
      clearInterval(heartbeat);
    }
    writer.push(
      entry({ level: 'info', source: 'boot', message: 'Process stopping (clean shutdown)' }),
    );
    await Promise.allSettled([tracker.end('shutdown', 'signal'), writer.close()]);
  }

  async function recordCrash(error: unknown) {
    const message = maskShareLogText(String((error as Error)?.message ?? error), 300);
    writer.push(
      entry({
        level: 'error',
        source: 'boot',
        message: `Process crashing: ${message}\n${String((error as Error)?.stack ?? '')
          .split('\n')
          .slice(1, 13)
          .join('\n')}`,
      }),
    );
    await withDebugTimeout(
      Promise.allSettled([tracker.end('crash', fingerprintMessage(message)), writer.flush()]),
      CRASH_FLUSH_MS,
    ).catch(() => undefined);
  }

  return {
    debugMode,
    identity,
    tracker,
    probes,
    shareStore,
    shares,
    report,
    requestMiddleware,
    persistLine,
    persistClipEvent,
    writerStats: () => writer.stats(),
    flushStore: () => writer.flush(),
    startBoot,
    shutdown,
    recordCrash,
    endSessionShares,
  };
}
