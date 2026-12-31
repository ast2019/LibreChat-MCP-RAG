import type { DebugLogEntry, DebugModeRecord } from '@librechat/data-schemas';
import type { DebugModeStore, StoredDebugMode } from './mode';
import { outsideDebugTrace } from './recorder';
import { isDebugLogLevel } from './mode';

/** The database methods the switch needs (`DebugSetting` in data-schemas). */
export interface DebugSettingMethods {
  getDebugSetting(): Promise<DebugModeRecord | null>;
  saveDebugSetting(record: DebugModeRecord): Promise<void>;
  clearDebugSetting(): Promise<void>;
}

/** The switch in Mongo: it outlives restarts and redeploys, and every replica reads one copy. */
export function createPersistentDebugModeStore(db: DebugSettingMethods): DebugModeStore {
  return {
    async get() {
      const record = await db.getDebugSetting();
      if (!record) {
        return undefined;
      }
      const stored: StoredDebugMode = {
        enabledUntil: record.enabledUntil ? record.enabledUntil.getTime() : null,
        enabledAt: record.enabledAt?.getTime(),
        enabledBy: record.enabledBy,
        level: isDebugLogLevel(record.level) ? record.level : 'debug',
      };
      return stored;
    },
    async set(value) {
      await db.saveDebugSetting({
        level: value.level,
        enabledBy: value.enabledBy,
        enabledAt: new Date(value.enabledAt ?? Date.now()),
        enabledUntil: value.enabledUntil == null ? null : new Date(value.enabledUntil),
      });
    },
    async delete() {
      await db.clearDebugSetting();
    },
  };
}

/** Where stored lines go (`DebugLog` in data-schemas). */
export interface DebugLogSink {
  insertDebugLogs(entries: DebugLogEntry[], keepDays: number): Promise<void>;
  pruneDebugLogs(maxLines: number): Promise<number>;
}

export interface DebugLogWriterOptions {
  sink: DebugLogSink;
  /** Read on each flush, so a config change applies without a restart */
  settings: () => { retentionDays: number; maxLogLines: number };
  flushMs?: number;
  batchSize?: number;
  /** Lines held while the database is slow or down; the oldest are dropped past it */
  maxQueue?: number;
  /** Lines between two prunes of the collection down to `maxLogLines` */
  pruneEvery?: number;
  /** Called at most once a minute when a write fails; must not log through the capture */
  onError?: (error: unknown) => void;
  now?: () => number;
}

export interface DebugLogWriter {
  /** Queues a line; never blocks and never throws. */
  push(entry: DebugLogEntry): void;
  /** Writes what is queued now. */
  flush(): Promise<void>;
  stats(): { queued: number; written: number; dropped: number; failedWrites: number };
  /** Flushes and stops the timer (shutdown). */
  close(): Promise<void>;
}

/**
 * Batches stored lines: one `insertMany` every `flushMs` or every `batchSize` lines, from a
 * timer that runs outside any request and outside any trace, so a request never waits on it
 * and a failed write cannot log itself back into the queue.
 */
export function createDebugLogWriter({
  sink,
  settings,
  flushMs = 2_000,
  batchSize = 200,
  maxQueue = 5_000,
  pruneEvery = 2_000,
  onError,
  now = Date.now,
}: DebugLogWriterOptions): DebugLogWriter {
  let queue: DebugLogEntry[] = [];
  let timer: NodeJS.Timeout | null = null;
  let chain: Promise<void> = Promise.resolve();
  let written = 0;
  let dropped = 0;
  let failedWrites = 0;
  let sincePrune = 0;
  let lastErrorAt = -Infinity;
  let closed = false;

  const report = (error: unknown) => {
    failedWrites += 1;
    if (now() - lastErrorAt < 60_000) {
      return;
    }
    lastErrorAt = now();
    try {
      onError?.(error);
    } catch {
      /* reporting must not throw */
    }
  };

  function schedule() {
    if (timer || closed) {
      return;
    }
    timer = outsideDebugTrace(() =>
      setTimeout(() => {
        timer = null;
        void flush();
      }, flushMs),
    );
    timer.unref?.();
  }

  function flush(): Promise<void> {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (queue.length === 0) {
      return chain;
    }
    const batch = queue;
    queue = [];
    chain = chain.then(() =>
      outsideDebugTrace(async () => {
        const { retentionDays, maxLogLines } = settings();
        for (let i = 0; i < batch.length; i += batchSize) {
          const slice = batch.slice(i, i + batchSize);
          try {
            await sink.insertDebugLogs(slice, retentionDays);
            written += slice.length;
            sincePrune += slice.length;
          } catch (error) {
            dropped += slice.length;
            report(error);
          }
        }
        if (sincePrune >= pruneEvery) {
          sincePrune = 0;
          await sink.pruneDebugLogs(maxLogLines).catch(report);
        }
      }),
    );
    return chain;
  }

  return {
    push(entry) {
      if (closed) {
        return;
      }
      queue.push(entry);
      if (queue.length > maxQueue) {
        const over = queue.length - maxQueue;
        queue.splice(0, over);
        dropped += over;
      }
      if (queue.length >= batchSize) {
        void flush();
        return;
      }
      schedule();
    },
    flush,
    stats: () => ({ queued: queue.length, written, dropped, failedWrites }),
    async close() {
      await flush();
      closed = true;
    },
  };
}
