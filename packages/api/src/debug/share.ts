import { logger } from '@librechat/data-schemas';
import { createHash, randomBytes } from 'node:crypto';
import type {
  TDebugLogLine,
  TDebugShareSummary,
  TDebugShareCreateResponse,
} from 'librechat-data-provider';
import type { DebugShareRecord, DebugShareCreate, DebugShareScope } from '@librechat/data-schemas';
import type { Request, Response } from 'express';
import type { DebugReportParams } from './report';
import { maskShareLogText, maskDeep } from './redact';
import { parseReportParams } from './report';

export { maskShareLogText } from './redact';
import type { HyperframesDiagnostics } from '~/clip/effects/probe';
import type { HermesShareSection } from '~/hermes/debug';
import type { VoicesDiagnostics } from '~/clip/studio/probe';
import type { RemotionDiagnostics } from '~/clip/probe';

/** A link minted while debug mode is off lasts this long unless the admin picks another time */
export const DEBUG_SHARE_DEFAULT_TTL_MS: number = 60 * 60 * 1000;
export const DEBUG_SHARE_MAX_TTL_MS: number = 30 * 24 * 60 * 60 * 1000;

export type DebugShareSnapshot = {
  generatedAt: string;
  /** null: no expiry of its own (it ends when revoked or when debug mode is turned off) */
  expiresAt: string | null;
  appVersion?: string;
  librechatVersion?: string;
  build?: { commit?: string; branch?: string; date?: string };
  codeBridge?: {
    configured: boolean;
    healthOk?: boolean;
    statusCode?: number;
  };
  attach?: {
    principalWorkersEnabled?: boolean;
    maxPerUser?: number;
    environmentsConfigured?: number;
  };
  browser?: {
    enabled?: boolean;
    openSessions?: number | null;
  };
  debugMode?: { enabled: boolean; level?: string };
  /** Recent log lines of this process, re-redacted for sharing (see {@link selectShareLogLines}) */
  logs?: DebugShareLogs;
  /** Remotion worker diagnostics, every string masked (see {@link buildRemotionShareSection}) */
  remotion?: RemotionDiagnostics;
  /** Effects (HyperFrames) worker diagnostics, every string masked (see {@link buildHyperframesShareSection}) */
  hyperframes?: HyperframesDiagnostics;
  /** Hermes Agent supervisor: configured, health, instances per state, hints */
  hermes?: HermesShareSection;
  /** Studio voices route B (voices and piper services), every string masked (see {@link buildVoicesShareSection}) */
  voices?: VoicesDiagnostics;
  notes: string[];
};

export type DebugShareLogs = {
  /** Oldest first */
  lines: TDebugLogLine[];
  /** Lines in the window before the cap cut the oldest */
  total: number;
  windowMinutes: number;
  /** `debug`: captured while debug mode was on (its level and above); `problems`: warnings and
   *  errors kept at all times */
  sources: Array<'debug' | 'problems'>;
};

export const DEBUG_SHARE_LOG_LINES = 300;
export const DEBUG_SHARE_LOG_WINDOW_MINUTES = 120;
export const DEBUG_SHARE_REMOTION_MAX_BYTES = 60_000;
export const DEBUG_SHARE_HYPERFRAMES_MAX_BYTES = 40_000;

/**
 * The `remotion` section of a share: every string masked, and kept under about 60 KB by
 * dropping the oldest worker log lines and API clip events first.
 */
export function buildRemotionShareSection(
  diagnostics: RemotionDiagnostics,
  maxBytes: number = DEBUG_SHARE_REMOTION_MAX_BYTES,
): RemotionDiagnostics {
  const masked = maskDeep(diagnostics);
  const size = () => Buffer.byteLength(JSON.stringify(masked));
  while (size() > maxBytes && (masked.workerLogs.length > 20 || masked.clipEvents.length > 20)) {
    masked.workerLogs = masked.workerLogs.slice(Math.ceil(masked.workerLogs.length * 0.2));
    masked.clipEvents = masked.clipEvents.slice(Math.ceil(masked.clipEvents.length * 0.2));
  }
  if (size() > maxBytes) {
    masked.status = undefined;
    masked.hints.push('The worker status was left out: it exceeded the size limit.');
  }
  return masked;
}

/**
 * The `hyperframes` section of a share: every string masked, and kept under about 40 KB by
 * dropping the oldest worker log lines and API clip events first.
 */
