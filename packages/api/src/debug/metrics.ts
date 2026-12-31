import { promises as fs } from 'node:fs';
import { getHeapStatistics } from 'node:v8';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { NextFunction, Request, Response } from 'express';
import type { MemorySample } from './boot';

const MB = 1024 * 1024;
const round = (value: number, digits = 1) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/**
 * A route without its ids: Mongo ids, uuids, numbers, long hex and token-like segments become
 * `:id`, so a share code (`/api/debug/share/<code>`) or a conversation id never lands in the
 * stats, and the number of routes stays small.
 */
export function normalizeRoute(rawPath: string): string {
  const [path] = (rawPath || '/').split('?');
  const segments = path.split('/').map((segment) => {
    if (!segment) {
      return segment;
    }
    if (
      /^[0-9a-f]{24}$/i.test(segment) ||
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment) ||
      /^\d+$/.test(segment) ||
      /^[0-9a-f]{16,}$/i.test(segment) ||
      (segment.length >= 16 && /^[A-Za-z0-9_-]+$/.test(segment) && /\d/.test(segment)) ||
      (segment.length >= 24 && /^[A-Za-z0-9_-]+$/.test(segment)) ||
      segment.length > 40
    ) {
      return ':id';
    }
    return segment;
  });
  return segments.join('/').slice(0, 200) || '/';
}

export interface RequestSample {
  method: string;
  route: string;
  status: number;
  ms: number;
  requestId?: string;
  /** A server-sent event stream: long by design, kept out of the latency figures */
  stream?: boolean;
  at?: number;
}

interface RouteBucket {
  count: number;
  c4xx: number;
  c5xx: number;
  streams: number;
  samples: number[];
  maxMs: number;
  lastStatus: number;
  lastErrorRequestId?: string;
}

export interface RequestStatsSnapshot {
  since: string;
  total: number;
  c4xx: number;
  c5xx: number;
  /** Share of answered requests, 0..1 */
  rate4xx: number;
  rate5xx: number;
  p50Ms: number | null;
  p95Ms: number | null;
  routes: Array<{
    route: string;
    count: number;
    c4xx: number;
    c5xx: number;
    rate5xx: number;
    p50Ms: number | null;
    p95Ms: number | null;
    maxMs: number;
    streams: number;
    sampleErrorRequestId?: string;
  }>;
  slowest: Array<{ route: string; ms: number; status: number; at: string; requestId?: string }>;
  /** Routes dropped because the table was full */
  overflow: number;
}

export function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) {
    return null;
  }
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

export interface RequestStats {
  record(sample: RequestSample): void;
  snapshot(top?: number): RequestStatsSnapshot;
}

/**
 * Per-route counts and latency of this process, in memory: a map update per request. Each
 * route keeps its last `samplesPerRoute` durations; the slowest requests are kept apart.
 */
