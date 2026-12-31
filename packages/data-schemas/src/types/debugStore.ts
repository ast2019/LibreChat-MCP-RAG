import type { Document, Types } from 'mongoose';

/**
 * Debug mode's persistent parts: the switch, the share links, the log lines and the process
 * starts. Deployment-wide data (one switch for the whole server): no tenant isolation.
 */

/** The debug switch while it is on; absent once an admin turns it off. */
export interface DebugModeRecord {
  level: string;
  enabledBy: string;
  enabledAt: Date;
  /** When it turns itself off; null keeps it on until an admin turns it off */
  enabledUntil: Date | null;
}

export interface IDebugSetting extends Document {
  _id: Types.ObjectId;
  key: string;
  level: string;
  enabledBy: string;
  enabledAt: Date;
  enabledUntil: Date | null;
}

/**
 * `session`: minted while debug mode was on; it ends when debug mode is turned off.
 * `standalone`: minted while debug mode was off; only its own expiry or a revoke ends it.
 */
export type DebugShareScope = 'session' | 'standalone';

export interface IDebugShare extends Document {
  _id: Types.ObjectId;
  /** sha256 of the code; the code itself is never stored in the clear */
  hash: string;
  /** The code, encrypted, so the admin tab can show and copy the link again */
  sealed?: string;
  scope: DebugShareScope;
  createdBy?: string;
  createdAt: Date;
  /** null: valid until revoked (or, for `session`, until debug mode is turned off) */
  expiresAt: Date | null;
  revokedAt?: Date | null;
  revokedReason?: string;
  lastUsedAt?: Date | null;
  uses: number;
  /** When the document leaves the collection (TTL): a while after it expired or was revoked */
  purgeAt?: Date | null;
}

export interface DebugShareRecord {
  id: string;
  hash: string;
  sealed?: string;
  scope: DebugShareScope;
  createdBy?: string;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  revokedReason?: string;
  lastUsedAt: Date | null;
  uses: number;
}

export interface DebugShareCreate {
  hash: string;
  sealed?: string;
  scope: DebugShareScope;
  createdBy?: string;
  expiresAt: Date | null;
}

/** Where a stored line came from. */
export type DebugLogSource = 'debug' | 'problems' | 'clip' | 'boot' | 'http';

export interface DebugLogEntry {
  at: Date;
  level: string;
  source: DebugLogSource;
  message: string;
  meta?: string;
  traceId?: string;
  requestId?: string;
  route?: string;
  /** The process start that wrote it, so a restart shows between two lines */
  bootId: string;
  version?: string;
}

export interface IDebugLog extends Document, Omit<DebugLogEntry, 'at'> {
  _id: Types.ObjectId;
  at: Date;
  expiresAt: Date;
}

export interface DebugLogQuery {
  since?: Date;
  until?: Date;
  levels?: string[];
  sources?: DebugLogSource[];
  /** Plain text, matched case-insensitively against the message and meta */
  q?: string;
  bootId?: string;
  limit?: number;
  /** Opaque cursor from the previous page: lines strictly older than it */
  before?: string;
}

export interface DebugLogPage {
  /** Newest first */
  lines: Array<DebugLogEntry & { id: string }>;
  /** Cursor for the next (older) page; absent on the last page */
  nextCursor?: string;
}

/** Why a process ended, as far as the next start could tell. */
export type DebugBootEnd =
  | 'shutdown'
  | 'crash'
  | 'oom_suspected'
  | 'killed_unknown'
  | 'running'
  | 'unknown';

export interface DebugBootRecord {
  bootId: string;
  version?: string;
  node: string;
  pid: number;
  startedAt: Date;
  lastSeenAt: Date;
  endedAt?: Date | null;
  endReason?: DebugBootEnd;
  /** A short, redacted reason: the crash's message pattern or the signal */
  endDetail?: string;
  /** Resident memory at the last heartbeat, MB */
  lastRssMb?: number;
  lastHeapUsedMb?: number;
  heapLimitMb?: number;
  memoryLimitMb?: number | null;
  /** Request stats at the last heartbeat (compact JSON) */
  stats?: string;
}

export interface IDebugBoot extends Document, Omit<DebugBootRecord, 'bootId'> {
  _id: Types.ObjectId;
  bootId: string;
  expiresAt: Date;
}

/** Clip and video jobs of the last while, for the share's features section. */
export interface DebugMediaJobSummary {
  byEngine: Array<{
    provider: string;
    kind: string;
    total: number;
    completed: number;
    failed: number;
    pending: number;
    errorCodes: Record<string, number>;
  }>;
  recentFailures: Array<{
    id: string;
    provider: string;
    kind: string;
    errorCode?: string;
    stage?: string;
    createdAt: Date;
    updatedAt?: Date;
  }>;
}