export function buildHyperframesShareSection(
  diagnostics: HyperframesDiagnostics,
  maxBytes: number = DEBUG_SHARE_HYPERFRAMES_MAX_BYTES,
): HyperframesDiagnostics {
  const masked = maskDeep(diagnostics);
  const size = () => Buffer.byteLength(JSON.stringify(masked));
  while (size() > maxBytes && (masked.workerLogs.length > 20 || masked.clipEvents.length > 20)) {
    masked.workerLogs = masked.workerLogs.slice(Math.ceil(masked.workerLogs.length * 0.2));
    masked.clipEvents = masked.clipEvents.slice(Math.ceil(masked.clipEvents.length * 0.2));
  }
  if (size() > maxBytes) {
    masked.status = undefined;
    masked.hints.push('The worker status was left out: it exceeded the size limit.');
  }
  return masked;
}

/**
 * The `voices` section of a share: route B's services (versions, checkpoint, piper) and its
 * voices by state and failure code, every string masked. Small by construction (no logs).
 */
export function buildVoicesShareSection(diagnostics: VoicesDiagnostics): VoicesDiagnostics {
  return maskDeep(diagnostics);
}

/**
 * The lines a share shows: both sources merged (a line in both appears once), the last
 * `windowMinutes`, oldest first, at most `maxLines` (the newest kept), each masked.
 */
export function selectShareLogLines(
  sources: { debug?: TDebugLogLine[]; problems?: TDebugLogLine[] },
  {
    now = Date.now(),
    maxLines = DEBUG_SHARE_LOG_LINES,
    windowMinutes = DEBUG_SHARE_LOG_WINDOW_MINUTES,
  }: { now?: number; maxLines?: number; windowMinutes?: number } = {},
): DebugShareLogs {
  const since = now - windowMinutes * 60_000;
  const seen = new Set<string>();
  const merged: TDebugLogLine[] = [];
  const used: Array<'debug' | 'problems'> = [];
  for (const key of ['debug', 'problems'] as const) {
    const lines = sources[key];
    if (!lines?.length) {
      continue;
    }
    used.push(key);
    for (const line of lines) {
      const at = Date.parse(line.at);
      const id = `${line.at}|${line.level}|${line.message}`;
      if (Number.isNaN(at) || at < since || seen.has(id)) {
        continue;
      }
      seen.add(id);
      merged.push(line);
    }
  }
  merged.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const kept = merged.slice(-maxLines);
  return {
    total: merged.length,
    windowMinutes,
    sources: used,
    lines: kept.map((line) => ({
      at: line.at,
      level: line.level,
      message: maskShareLogText(line.message),
      ...(line.meta && { meta: maskShareLogText(line.meta) }),
      ...(line.traceId && { traceId: line.traceId }),
    })),
  };
}

/** Where share links live; the api wires it to the `DebugShare` collection. */
export interface DebugShareStore {
  create(input: DebugShareCreate): Promise<DebugShareRecord>;
  /** The link when it is neither revoked nor past its own expiry. */
  findValid(hash: string): Promise<DebugShareRecord | null>;
  touch(id: string): Promise<void>;
  list(): Promise<DebugShareRecord[]>;
  revoke(id: string, reason: string): Promise<boolean>;
  /** Ends every open link of a scope (every link when omitted); returns how many. */
  revokeAll(scope: DebugShareScope | undefined, reason: string): Promise<number>;
}

/** The database methods behind {@link createPersistentDebugShareStore}. */
export interface DebugShareMethods {
  createDebugShare(input: DebugShareCreate): Promise<DebugShareRecord>;
  findValidDebugShare(hash: string): Promise<DebugShareRecord | null>;
  touchDebugShare(id: string): Promise<void>;
  listDebugShares(limit?: number): Promise<DebugShareRecord[]>;
  revokeDebugShare(id: string, reason: string): Promise<boolean>;
  revokeDebugShares(filter: { scope?: DebugShareScope }, reason: string): Promise<number>;
}

/** Links in Mongo: they outlive restarts and redeploys. */
export function createPersistentDebugShareStore(db: DebugShareMethods): DebugShareStore {
  return {
    create: (input) => db.createDebugShare(input),
    findValid: (hash) => db.findValidDebugShare(hash),
    touch: (id) => db.touchDebugShare(id),
    list: () => db.listDebugShares(20),
    revoke: (id, reason) => db.revokeDebugShare(id, reason),
    revokeAll: (scope, reason) => db.revokeDebugShares(scope ? { scope } : {}, reason),
  };
}

