import { randomUUID } from 'node:crypto';
import type { DebugBootEnd, DebugBootRecord } from '@librechat/data-schemas';

/** The database methods boot tracking needs (`DebugBoot` in data-schemas). */
export interface DebugBootMethods {
  recordDebugBoot(record: DebugBootRecord): Promise<void>;
  updateDebugBoot(bootId: string, patch: Partial<Omit<DebugBootRecord, 'bootId'>>): Promise<void>;
  listDebugBoots(limit?: number): Promise<DebugBootRecord[]>;
}

/** This process start: every stored line carries it, so a restart shows between two lines. */
export interface DebugBootIdentity {
  bootId: string;
  version?: string;
  startedAt: Date;
  node: string;
  pid: number;
}

/** How a start came about, read from the end of the start before it. */
export type DebugBootCause =
  | 'first'
  | 'deploy'
  | 'restart'
  | 'crash'
  | 'oom_suspected'
  | 'killed_unknown'
  | 'unknown';

export interface DebugBootView {
  bootId: string;
  version?: string;
  startedAt: string;
  lastSeenAt: string;
  endedAt?: string | null;
  endReason?: DebugBootEnd;
  endDetail?: string;
  /** Why this start happened */
  cause: DebugBootCause;
  current: boolean;
  lastRssMb?: number;
  heapLimitMb?: number;
  memoryLimitMb?: number | null;
}

export interface MemorySample {
  rssMb: number;
  heapUsedMb: number;
  heapLimitMb: number;
  /** The container's memory limit, when the cgroup tells */
  memoryLimitMb: number | null;
}

/** Share of the heap or container limit above which a silent end reads as out of memory. */
const OOM_RATIO = 0.85;

export function createDebugBootIdentity(
  version?: string,
  now: () => number = Date.now,
): DebugBootIdentity {
  const identity: DebugBootIdentity = {
    bootId: randomUUID().replace(/-/g, '').slice(0, 16),
    ...(version && { version }),
    startedAt: new Date(now()),
    node: process.version,
    pid: process.pid,
  };
  return identity;
}

/**
 * How a start that never wrote its end most likely ended. A clean stop (deploy, restart,
 * SIGTERM) writes `shutdown`, an uncaught exception writes `crash`; a process that wrote
 * nothing was killed: out of memory when its last heartbeat was close to a limit.
 */
export function inferSilentEnd(boot: DebugBootRecord): { reason: DebugBootEnd; detail: string } {
  const ratio = (used?: number, limit?: number | null) =>
    typeof used === 'number' && typeof limit === 'number' && limit > 0 ? used / limit : 0;
  const near =
    ratio(boot.lastHeapUsedMb, boot.heapLimitMb) >= OOM_RATIO ||
    ratio(boot.lastRssMb, boot.memoryLimitMb) >= OOM_RATIO;
  if (near) {
    return {
      reason: 'oom_suspected',
      detail: `Last heartbeat near the memory limit (rss ${boot.lastRssMb ?? '?'} MB, heap ${
        boot.lastHeapUsedMb ?? '?'
      }/${boot.heapLimitMb ?? '?'} MB, container ${boot.memoryLimitMb ?? '?'} MB)`,
    };
  }
  return {
    reason: 'killed_unknown',
    detail:
      'Ended without a clean shutdown or a recorded crash: killed (OOM killer, docker kill, host restart) or a fatal native error',
  };
}

