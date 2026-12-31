import winston from 'winston';
import { DEBUG_LOG_LEVELS } from 'librechat-data-provider';
import { baseLogFormat, logger } from '@librechat/data-schemas';
import type { TDebugLogLevel, TDebugLogLine, TDebugModeState } from 'librechat-data-provider';
import type TransportStream from 'winston-transport';
import type { DebugMode } from './mode';
import { getDebugRecorder } from './recorder';
import { normalizeRoute } from './metrics';

const MESSAGE_CHARS = 2_000;
const META_CHARS = 2_000;
/** Lines this process keeps for «لاگ سرور»; older lines fall off */
export const SYSTEM_LOG_CAPACITY = 1_000;
/** Warnings and errors this process keeps even while debug mode is off */
export const PROBLEM_LOG_CAPACITY = 300;
const PROBLEM_RANK = 1;
const SKIPPED_KEYS = new Set(['level', 'message', 'timestamp', 'splat', 'stack']);
/** Meta keys that may carry what a user wrote: never kept, whatever their value */
const CONTENT_KEYS =
  /^(text|content|prompt|messages?|input|query|body|title|instructions|system|systemPrompt|transcript|completion|output|delta)$/i;
/** Lines that dump the whole config (`Custom config file loaded:` and its JSON) */
const CONFIG_DUMP = /^(Custom config( file loaded)?:|\[ensureBaseConfig\])/;
/** A message that is itself a big JSON document (a config or payload dump) */
const JSON_DUMP_CHARS = 400;
/** Lines the debug store writes about itself: capturing them could loop */
const SELF_PREFIX = '[debug/store]';
/** Lines held until the switch is first read after a start, so boot lines are not lost */
const PENDING_CAPACITY = 500;

const rank = (level: string) => {
  const index = (DEBUG_LOG_LEVELS as readonly string[]).indexOf(level);
  return index === -1 ? DEBUG_LOG_LEVELS.length : index;
};

/** Recent log lines of this process, newest last; filled only while debug mode is on. */
export class SystemLogBuffer {
  private lines: TDebugLogLine[] = [];
  private dropped = 0;

  constructor(private readonly capacity: number = SYSTEM_LOG_CAPACITY) {}

  push(line: TDebugLogLine): void {
    this.lines.push(line);
    if (this.lines.length > this.capacity) {
      this.lines.splice(0, this.lines.length - this.capacity);
      this.dropped += 1;
    }
  }

  snapshot(): { lines: TDebugLogLine[]; dropped: number } {
    return { lines: [...this.lines], dropped: this.dropped };
  }

  get size(): number {
    return this.lines.length;
  }

  clear(): void {
    this.lines = [];
    this.dropped = 0;
  }
}

/** The redacted, size-capped line a winston `info` becomes. */
export function toDebugLogLine(info: winston.Logform.TransformableInfo): TDebugLogLine {
  const formatted = (baseLogFormat.transform(Object.assign({}, info), {}) ||
    info) as winston.Logform.TransformableInfo;
  const level = String(formatted.level ?? info.level);
  let message =
    typeof formatted.message === 'string' ? formatted.message : JSON.stringify(formatted.message);
  if (typeof formatted.stack === 'string' && level === 'error') {
    message = `${message}\n${formatted.stack}`;
  }
  const trimmed = (message ?? '').trimStart();
  if ((trimmed.startsWith('{') || trimmed.startsWith('[')) && trimmed.length > JSON_DUMP_CHARS) {
    message = `[JSON omitted: ${trimmed.length} chars]`;
  }
  const dump = CONFIG_DUMP.test(message ?? '');
  const meta: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(formatted)) {
    if (SKIPPED_KEYS.has(key) || value === undefined) {
      continue;
    }
    meta[key] = CONTENT_KEYS.test(key) ? '[omitted]' : value;
  }
  const requestId = [meta.request_id, meta.requestId].find(
    (value): value is string => typeof value === 'string' && value !== '',
  );
  const route =
    typeof meta.request_path === 'string'
      ? `${typeof meta.request_method === 'string' ? `${meta.request_method} ` : ''}${normalizeRoute(meta.request_path)}`
      : undefined;
  let metaJson: string | undefined;
  if (dump) {
    metaJson = undefined;
  } else if (Object.keys(meta).length > 0) {
    try {
      metaJson = JSON.stringify(meta).slice(0, META_CHARS);
    } catch {
      metaJson = '[unserializable]';
    }
  }
  return {
    at: typeof formatted.timestamp === 'string' ? formatted.timestamp : new Date().toISOString(),
    level,
    message: (message ?? '').slice(0, MESSAGE_CHARS),
    ...(metaJson && { meta: metaJson }),
    ...(requestId && { requestId: requestId.slice(0, 100) }),
    ...(route && { route }),
  };
}

/** Where a captured line goes to be stored; `source` says why it was kept. */
export type DebugLinePersist = (line: TDebugLogLine, source: 'debug' | 'problems') => void;