/** Process-local store, for tests and for a deployment without the database methods. */
export function createMemoryDebugShareStore(now: () => number = Date.now): DebugShareStore {
  const records: DebugShareRecord[] = [];
  let next = 1;
  const isOpen = (record: DebugShareRecord) =>
    !record.revokedAt && (record.expiresAt == null || record.expiresAt.getTime() > now());
  return {
    async create(input) {
      const record: DebugShareRecord = {
        id: String(next++).padStart(24, '0'),
        hash: input.hash,
        ...(input.sealed && { sealed: input.sealed }),
        scope: input.scope,
        ...(input.createdBy && { createdBy: input.createdBy }),
        createdAt: new Date(now()),
        expiresAt: input.expiresAt,
        revokedAt: null,
        lastUsedAt: null,
        uses: 0,
      };
      records.unshift(record);
      return record;
    },
    async findValid(hash) {
      return records.find((record) => record.hash === hash && isOpen(record)) ?? null;
    },
    async touch(id) {
      const record = records.find((row) => row.id === id);
      if (record) {
        record.uses += 1;
        record.lastUsedAt = new Date(now());
      }
    },
    async list() {
      return records.slice(0, 20);
    },
    async revoke(id, reason) {
      const record = records.find((row) => row.id === id && !row.revokedAt);
      if (!record) {
        return false;
      }
      record.revokedAt = new Date(now());
      record.revokedReason = reason;
      return true;
    },
    async revokeAll(scope, reason) {
      let count = 0;
      for (const record of records) {
        if (!record.revokedAt && (!scope || record.scope === scope)) {
          record.revokedAt = new Date(now());
          record.revokedReason = reason;
          count += 1;
        }
      }
      return count;
    },
  };
}

export function hashShareCode(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}

function mintCode(): string {
  return randomBytes(24).toString('base64url');
}

export type BuildDebugShareSnapshot = (
  params?: DebugReportParams,
) => Promise<Record<string, unknown>>;

type ShareRequest = Request & { user?: { id?: string } };
type ShareHandler = (req: ShareRequest, res: Response) => Promise<Response>;

export interface DebugShareHandlers {
  mintShare: ShareHandler;
  fetchShare: ShareHandler;
  listShares: ShareHandler;
  revokeShare: ShareHandler;
}

export interface DebugShareDeps {
  store?: DebugShareStore;
  buildSnapshot: BuildDebugShareSnapshot;
  publicBaseUrl?: () => string | undefined;
  /** Expiry of a link minted while debug mode is off */
  defaultTtlMs?: number;
  /** Whether debug mode is on now; a `session` link opens only while it is */
  isDebugOn?: () => Promise<boolean>;
  /** Encrypts the code for storage, so the admin tab can show the link again */
  seal?: (code: string) => string;
  open?: (sealed: string) => string;
  now?: () => number;
}

/**
 * Share links: an admin mints one, anyone holding it reads the sanitized report.
 *
 * - Minted while debug mode is on: a `session` link, valid until it is revoked or debug mode
 *   is turned off; no expiry of its own unless the admin picks one (`ttlMs`).
 * - Minted while debug mode is off: a `standalone` link with an expiry (one hour by default).
 *
 * Only the code's hash is looked up; the code itself is stored encrypted (when `seal` is wired)
 * so the admin tab can show and copy it again. The report is rebuilt on every open, with the
 * reader's `?since=&level=&section=&q=&cursor=&limit=` filters.
 */
