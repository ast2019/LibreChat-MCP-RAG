import type { Model } from 'mongoose';
import type {
  IDebugLog,
  IDebugBoot,
  IMediaJob,
  IDebugShare,
  DebugLogPage,
  DebugLogEntry,
  DebugLogQuery,
  IDebugSetting,
  DebugBootRecord,
  DebugModeRecord,
  DebugShareCreate,
  DebugShareRecord,
  DebugShareScope,
  DebugMediaJobSummary,
} from '~/types';
import { escapeRegExp } from '~/utils/string';

const MODE_KEY = 'mode';
const DAY_MS = 24 * 60 * 60 * 1000;
/** An expired or revoked link stays listed (as ended) for this long, then Mongo removes it */
const SHARE_PURGE_AFTER_MS = 7 * DAY_MS;
const MAX_LOG_PAGE = 1_000;
const MAX_LOG_SCAN = 20_000;
const BOOT_KEEP_DAYS = 30;

type ShareDoc = Pick<
  IDebugShare,
  | '_id'
  | 'hash'
  | 'sealed'
  | 'scope'
  | 'createdBy'
  | 'createdAt'
  | 'expiresAt'
  | 'revokedAt'
  | 'revokedReason'
  | 'lastUsedAt'
  | 'uses'
>;

function toShare(doc: ShareDoc): DebugShareRecord {
  return {
    id: doc._id.toString(),
    hash: doc.hash,
    ...(doc.sealed && { sealed: doc.sealed }),
    scope: doc.scope,
    ...(doc.createdBy && { createdBy: doc.createdBy }),
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt ?? null,
    revokedAt: doc.revokedAt ?? null,
    ...(doc.revokedReason && { revokedReason: doc.revokedReason }),
    lastUsedAt: doc.lastUsedAt ?? null,
    uses: doc.uses ?? 0,
  };
}

/** `<iso>|<objectId>`, base64url: the position of the oldest line of a page */
function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
}

function decodeCursor(cursor: string): { at: Date; id: string } | null {
  try {
    const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    const at = new Date(iso);
    if (Number.isNaN(at.getTime()) || !/^[a-f0-9]{24}$/.test(id ?? '')) {
      return null;
    }
    return { at, id };
  } catch {
    return null;
  }
}

export interface DebugStoreMethods {
  /** The switch while debug mode is on; null while it is off. */
  getDebugSetting(): Promise<DebugModeRecord | null>;
  saveDebugSetting(record: DebugModeRecord): Promise<void>;
  clearDebugSetting(): Promise<void>;

  createDebugShare(input: DebugShareCreate): Promise<DebugShareRecord>;
  /** The link for this code hash when it is neither revoked nor expired; null otherwise. */
  findValidDebugShare(hash: string, now?: Date): Promise<DebugShareRecord | null>;
  /** Counts one read of a link. */
  touchDebugShare(id: string, now?: Date): Promise<void>;
  /** Links newest first, ended ones included until they are purged. */
  listDebugShares(limit?: number): Promise<DebugShareRecord[]>;
  /** Ends one link; false when it was unknown or already ended. */
  revokeDebugShare(id: string, reason: string, now?: Date): Promise<boolean>;
  /** Ends every open link of a scope (all scopes when omitted); returns how many. */
  revokeDebugShares(
    filter: { scope?: DebugShareScope },
    reason: string,
    now?: Date,
  ): Promise<number>;

  /** Stores a batch of redacted lines; each leaves after `keepDays`. */
  insertDebugLogs(entries: DebugLogEntry[], keepDays: number): Promise<void>;
  /** Keeps the newest `maxLines`; returns how many older lines it removed. */
  pruneDebugLogs(maxLines: number): Promise<number>;
  /** Lines newest first, one page at a time. */
  queryDebugLogs(query: DebugLogQuery): Promise<DebugLogPage>;
  countDebugLogs(query: Omit<DebugLogQuery, 'limit' | 'before'>): Promise<number>;
  clearDebugLogs(): Promise<number>;

