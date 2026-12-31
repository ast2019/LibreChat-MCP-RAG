import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { DebugLogEntry } from '~/types';
import {
  createDebugLogModel,
  createDebugBootModel,
  createDebugShareModel,
  createDebugSettingModel,
} from '~/models/debugStore';
import { createDebugStoreMethods } from './debugStore';

let mongoServer: MongoMemoryServer;
let methods: ReturnType<typeof createDebugStoreMethods>;

const HASH = (n: number) => n.toString(16).padStart(64, 'a');

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  createDebugSettingModel(mongoose);
  createDebugShareModel(mongoose);
  createDebugLogModel(mongoose);
  createDebugBootModel(mongoose);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer?.stop();
});

beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  methods = createDebugStoreMethods(mongoose);
});

describe('debug setting', () => {
  it('keeps the switch until it is cleared, also for a fresh set of methods', async () => {
    expect(await methods.getDebugSetting()).toBeNull();
    await methods.saveDebugSetting({
      level: 'debug',
      enabledBy: 'admin',
      enabledAt: new Date('2026-12-31T10:00:00Z'),
      enabledUntil: null,
    });
    const restarted = createDebugStoreMethods(mongoose);
    expect(await restarted.getDebugSetting()).toEqual({
      level: 'debug',
      enabledBy: 'admin',
      enabledAt: new Date('2026-12-31T10:00:00Z'),
      enabledUntil: null,
    });
    await restarted.clearDebugSetting();
    expect(await methods.getDebugSetting()).toBeNull();
  });
});

describe('debug shares', () => {
  it('finds an open link, not a revoked or expired one', async () => {
    const open = await methods.createDebugShare({
      hash: HASH(1),
      scope: 'session',
      expiresAt: null,
      createdBy: 'a1',
    });
    await methods.createDebugShare({
      hash: HASH(2),
      scope: 'standalone',
      expiresAt: new Date(Date.now() - 1000),
    });
    expect((await methods.findValidDebugShare(HASH(1)))?.id).toBe(open.id);
    expect(await methods.findValidDebugShare(HASH(2))).toBeNull();
    expect(await methods.findValidDebugShare('not-a-hash')).toBeNull();

    expect(await methods.revokeDebugShare(open.id, 'admin')).toBe(true);
    expect(await methods.revokeDebugShare(open.id, 'admin')).toBe(false);
    expect(await methods.findValidDebugShare(HASH(1))).toBeNull();
    const listed = await methods.listDebugShares();
    expect(listed).toHaveLength(2);
    expect(listed.find((row) => row.id === open.id)?.revokedReason).toBe('admin');
  });

  it('ends only the session links when debug mode goes off', async () => {
    await methods.createDebugShare({ hash: HASH(3), scope: 'session', expiresAt: null });
    await methods.createDebugShare({ hash: HASH(4), scope: 'standalone', expiresAt: null });
    expect(await methods.revokeDebugShares({ scope: 'session' }, 'debug_off')).toBe(1);
    expect(await methods.findValidDebugShare(HASH(3))).toBeNull();
    expect(await methods.findValidDebugShare(HASH(4))).not.toBeNull();
  });

  it('counts reads', async () => {
    const share = await methods.createDebugShare({
      hash: HASH(5),
      scope: 'session',
      expiresAt: null,
    });
    await methods.touchDebugShare(share.id);
    await methods.touchDebugShare(share.id);
    const [row] = await methods.listDebugShares();
    expect(row.uses).toBe(2);
    expect(row.lastUsedAt).toBeInstanceOf(Date);
  });
});

describe('debug logs', () => {
  const base = Date.parse('2026-12-31T12:00:00Z');
  const line = (minute: number, extra: Partial<DebugLogEntry> = {}): DebugLogEntry => ({
    at: new Date(base + minute * 60_000),
    level: 'info',
    source: 'debug',
    message: `line ${minute}`,
    bootId: 'boot-a',
    version: '0.40.75',
    ...extra,
  });

  it('pages newest first with a cursor and filters by time, level, source and text', async () => {
    await methods.insertDebugLogs(
      [
        line(1),
        line(2, { level: 'error', source: 'problems', message: 'OAuth handling failed' }),
        line(3, { bootId: 'boot-b' }),
        line(4, { level: 'warn', source: 'problems', meta: '{"route":"/api/mcp/tools"}' }),
        line(5),
      ],
      7,
    );
    const first = await methods.queryDebugLogs({ limit: 2 });
    expect(first.lines.map((row) => row.message)).toEqual(['line 5', 'line 4']);
    expect(first.nextCursor).toBeDefined();
    const second = await methods.queryDebugLogs({ limit: 2, before: first.nextCursor });
    expect(second.lines.map((row) => row.message)).toEqual(['line 3', 'OAuth handling failed']);
    const third = await methods.queryDebugLogs({ limit: 2, before: second.nextCursor });
    expect(third.lines.map((row) => row.message)).toEqual(['line 1']);
    expect(third.nextCursor).toBeUndefined();

    const since = await methods.queryDebugLogs({ since: new Date(base + 4 * 60_000) });
    expect(since.lines).toHaveLength(2);
    const errors = await methods.queryDebugLogs({ levels: ['error'] });
    expect(errors.lines.map((row) => row.message)).toEqual(['OAuth handling failed']);
    const problems = await methods.queryDebugLogs({ sources: ['problems'], q: 'mcp/tools' });
    expect(problems.lines.map((row) => row.message)).toEqual(['line 4']);
    const regexSafe = await methods.queryDebugLogs({ q: '(.*' });
    expect(regexSafe.lines).toHaveLength(0);
    expect(await methods.countDebugLogs({ bootId: 'boot-b' })).toBe(1);
  });

  it('keeps the newest lines under the cap and sets each line’s expiry', async () => {
    await methods.insertDebugLogs([line(1), line(2), line(3), line(4)], 7);
    expect(await methods.pruneDebugLogs(2)).toBe(2);
    const page = await methods.queryDebugLogs({});
    expect(page.lines.map((row) => row.message)).toEqual(['line 4', 'line 3']);
    const stored = await mongoose.models.DebugLog.findOne({}).lean<{
      at: Date;
      expiresAt: Date;
    }>();
    expect(stored!.expiresAt.getTime() - stored!.at.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
  });
});

describe('debug boots', () => {
  it('records starts and their end, newest first', async () => {
    await methods.recordDebugBoot({
      bootId: 'b1',
      version: '0.40.74',
      node: 'v20',
      pid: 1,
      startedAt: new Date('2026-12-31T08:00:00Z'),
      lastSeenAt: new Date('2026-12-31T08:00:00Z'),
      endReason: 'running',
    });
    await methods.recordDebugBoot({
      bootId: 'b2',
      version: '0.40.75',
      node: 'v20',
      pid: 1,
      startedAt: new Date('2026-12-31T09:00:00Z'),
      lastSeenAt: new Date('2026-12-31T09:00:00Z'),
      endReason: 'running',
    });
    await methods.updateDebugBoot('b1', { endReason: 'shutdown', endedAt: new Date() });
    const boots = await methods.listDebugBoots();
    expect(boots.map((boot) => boot.bootId)).toEqual(['b2', 'b1']);
    expect(boots[1].endReason).toBe('shutdown');
  });
});