/**
 * A winston transport that, while debug mode is on, copies each line at or above the chosen
 * level into the current request's trace and into this process's recent lines. Warnings and
 * errors also go to `problems` at all times, so a failure (a refused sign-in, a crash) can be
 * read after the fact without debug mode having been on. Lines pass the same redaction as the
 * log files. The class is built on first use: winston's typings name its base `transport` while
 * the runtime calls it `Transport`, and some test setups replace winston.
 */
export function createDebugCaptureTransport(
  debugMode: DebugMode,
  buffer: SystemLogBuffer,
  problems?: SystemLogBuffer,
  persist?: DebugLinePersist,
): TransportStream & { releasePending(): void } {
  const Base = (winston as unknown as { Transport: typeof TransportStream }).Transport;
  /** Lines logged before the switch was first read, with their rank */
  let pending: Array<{ line: TDebugLogLine; rank: number }> | null = [];

  const keep = (line: TDebugLogLine, level: number, active: boolean) => {
    const problem = level <= PROBLEM_RANK;
    if (!active) {
      if (problem) {
        problems?.push(line);
        persist?.(line, 'problems');
      }
      return;
    }
    buffer.push(line);
    if (problem) {
      problems?.push(line);
    }
    persist?.(line, problem ? 'problems' : 'debug');
  };

  /** Once the switch is known: what the start logged is kept by the same rules as later lines */
  const releasePending = () => {
    if (!pending) {
      return;
    }
    const held = pending;
    pending = null;
    const active = debugMode.isActiveNow();
    const wanted = rank(debugMode.levelNow());
    for (const { line, rank: level } of held) {
      keep(line, level, active && level <= wanted);
    }
  };

  class DebugCaptureTransport extends Base {
    constructor() {
      super({ level: 'silly' });
    }

    override log(info: winston.Logform.TransformableInfo, next: () => void): void {
      try {
        const level = rank(String(info.level));
        if (typeof info.message === 'string' && info.message.startsWith(SELF_PREFIX)) {
          next();
          return;
        }
        /* Warnings and errors are kept either way; only quieter lines wait for the switch */
        if (pending && level > PROBLEM_RANK && !debugMode.isKnown()) {
          if (pending.length < PENDING_CAPACITY) {
            pending.push({ line: toDebugLogLine(info), rank: level });
          }
          next();
          return;
        }
        if (pending && debugMode.isKnown()) {
          releasePending();
        }
        const active = debugMode.isActiveNow() && level <= rank(debugMode.levelNow());
        if (!active && level > PROBLEM_RANK) {
          next();
          return;
        }
        const line = toDebugLogLine(info);
        if (active) {
          const recorder = getDebugRecorder();
          if (recorder) {
            recorder.log({
              at: new Date(line.at),
              level: line.level,
              message: line.message,
              ...(line.meta && { meta: line.meta }),
            });
            line.traceId = recorder.traceId;
          }
        }
        keep(line, level, active);
      } catch {
        /* A capture failure must never break logging */
      }
      next();
    }
  }

  return Object.assign(new DebugCaptureTransport(), { releasePending });
}

/**
 * Makes the logger let through the chosen level while debug mode is on (production logs at
 * `warn`), and restores its own level when it goes off. Each transport keeps its own level:
 * the error file stays at `error` and the console at its level (`info` by default), so the
 * console shows info lines during the window and only this capture sees debug lines.
 */
export function followDebugLevel(
  target: { level: string } = logger,
): (state: TDebugModeState) => void {
  const original = target.level;
  return (state: TDebugModeState) => {
    const wanted: TDebugLogLevel | null = state.enabled ? state.level : null;
    target.level = wanted && rank(wanted) > rank(original) ? wanted : original;
  };
}

export interface DebugCapture {
  buffer: SystemLogBuffer;
  /** Warnings and errors of this process, kept whether or not debug mode is on */
  problems: SystemLogBuffer;
}

let installed: DebugCapture | null = null;

/**
 * Adds the capture transport once per process and keeps the switch fresh on every replica.
 * `persist` receives each kept line (redacted already) for the debug store.
 */
export function installDebugCapture(
  debugMode: DebugMode,
  refreshMs: number = 15_000,
  options: { persist?: DebugLinePersist } = {},
): DebugCapture {
  if (installed) {
    return installed;
  }
  const buffer = new SystemLogBuffer();
  const problems = new SystemLogBuffer(PROBLEM_LOG_CAPACITY);
  let transport: ReturnType<typeof createDebugCaptureTransport> | null = null;
  try {
    transport = createDebugCaptureTransport(debugMode, buffer, problems, options.persist);
    logger.add(transport);
  } catch {
    /* A logger without transports (a test double): debug mode works without the capture */
    transport = null;
  }
  const follow = followDebugLevel();
  let wasEnabled = false;
  debugMode.onChange((state) => {
    follow(state);
    /* A new window starts empty; lines from the last one stay readable after it ends */
    if (state.enabled && !wasEnabled) {
      buffer.clear();
    }
    wasEnabled = state.enabled;
  });
  const timer = setInterval(() => {
    void debugMode.getState();
  }, refreshMs);
  timer.unref?.();
  void debugMode.getState().finally(() => transport?.releasePending());
  installed = { buffer, problems };
  return installed;
}
