import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createModels, createMethods } from '@librechat/data-schemas';
import type { Response } from 'express';
import { createDebugRuntime } from './runtime';

/**
 * Debug mode across a restart: a second runtime on the same database (what a new process
 * builds) finds the switch still on, the share link still open and the lines the first one
 * stored, marked with the first start's id.
 */

let mongoServer: MongoMemoryServer;

function mockRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      this.headers[name] = value;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };
  return res;
}

const makeRuntime = () =>
  createDebugRuntime({
    db: createMethods(mongoose),
    version: '0.40.75',
    env: {},
    pingMongo: () => mongoose.connection.db!.admin().ping(),
  });

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  createModels(mongoose);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer?.stop();
});

beforeEach(async () => {
  await mongoose.connection.dropDatabase();
});

describe('debug mode persistence across a restart', () => {
  it('keeps the switch, the share link and the stored lines for the next process', async () => {
    const first = makeRuntime();
    await first.startBoot();
    await first.debugMode.enable({ level: 'debug', by: 'owner' });

    const minted = mockRes();
    await first.shares.mintShare(
      { body: {}, user: { id: 'admin1' } } as never,
      minted as unknown as Response,
    );
    expect(minted.statusCode).toBe(201);
    const { code, expiresAt, scope } = minted.body as {
      code: string;
      expiresAt: string | null;
      scope: string;
    };
    expect(expiresAt).toBeNull();
    expect(scope).toBe('session');

    first.persistLine(
      {
        at: new Date().toISOString(),
        level: 'error',
        message: '[MCP][User: 6b254f4baf8c4bf46a1dfe39] OAuth handling failed',
        meta: JSON.stringify({ serverName: 'github', request_path: '/api/mcp/tools' }),
        requestId: 'fbeefd8814a13f177724173f097e8bba',
      },
      'problems',
    );
    first.persistLine(
      { at: new Date().toISOString(), level: 'debug', message: 'before the restart' },
      'debug',
    );
    await first.shutdown();

    const second = makeRuntime();
    expect(second.identity.bootId).not.toBe(first.identity.bootId);
    const state = await second.debugMode.getState();
    expect(state).toMatchObject({ enabled: true, level: 'debug', enabledUntil: null });
    await second.startBoot();
    await second.flushStore();

    const read = mockRes();
    await second.shares.fetchShare(
      { params: { code }, query: {} } as never,
      read as unknown as Response,
    );
    expect(read.statusCode).toBe(200);
    const report = read.body as {
      bootId: string;
      logs: { lines: Array<{ message: string; bootId: string }> };
      problems: Array<{ code: string }>;
      sections: {
        boots: { history: Array<{ bootId: string; cause: string; endReason: string }> };
        features: { mcp: Array<{ server: string; kind: string }> };
      };
    };
    expect(report.bootId).toBe(second.identity.bootId);
    const before = report.logs.lines.find((line) => line.message === 'before the restart');
    expect(before?.bootId).toBe(first.identity.bootId);
    expect(report.logs.lines.some((line) => line.bootId === second.identity.bootId)).toBe(true);
    expect(report.sections.features.mcp[0]).toMatchObject({
      server: 'github',
      kind: 'oauth_failed',
    });
    expect(report.problems.map((problem) => problem.code)).toContain('mcp_oauth_failed');
    const [current, previous] = report.sections.boots.history;
    expect(current).toMatchObject({ bootId: second.identity.bootId, cause: 'restart' });
    expect(previous).toMatchObject({ bootId: first.identity.bootId, endReason: 'shutdown' });

    await second.shutdown();
  });

  it('reads a start that never wrote its end as killed', async () => {
    const first = makeRuntime();
    await first.startBoot();
    const second = makeRuntime();
    await second.startBoot();
    const [current, previous] = await second.tracker.history();
    expect(previous.endReason).toBe('killed_unknown');
    expect(current.cause).toBe('killed_unknown');
    await Promise.all([first.shutdown(), second.shutdown()]);
  });

  it('ends the session links when debug mode is turned off, not the standalone ones', async () => {
    const runtime = makeRuntime();
    const standalone = mockRes();
    await runtime.shares.mintShare({ body: {} } as never, standalone as unknown as Response);
    expect(standalone.body).toMatchObject({ scope: 'standalone' });
    expect((standalone.body as { expiresAt: string }).expiresAt).not.toBeNull();

    await runtime.debugMode.enable({ by: 'owner' });
    const session = mockRes();
    await runtime.shares.mintShare({ body: {} } as never, session as unknown as Response);

    const listed = mockRes();
    await runtime.shares.listShares({} as never, listed as unknown as Response);
    const shares = (listed.body as { shares: Array<{ active: boolean; code?: string }> }).shares;
    expect(shares).toHaveLength(2);
    expect(shares.every((share) => share.active)).toBe(true);

    await runtime.debugMode.disable();
    await runtime.endSessionShares();

    const sessionRead = mockRes();
    await runtime.shares.fetchShare(
      { params: { code: (session.body as { code: string }).code }, query: {} } as never,
      sessionRead as unknown as Response,
    );
    expect(sessionRead.statusCode).toBe(404);
    const standaloneRead = mockRes();
    await runtime.shares.fetchShare(
      {
        params: { code: (standalone.body as { code: string }).code },
        query: { section: 'app' },
      } as never,
      standaloneRead as unknown as Response,
    );
    expect(standaloneRead.statusCode).toBe(200);
    expect(Object.keys((standaloneRead.body as { sections: object }).sections)).toEqual(['app']);
    await runtime.shutdown();
  });
});