  recordDebugBoot(record: DebugBootRecord): Promise<void>;
  updateDebugBoot(bootId: string, patch: Partial<Omit<DebugBootRecord, 'bootId'>>): Promise<void>;
  /** Process starts, newest first. */
  listDebugBoots(limit?: number): Promise<DebugBootRecord[]>;

  /** Clip and video jobs created since `since`, by engine, with the latest failures. */
  summarizeDebugMediaJobs(params: { since: Date; limit?: number }): Promise<DebugMediaJobSummary>;
}

export function createDebugStoreMethods(mongoose: typeof import('mongoose')): DebugStoreMethods {
  const settings = () => mongoose.models.DebugSetting as Model<IDebugSetting>;
  const shares = () => mongoose.models.DebugShare as Model<IDebugShare>;
  const logs = () => mongoose.models.DebugLog as Model<IDebugLog>;
  const boots = () => mongoose.models.DebugBoot as Model<IDebugBoot>;
  const jobs = () => mongoose.models.MediaJob as Model<IMediaJob> | undefined;

  async function getDebugSetting(): Promise<DebugModeRecord | null> {
    const doc = await settings().findOne({ key: MODE_KEY }).lean();
    if (!doc) {
      return null;
    }
    return {
      level: doc.level,
      enabledBy: doc.enabledBy,
      enabledAt: doc.enabledAt,
      enabledUntil: doc.enabledUntil ?? null,
    };
  }

  async function saveDebugSetting(record: DebugModeRecord) {
    await settings().updateOne(
      { key: MODE_KEY },
      {
        $set: {
          level: record.level,
          enabledBy: record.enabledBy.slice(0, 200),
          enabledAt: record.enabledAt,
          enabledUntil: record.enabledUntil,
        },
      },
      { upsert: true },
    );
  }

  async function clearDebugSetting() {
    await settings().deleteOne({ key: MODE_KEY });
  }

  async function createDebugShare(input: DebugShareCreate) {
    const doc = await shares().create({
      hash: input.hash,
      ...(input.sealed && { sealed: input.sealed }),
      scope: input.scope,
      ...(input.createdBy && { createdBy: input.createdBy }),
      createdAt: new Date(),
      expiresAt: input.expiresAt,
      purgeAt: input.expiresAt ? new Date(input.expiresAt.getTime() + SHARE_PURGE_AFTER_MS) : null,
      uses: 0,
    });
    return toShare(doc.toObject());
  }

  async function findValidDebugShare(hash: string, now: Date = new Date()) {
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) {
      return null;
    }
    const doc = await shares()
      .findOne({
        hash,
        revokedAt: null,
        $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
      })
      .lean();
    return doc ? toShare(doc) : null;
  }

  async function touchDebugShare(id: string, now: Date = new Date()) {
    if (!mongoose.isValidObjectId(id)) {
      return;
    }
    await shares().updateOne({ _id: id }, { $set: { lastUsedAt: now }, $inc: { uses: 1 } });
  }

  async function listDebugShares(limit = 20) {
    const docs = await shares()
      .find({})
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(1, Math.trunc(limit)), 100))
      .lean();
    return docs.map(toShare);
  }

  async function revokeDebugShare(id: string, reason: string, now: Date = new Date()) {
    if (!mongoose.isValidObjectId(id)) {
      return false;
    }
    const result = await shares().updateOne(
      { _id: id, revokedAt: null },
      {
        $set: {
          revokedAt: now,
          revokedReason: reason.slice(0, 50),
          purgeAt: new Date(now.getTime() + SHARE_PURGE_AFTER_MS),
        },
      },
    );
    return result.modifiedCount > 0;
  }

  async function revokeDebugShares(
    filter: { scope?: DebugShareScope },
    reason: string,
    now: Date = new Date(),
  ) {
    const result = await shares().updateMany(
      { revokedAt: null, ...(filter.scope && { scope: filter.scope }) },
      {
        $set: {
          revokedAt: now,
          revokedReason: reason.slice(0, 50),
          purgeAt: new Date(now.getTime() + SHARE_PURGE_AFTER_MS),
        },
      },
    );
    return result.modifiedCount ?? 0;
  }

  async function insertDebugLogs(entries: DebugLogEntry[], keepDays: number) {
    if (entries.length === 0) {
      return;
    }
    const span = Math.max(1, keepDays) * DAY_MS;
    await logs().insertMany(
      entries.map((entry) => ({ ...entry, expiresAt: new Date(entry.at.getTime() + span) })),
      { ordered: false, lean: true },
    );
  }

  async function pruneDebugLogs(maxLines: number) {
    const keep = Math.max(1, Math.trunc(maxLines));
    const edge = await logs()
      .find({}, { at: 1 })
      .sort({ at: -1, _id: -1 })
      .skip(keep)
      .limit(1)
      .lean();
    if (edge.length === 0) {
      return 0;
    }
    const result = await logs().deleteMany({ at: { $lte: edge[0].at } });
    return result.deletedCount ?? 0;
  }

  function buildLogFilter(query: Omit<DebugLogQuery, 'limit' | 'before'>) {
    const filter: Record<string, unknown> = {};
    const at: Record<string, Date> = {};
    if (query.since instanceof Date && !Number.isNaN(query.since.getTime())) {
      at.$gte = query.since;
    }
    if (query.until instanceof Date && !Number.isNaN(query.until.getTime())) {
      at.$lte = query.until;
    }
    if (Object.keys(at).length > 0) {
      filter.at = at;
    }
    if (query.levels?.length) {
      filter.level = { $in: query.levels.slice(0, 10) };
    }
    if (query.sources?.length) {
      filter.source = { $in: query.sources.slice(0, 10) };
    }
    if (typeof query.bootId === 'string' && query.bootId) {
      filter.bootId = query.bootId.slice(0, 64);
    }
    const q = typeof query.q === 'string' ? query.q.trim().slice(0, 200) : '';
    if (q) {
      const pattern = new RegExp(escapeRegExp(q), 'i');
      filter.$or = [{ message: pattern }, { meta: pattern }, { route: pattern }];
    }
    return filter;
  }

  async function queryDebugLogs(query: DebugLogQuery): Promise<DebugLogPage> {
    const limit = Math.min(Math.max(1, Math.trunc(query.limit ?? 200)), MAX_LOG_PAGE);
    const filter = buildLogFilter(query);
    const cursor = query.before ? decodeCursor(query.before) : null;
    if (cursor) {
      const older = {
        $or: [
          { at: { $lt: cursor.at } },
          { at: cursor.at, _id: { $lt: new mongoose.Types.ObjectId(cursor.id) } },
        ],
      };
      Object.assign(filter, filter.$or ? { $and: [{ $or: filter.$or }, older] } : older);
      if (filter.$and) {
        delete filter.$or;
      }
    }
    const docs = await logs()
      .find(filter, { expiresAt: 0 })
      .sort({ at: -1, _id: -1 })
      .limit(limit + 1)
      .lean();
    const page = docs.slice(0, limit);
    const last = page[page.length - 1];
    return {
      lines: page.map((doc) => ({
        id: doc._id.toString(),
        at: doc.at,
        level: doc.level,
        source: doc.source,
        message: doc.message ?? '',
        ...(doc.meta && { meta: doc.meta }),
        ...(doc.traceId && { traceId: doc.traceId }),
        ...(doc.requestId && { requestId: doc.requestId }),
        ...(doc.route && { route: doc.route }),
        bootId: doc.bootId,
        ...(doc.version && { version: doc.version }),
      })),
      ...(docs.length > limit &&
        last && { nextCursor: encodeCursor(last.at, last._id.toString()) }),
    };
  }

  async function countDebugLogs(query: Omit<DebugLogQuery, 'limit' | 'before'>) {
    return logs().countDocuments(buildLogFilter(query), { limit: MAX_LOG_SCAN * 10 });
  }

  async function clearDebugLogs() {
    const result = await logs().deleteMany({});
    return result.deletedCount ?? 0;
  }

  async function recordDebugBoot(record: DebugBootRecord) {
    await boots().updateOne(
      { bootId: record.bootId },
      {
        $set: {
          ...record,
          expiresAt: new Date(record.startedAt.getTime() + BOOT_KEEP_DAYS * DAY_MS),
        },
      },
      { upsert: true },
    );
  }

  async function updateDebugBoot(bootId: string, patch: Partial<Omit<DebugBootRecord, 'bootId'>>) {
    const set: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) {
        set[key] = value;
      }
    }
    if (Object.keys(set).length === 0) {
      return;
    }
    await boots().updateOne({ bootId }, { $set: set });
  }

  async function listDebugBoots(limit = 20) {
    const docs = await boots()
      .find({}, { expiresAt: 0, _id: 0 })
      .sort({ startedAt: -1 })
      .limit(Math.min(Math.max(1, Math.trunc(limit)), 100))
      .lean();
    return docs.map((doc) => {
      const { bootId, ...rest } = doc as unknown as DebugBootRecord;
      return { bootId, ...rest };
    });
  }

  async function summarizeDebugMediaJobs({ since, limit = 20 }: { since: Date; limit?: number }) {
    const model = jobs();
    if (!model) {
      return { byEngine: [], recentFailures: [] };
    }
    const match = { createdAt: { $gte: since } };
    const [groups, failures] = await Promise.all([
      model.aggregate<{
        _id: { provider: string; kind: string; status: string; errorCode?: string | null };
        n: number;
      }>([
        { $match: match },
        {
          $group: {
            _id: {
              provider: '$provider',
              kind: '$kind',
              status: '$status',
              errorCode: '$errorCode',
            },
            n: { $sum: 1 },
          },
        },
      ]),
      model
        .find(
          { ...match, status: 'failed' },
          { provider: 1, kind: 1, errorCode: 1, stage: 1, createdAt: 1, updatedAt: 1 },
        )
        .sort({ createdAt: -1 })
        .limit(Math.min(Math.max(1, limit), 100))
        .lean(),
    ]);
    const byKey = new Map<string, DebugMediaJobSummary['byEngine'][number]>();
    for (const { _id, n } of groups) {
      const key = `${_id.provider}|${_id.kind}`;
      const row = byKey.get(key) ?? {
        provider: _id.provider,
        kind: _id.kind,
        total: 0,
        completed: 0,
        failed: 0,
        pending: 0,
        errorCodes: {},
      };
      row.total += n;
      if (_id.status === 'completed' || _id.status === 'failed' || _id.status === 'pending') {
        row[_id.status] += n;
      }
      if (_id.status === 'failed') {
        const code = _id.errorCode || 'unknown';
        row.errorCodes[code] = (row.errorCodes[code] ?? 0) + n;
      }
      byKey.set(key, row);
    }
    return {
      byEngine: [...byKey.values()].sort((a, b) => b.total - a.total),
      recentFailures: failures.map((doc) => {
        const row = doc as typeof doc & { createdAt: Date; updatedAt?: Date };
        return {
          id: row._id.toString(),
          provider: row.provider,
          kind: row.kind,
          ...(row.errorCode && { errorCode: row.errorCode }),
          ...(row.stage && { stage: row.stage }),
          createdAt: row.createdAt,
          ...(row.updatedAt && { updatedAt: row.updatedAt }),
        };
      }),
    };
  }

  return {
    getDebugSetting,
    saveDebugSetting,
    clearDebugSetting,
    createDebugShare,
    findValidDebugShare,
    touchDebugShare,
    listDebugShares,
    revokeDebugShare,
    revokeDebugShares,
    insertDebugLogs,
    pruneDebugLogs,
    queryDebugLogs,
    countDebugLogs,
    clearDebugLogs,
    recordDebugBoot,
    updateDebugBoot,
    listDebugBoots,
    summarizeDebugMediaJobs,
  };
}