/** Why each start happened, from the start before it (`boots` newest first). */
export function describeBoots(boots: DebugBootRecord[], currentBootId: string): DebugBootView[] {
  return boots.map((boot, index) => {
    const previous = boots[index + 1];
    let cause: DebugBootCause = 'first';
    if (previous) {
      const end = previous.endReason;
      if (end === 'shutdown') {
        cause =
          previous.version && boot.version && previous.version !== boot.version
            ? 'deploy'
            : 'restart';
      } else if (end === 'crash' || end === 'oom_suspected' || end === 'killed_unknown') {
        cause = end;
      } else {
        cause = 'unknown';
      }
    }
    return {
      bootId: boot.bootId,
      ...(boot.version && { version: boot.version }),
      startedAt: boot.startedAt.toISOString(),
      lastSeenAt: boot.lastSeenAt.toISOString(),
      endedAt: boot.endedAt ? boot.endedAt.toISOString() : null,
      ...(boot.endReason && { endReason: boot.endReason }),
      ...(boot.endDetail && { endDetail: boot.endDetail }),
      cause,
      current: boot.bootId === currentBootId,
      ...(boot.lastRssMb != null && { lastRssMb: boot.lastRssMb }),
      ...(boot.heapLimitMb != null && { heapLimitMb: boot.heapLimitMb }),
      ...(boot.memoryLimitMb !== undefined && { memoryLimitMb: boot.memoryLimitMb }),
    };
  });
}

export interface DebugBootTracker {
  identity: DebugBootIdentity;
  /**
   * Records this start and settles how the previous ones ended. One write and one read,
   * started without being awaited by the caller.
   */
  start(memory: MemorySample): Promise<DebugBootView[]>;
  /** Last-seen time, memory and request stats; only while debug mode is on */
  heartbeat(memory: MemorySample, stats?: string): Promise<void>;
  /** A clean stop (`shutdown`) or an uncaught exception (`crash`) */
  end(reason: 'shutdown' | 'crash', detail?: string): Promise<void>;
  history(limit?: number): Promise<DebugBootView[]>;
}

export function createDebugBootTracker({
  db,
  identity,
  now = Date.now,
}: {
  db: DebugBootMethods;
  identity: DebugBootIdentity;
  now?: () => number;
}): DebugBootTracker {
  let ended = false;

  async function start(memory: MemorySample) {
    const previous = await db.listDebugBoots(5);
    await Promise.all(
      previous
        .filter((boot) => boot.bootId !== identity.bootId && boot.endReason === 'running')
        .map((boot) => {
          const { reason, detail } = inferSilentEnd(boot);
          boot.endReason = reason;
          boot.endDetail = detail;
          boot.endedAt = boot.lastSeenAt;
          return db.updateDebugBoot(boot.bootId, {
            endReason: reason,
            endDetail: detail,
            endedAt: boot.lastSeenAt,
          });
        }),
    );
    const record: DebugBootRecord = {
      bootId: identity.bootId,
      ...(identity.version && { version: identity.version }),
      node: identity.node,
      pid: identity.pid,
      startedAt: identity.startedAt,
      lastSeenAt: new Date(now()),
      endReason: 'running',
      lastRssMb: memory.rssMb,
      lastHeapUsedMb: memory.heapUsedMb,
      heapLimitMb: memory.heapLimitMb,
      memoryLimitMb: memory.memoryLimitMb,
    };
    await db.recordDebugBoot(record);
    return describeBoots(
      [record, ...previous.filter((b) => b.bootId !== identity.bootId)],
      identity.bootId,
    );
  }

  async function heartbeat(memory: MemorySample, stats?: string) {
    if (ended) {
      return;
    }
    await db.updateDebugBoot(identity.bootId, {
      lastSeenAt: new Date(now()),
      lastRssMb: memory.rssMb,
      lastHeapUsedMb: memory.heapUsedMb,
      heapLimitMb: memory.heapLimitMb,
      memoryLimitMb: memory.memoryLimitMb,
      ...(stats && { stats: stats.slice(0, 20_000) }),
    });
  }

  async function end(reason: 'shutdown' | 'crash', detail?: string) {
    if (ended) {
      return;
    }
    ended = true;
    const at = new Date(now());
    await db.updateDebugBoot(identity.bootId, {
      endReason: reason,
      endedAt: at,
      lastSeenAt: at,
      ...(detail && { endDetail: detail.slice(0, 500) }),
    });
  }

  async function history(limit = 20) {
    return describeBoots(await db.listDebugBoots(limit), identity.bootId);
  }

  return { identity, start, heartbeat, end, history };
}