export function createDebugShareHandlers(deps: DebugShareDeps): DebugShareHandlers {
  const store = deps.store ?? createMemoryDebugShareStore();
  const now = deps.now ?? Date.now;
  const defaultTtlMs = deps.defaultTtlMs ?? DEBUG_SHARE_DEFAULT_TTL_MS;
  const debugOn = async () => {
    try {
      return deps.isDebugOn ? await deps.isDebugOn() : false;
    } catch {
      return false;
    }
  };
  const linkFor = (code: string) => {
    const base = deps.publicBaseUrl?.()?.replace(/\/$/, '') ?? '';
    const path = `/api/debug/share/${code}`;
    return base ? `${base}${path}` : path;
  };
  const openCode = (record: DebugShareRecord): string | undefined => {
    if (!record.sealed || !deps.open) {
      return undefined;
    }
    try {
      const code = deps.open(record.sealed);
      return hashShareCode(code) === record.hash ? code : undefined;
    } catch {
      return undefined;
    }
  };

  async function mintShare(req: ShareRequest, res: Response) {
    const body = (req.body ?? {}) as { ttlMs?: unknown };
    const on = await debugOn();
    let ttlMs: number | null = on ? null : defaultTtlMs;
    if (body.ttlMs !== undefined && body.ttlMs !== null && body.ttlMs !== 0) {
      if (typeof body.ttlMs !== 'number' || !Number.isFinite(body.ttlMs) || body.ttlMs < 60_000) {
        return res.status(400).json({ error: 'ttlMs must be at least 60000' });
      }
      ttlMs = Math.min(Math.trunc(body.ttlMs), DEBUG_SHARE_MAX_TTL_MS);
    } else if ((body.ttlMs === null || body.ttlMs === 0) && !on) {
      return res
        .status(400)
        .json({ error: 'A link without expiry needs debug mode on; pick ttlMs instead' });
    }
    try {
      const code = mintCode();
      let sealed: string | undefined;
      try {
        sealed = deps.seal?.(code);
      } catch {
        sealed = undefined;
      }
      const expiresAt = ttlMs == null ? null : new Date(now() + ttlMs);
      const record = await store.create({
        hash: hashShareCode(code),
        ...(sealed && { sealed }),
        scope: on ? 'session' : 'standalone',
        ...(req.user?.id && { createdBy: req.user.id }),
        expiresAt,
      });
      const response: TDebugShareCreateResponse = {
        id: record.id,
        code,
        expiresAt: expiresAt ? expiresAt.toISOString() : null,
        url: linkFor(code),
        scope: record.scope,
      };
      return res.status(201).json(response);
    } catch (error) {
      logger.error('[debug/share] mint failed', error);
      return res.status(500).json({ error: 'Failed to create debug share code' });
    }
  }

  async function fetchShare(req: ShareRequest, res: Response) {
    const code = typeof req.params?.code === 'string' ? req.params.code.trim() : '';
    if (!code || code.length < 16 || code.length > 128) {
      return res.status(400).json({ error: 'Invalid share code' });
    }
    try {
      const record = await store.findValid(hashShareCode(code));
      if (!record) {
        return res.status(404).json({ error: 'Share code not found or expired' });
      }
      if (record.scope === 'session' && !(await debugOn())) {
        void store.revoke(record.id, 'debug_off').catch(() => undefined);
        return res.status(404).json({ error: 'Share code ended: debug mode is off' });
      }
      void store.touch(record.id).catch(() => undefined);
      const params = parseReportParams(req.query as Record<string, unknown> | undefined, now());
      const report = await deps.buildSnapshot(params);
      res.setHeader?.('Cache-Control', 'no-store');
      return res.status(200).json({
        ...report,
        generatedAt: new Date(now()).toISOString(),
        expiresAt: record.expiresAt ? record.expiresAt.toISOString() : null,
        share: { scope: record.scope, createdAt: record.createdAt.toISOString() },
      });
    } catch (error) {
      logger.error('[debug/share] fetch failed', error);
      return res.status(500).json({ error: 'Failed to read debug share' });
    }
  }

  async function listShares(_req: ShareRequest, res: Response) {
    try {
      const on = await debugOn();
      const records = await store.list();
      const shares: TDebugShareSummary[] = records.map((record) => {
        const expired = record.expiresAt != null && record.expiresAt.getTime() <= now();
        const active = !record.revokedAt && !expired && (record.scope !== 'session' || on);
        const code = active ? openCode(record) : undefined;
        return {
          id: record.id,
          scope: record.scope,
          createdAt: record.createdAt.toISOString(),
          expiresAt: record.expiresAt ? record.expiresAt.toISOString() : null,
          revokedAt: record.revokedAt ? record.revokedAt.toISOString() : null,
          ...(record.revokedReason && { revokedReason: record.revokedReason }),
          lastUsedAt: record.lastUsedAt ? record.lastUsedAt.toISOString() : null,
          uses: record.uses,
          active,
          ...(code && { code, url: linkFor(code) }),
        };
      });
      return res.status(200).json({ shares });
    } catch (error) {
      logger.error('[debug/share] list failed', error);
      return res.status(500).json({ error: 'Failed to list debug share links' });
    }
  }

  async function revokeShare(req: ShareRequest, res: Response) {
    const id = typeof req.params?.id === 'string' ? req.params.id : '';
    if (!/^[a-f0-9]{24}$/i.test(id)) {
      return res.status(400).json({ error: 'Invalid share id' });
    }
    try {
      const revoked = await store.revoke(id, 'admin');
      if (!revoked) {
        return res.status(404).json({ error: 'Share link not found or already ended' });
      }
      logger.warn(`[admin/debug] Debug share link revoked by admin ${req.user?.id ?? 'unknown'}`);
      return res.status(200).json({ revoked: true });
    } catch (error) {
      logger.error('[debug/share] revoke failed', error);
      return res.status(500).json({ error: 'Failed to revoke the debug share link' });
    }
  }

  return { mintShare, fetchShare, listShares, revokeShare };
}