export function createRequestStats({
  maxRoutes = 300,
  samplesPerRoute = 200,
  slowKeep = 20,
  now = Date.now,
}: {
  maxRoutes?: number;
  samplesPerRoute?: number;
  slowKeep?: number;
  now?: () => number;
} = {}): RequestStats {
  const since = now();
  const routes = new Map<string, RouteBucket>();
  const all: number[] = [];
  let slowest: RequestStatsSnapshot['slowest'] = [];
  let total = 0;
  let c4xx = 0;
  let c5xx = 0;
  let overflow = 0;

  return {
    record(sample) {
      const key = `${sample.method} ${sample.route}`;
      let bucket = routes.get(key);
      if (!bucket) {
        if (routes.size >= maxRoutes) {
          overflow += 1;
          return;
        }
        bucket = { count: 0, c4xx: 0, c5xx: 0, streams: 0, samples: [], maxMs: 0, lastStatus: 0 };
        routes.set(key, bucket);
      }
      total += 1;
      bucket.count += 1;
      bucket.lastStatus = sample.status;
      if (sample.status >= 500) {
        c5xx += 1;
        bucket.c5xx += 1;
        bucket.lastErrorRequestId = sample.requestId ?? bucket.lastErrorRequestId;
      } else if (sample.status >= 400) {
        c4xx += 1;
        bucket.c4xx += 1;
        bucket.lastErrorRequestId ??= sample.requestId;
      }
      if (sample.stream) {
        bucket.streams += 1;
        return;
      }
      bucket.samples.push(sample.ms);
      if (bucket.samples.length > samplesPerRoute) {
        bucket.samples.shift();
      }
      all.push(sample.ms);
      if (all.length > 2_000) {
        all.shift();
      }
      bucket.maxMs = Math.max(bucket.maxMs, sample.ms);
      const floor = slowest.length < slowKeep ? 0 : slowest[slowest.length - 1].ms;
      if (sample.ms > floor) {
        slowest.push({
          route: key,
          ms: Math.round(sample.ms),
          status: sample.status,
          at: new Date(sample.at ?? now()).toISOString(),
          ...(sample.requestId && { requestId: sample.requestId }),
        });
        slowest = slowest.sort((a, b) => b.ms - a.ms).slice(0, slowKeep);
      }
    },
    snapshot(top = 25) {
      const sortedAll = [...all].sort((a, b) => a - b);
      const rows = [...routes.entries()].map(([route, bucket]) => {
        const sorted = [...bucket.samples].sort((a, b) => a - b);
        const p50 = percentile(sorted, 50);
        const p95 = percentile(sorted, 95);
        return {
          route,
          count: bucket.count,
          c4xx: bucket.c4xx,
          c5xx: bucket.c5xx,
          rate5xx: bucket.count ? round(bucket.c5xx / bucket.count, 3) : 0,
          p50Ms: p50 == null ? null : Math.round(p50),
          p95Ms: p95 == null ? null : Math.round(p95),
          maxMs: Math.round(bucket.maxMs),
          streams: bucket.streams,
          ...(bucket.lastErrorRequestId && { sampleErrorRequestId: bucket.lastErrorRequestId }),
        };
      });
      rows.sort((a, b) => b.c5xx - a.c5xx || (b.p95Ms ?? 0) - (a.p95Ms ?? 0) || b.count - a.count);
      const p50 = percentile(sortedAll, 50);
      const p95 = percentile(sortedAll, 95);
      return {
        since: new Date(since).toISOString(),
        total,
        c4xx,
        c5xx,
        rate4xx: total ? round(c4xx / total, 3) : 0,
        rate5xx: total ? round(c5xx / total, 3) : 0,
        p50Ms: p50 == null ? null : Math.round(p50),
        p95Ms: p95 == null ? null : Math.round(p95),
        routes: rows.slice(0, top),
        slowest,
        overflow,
      };
    },
  };
}

type TimedRequest = Request & { requestId?: string };

/**
 * Times every request into `stats` when it finishes. A 5xx also reaches `onServerError`
 * (stored as a problem line). Adds one listener per request and no I/O.
 */
export type DebugRequestMiddleware = (req: Request, res: Response, next: NextFunction) => void;

export function createDebugRequestMiddleware({
  stats,
  onServerError,
  now = () => performance.now(),
}: {
  stats: RequestStats;
  onServerError?: (sample: RequestSample) => void;
  now?: () => number;
}): DebugRequestMiddleware {
  return (request: Request, res: Response, next: NextFunction) => {
    const started = now();
    let done = false;
    const req = request as TimedRequest;
    const finish = () => {
      if (done) {
        return;
      }
      done = true;
      try {
        const contentType = String(res.getHeader('content-type') ?? '');
        const routePath =
          req.route && typeof req.route.path === 'string'
            ? `${req.baseUrl ?? ''}${req.route.path}`
            : (req.originalUrl ?? req.url ?? '/');
        const sample: RequestSample = {
          method: req.method,
          route: normalizeRoute(routePath),
          status: res.statusCode,
          ms: now() - started,
          stream: contentType.includes('text/event-stream'),
          at: Date.now(),
          ...(typeof req.requestId === 'string' && { requestId: req.requestId.slice(0, 64) }),
        };
        stats.record(sample);
        if (sample.status >= 500) {
          onServerError?.(sample);
        }
      } catch {
        /* stats must never break a response */
      }
    };
    res.once('finish', finish);
    res.once('close', finish);
    next();
  };
}

export interface ProcessStats {
  uptimeSec: number;
  node: string;
  pid: number;
  memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number; externalMb: number };
  heapLimitMb: number;
  /** Process CPU since the last read, percent of one core */
  cpuPercent: number | null;
  eventLoop: { meanMs: number; p99Ms: number; maxMs: number } | null;
  container: {
    memoryLimitMb: number | null;
    memoryUsedMb: number | null;
    cpuLimitCores: number | null;
    oomKills: number | null;
  };
}

async function readNumberFile(path: string): Promise<number | null> {
  try {
    const raw = (await fs.readFile(path, 'utf8')).trim();
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/** cgroup v2 first, then v1. `max` (no limit) and absurd v1 values read as null. */
async function readContainer(): Promise<ProcessStats['container']> {
  const limit =
    (await readNumberFile('/sys/fs/cgroup/memory.max')) ??
    (await readNumberFile('/sys/fs/cgroup/memory/memory.limit_in_bytes'));
  const used =
    (await readNumberFile('/sys/fs/cgroup/memory.current')) ??
    (await readNumberFile('/sys/fs/cgroup/memory/memory.usage_in_bytes'));
  let cpuLimitCores: number | null = null;
  try {
    const [quota, period] = (await fs.readFile('/sys/fs/cgroup/cpu.max', 'utf8'))
      .trim()
      .split(/\s+/);
    if (quota !== 'max' && Number(period) > 0) {
      cpuLimitCores = round(Number(quota) / Number(period), 2);
    }
  } catch {
    cpuLimitCores = null;
  }
  let oomKills: number | null = null;
  try {
    const events = await fs.readFile('/sys/fs/cgroup/memory.events', 'utf8');
    const match = /oom_kill (\d+)/.exec(events);
    oomKills = match ? Number(match[1]) : null;
  } catch {
    oomKills = null;
  }
  const sane = (value: number | null) => (value != null && value < 2 ** 60 ? value : null);
  return {
    memoryLimitMb: sane(limit) == null ? null : round((limit as number) / MB),
    memoryUsedMb: sane(used) == null ? null : round((used as number) / MB),
    cpuLimitCores,
    oomKills,
  };
}

export interface ProcessMonitor {
  read(): Promise<ProcessStats>;
  memory(): MemorySample;
}

/** Memory, CPU and event-loop lag of this process; the loop monitor is started on creation. */
export function createProcessMonitor(): ProcessMonitor {
  let loop: ReturnType<typeof monitorEventLoopDelay> | null = null;
  try {
    loop = monitorEventLoopDelay({ resolution: 20 });
    loop.enable();
  } catch {
    loop = null;
  }
  let lastCpu = process.cpuUsage();
  let lastAt = process.hrtime.bigint();
  let containerLimitMb: number | null = null;

  const memory = (): MemorySample => {
    const usage = process.memoryUsage();
    return {
      rssMb: round(usage.rss / MB),
      heapUsedMb: round(usage.heapUsed / MB),
      heapLimitMb: round(getHeapStatistics().heap_size_limit / MB),
      memoryLimitMb: containerLimitMb,
    };
  };

  async function read(): Promise<ProcessStats> {
    const usage = process.memoryUsage();
    const cpu = process.cpuUsage(lastCpu);
    const at = process.hrtime.bigint();
    const elapsedUs = Number(at - lastAt) / 1_000;
    lastCpu = process.cpuUsage();
    lastAt = at;
    const container = await readContainer();
    containerLimitMb = container.memoryLimitMb;
    const eventLoop = loop
      ? {
          meanMs: round(loop.mean / 1e6, 2),
          p99Ms: round(loop.percentile(99) / 1e6, 2),
          maxMs: round(loop.max / 1e6, 2),
        }
      : null;
    loop?.reset();
    return {
      uptimeSec: Math.round(process.uptime()),
      node: process.version,
      pid: process.pid,
      memory: {
        rssMb: round(usage.rss / MB),
        heapUsedMb: round(usage.heapUsed / MB),
        heapTotalMb: round(usage.heapTotal / MB),
        externalMb: round(usage.external / MB),
      },
      heapLimitMb: round(getHeapStatistics().heap_size_limit / MB),
      cpuPercent: elapsedUs > 0 ? round(((cpu.user + cpu.system) / elapsedUs) * 100) : null,
      eventLoop,
      container,
    };
  }

  return { read, memory };
}
