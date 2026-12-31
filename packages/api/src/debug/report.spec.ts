import winston from 'winston';
import type { DebugBootRecord, DebugLogEntry } from '@librechat/data-schemas';
import type { DebugLine } from './analyze';
import type { DebugMode } from './mode';
import {
  findProblems,
  parseSince,
  rankProblems,
  parseReportParams,
  resolveDebugSettings,
  createDebugReportBuilder,
  DEFAULT_DEBUG_SETTINGS,
} from './report';
import {
  groupErrors,
  groupMcpIssues,
  collectExceptions,
  fingerprintMessage,
  summarizeModelRuns,
} from './analyze';
import { createDebugCaptureTransport, SystemLogBuffer, toDebugLogLine } from './capture';
import { createProcessMonitor, createRequestStats, normalizeRoute } from './metrics';
import { createDebugShareHandlers, createMemoryDebugShareStore } from './share';
import { createDebugProbes, hasModel, withDebugTimeout } from './probes';
import { describeBoots, inferSilentEnd } from './boot';
import { createDebugLogWriter } from './persist';
import { checkConfigSanity } from './sanity';
import { maskShareLogText } from './redact';
import { createDebugMode } from './mode';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 31, 13, minute)).toISOString();

/** The repeated MCP lines of the live sample (2026-12-31), as the share showed them. */
const MCP_SAMPLE: DebugLine[] = ['6b254f4baf8c4bf46a1dfe39', '6b1390dbcc79fed3946c517a'].flatMap(
  (user, index) => [
    {
      at: at(index * 10),
      level: 'warn',
      message: `[MCP][User: ${user}] OAuth authentication error detected`,
      meta: `{"userId":"${user}","requestId":"r${index}","request_id":"r${index}","request_method":"GET","request_path":"/api/mcp/tools"}`,
    },
    {
      at: at(index * 10 + 1),
      level: 'error',
      message: `[MCP][User: ${user}] OAuth handling failed`,
      meta: `{"userId":"${user}","requestId":"r${index}","request_id":"r${index}","request_method":"GET","request_path":"/api/mcp/tools"}`,
    },
    {
      at: at(index * 10 + 1),
      level: 'error',
      message: `[MCP][User: ${user}] Connection failed`,
      meta: `{"userId":"${user}","request_id":"r${index}","request_method":"GET","request_path":"/api/mcp/tools"}`,
    },
  ],
);

describe('redaction', () => {
  it('masks what the logger misses: phones, secret fields, long hex and GitHub keys', () => {
    const text = maskShareLogText(
      'otp for 09121234567 {"password":"hunter2","token":"abc"} ' +
        `secret=${'a'.repeat(64)} key ghp_${'x'.repeat(30)} request 0977585a4147ffbf5e5f1c4dfa1c8a61 user 6b1390dbcc79fed3946c517a`,
    );
    expect(text).not.toContain('09121234567');
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('"abc"');
    expect(text).not.toContain('a'.repeat(64));
    expect(text).not.toContain('x'.repeat(30));
    expect(text).toContain('0977585a4147ffbf5e5f1c4dfa1c8a61');
    expect(text).toContain('6b1390dbcc79fed3946c517a');
  });

  it('keeps no message text in a captured line and drops config dumps', () => {
    const line = toDebugLogLine({
      level: 'debug',
      message: '[BaseClient] userMessage',
      text: 'what the user wrote',
      prompt: 'a prompt',
      tokenCount: 12,
      request_id: 'req1',
      request_method: 'POST',
      request_path: '/api/agents/chat/65f0c2a1b2c3d4e5f6a7b8c9',
    } as never);
    expect(line.meta).not.toContain('what the user wrote');
    expect(line.meta).not.toContain('a prompt');
    expect(line.meta).toContain('tokenCount');
    expect(line.requestId).toBe('req1');
    expect(line.route).toBe('POST /api/agents/chat/:id');

    const dump = toDebugLogLine({
      level: 'info',
      message: `{ "version": "1.3.18", ${'x'.repeat(500)} }`,
    } as never);
    expect(dump.message).toMatch(/^\[JSON omitted: \d+ chars\]$/);
    const config = toDebugLogLine({
      level: 'debug',
      message: 'Custom config:',
      registration: { phone: { template: '${KAVENEGAR_TEMPLATE}' } },
    } as never);
    expect(config.meta).toBeUndefined();
  });
});

describe('grouping', () => {
  it('merges the same message for different users into one fingerprint', () => {
    expect(fingerprintMessage('[MCP][User: 6b254f4baf8c4bf46a1dfe39] OAuth handling failed')).toBe(
      fingerprintMessage('[MCP][User: 6b1390dbcc79fed3946c517a] OAuth handling failed'),
    );
    const groups = groupErrors(MCP_SAMPLE);
    const failed = groups.find((group) => group.fingerprint.includes('OAuth handling failed'));
    expect(failed).toMatchObject({
      level: 'error',
      count: 2,
      firstSeen: at(1),
      lastSeen: at(11),
      sampleRequestId: 'r1',
      routes: [{ route: 'GET /api/mcp/tools', count: 2 }],
    });
    expect(groups[0].level).toBe('error');
  });

  it('groups MCP failures by server and kind, with a hint, without listing users', () => {
    const named = MCP_SAMPLE.map((line) => ({
      ...line,
      meta: line.meta?.replace('{', '{"serverName":"github",'),
    }));
    const mcp = groupMcpIssues(named);
    const oauth = mcp.find((group) => group.kind === 'oauth_failed');
    expect(oauth).toMatchObject({ server: 'github', count: 2, users: 2 });
    expect(oauth?.hint).toMatch(/tools listing/);
    expect(JSON.stringify(mcp)).not.toContain('6b254f4baf8c4bf46a1dfe39');
    expect(groupMcpIssues(MCP_SAMPLE)[0].server).toBe('unknown');
  });

  it('keeps the stack of uncaught exceptions', () => {
    const exceptions = collectExceptions([
      {
        at: at(5),
        level: 'error',
        message:
          'Unhandled promise rejection. The app will continue running.\nError: boom\n    at run (/app/api/server/x.js:10:5)\n    at next (/app/node_modules/@scope/pkg/y.js:1:2)',
      },
      { at: at(6), level: 'error', message: 'something else' },
    ]);
    expect(exceptions).toHaveLength(1);
    expect(exceptions[0].stack).toEqual([
      'at run (/app/api/server/x.js:10:5)',
      'at next (/app/node_modules/@scope/pkg/y.js:1:2)',
    ]);
  });

  it('reads model speed and flags local models', () => {
    const runs = summarizeModelRuns([
      {
        at: at(1),
        level: 'debug',
        message: '[agents:graph] LLM call complete (10.00s)',
        meta: '{"output_tokens":200,"elapsedSeconds":10,"provider":"ollama","model":"hivegpt-local"}',
      },
      {
        at: at(2),
        level: 'debug',
        message: '[agents:graph] LLM call complete (12.41s)',
        meta: '{"output_tokens":509,"elapsedSeconds":12.41,"provider":"openrouter","agentId":"OpenRouter__~openai/gpt"}',
      },
    ]);
    expect(runs[0]).toMatchObject({ model: 'hivegpt-local', local: true, avgTokensPerSecond: 20 });
    expect(runs[0].avgTtftMs).toBeNull();
    expect(runs[1].local).toBe(false);
  });
});

describe('problems', () => {
  const empty = {
    debugEnabled: true,
    probes: null,
    processStats: null,
    requests: createRequestStats().snapshot(),
    boots: [],
    config: [],
    errorGroups: [],
    exceptions: [],
    mcp: [],
    modelErrors: [],
    billing: [],
    clipFailures: 0,
    now: Date.now(),
  };

  it('ranks a dead database above an MCP listing failure', () => {
    const problems = findProblems({
      ...empty,
      probes: {
        checkedAt: '',
        cached: false,
        probes: {
          mongo: {
            id: 'mongo',
            configured: true,
            ok: false,
            error: 'timeout',
            checkedAt: '',
            hints: ['down'],
          },
        },
      },
      mcp: groupMcpIssues(MCP_SAMPLE),
    });
    expect(problems[0]).toMatchObject({
      code: 'dependency_down',
      severity: 'critical',
      section: 'dependencies',
    });
    expect(problems.map((problem) => problem.code)).toContain('mcp_oauth_failed');
    expect(problems.find((problem) => problem.code === 'mcp_oauth_failed')?.severity).toBe('low');
  });

  it('says when debug mode is off and sorts by severity then count', () => {
    expect(findProblems({ ...empty, debugEnabled: false }).map((problem) => problem.code)).toEqual([
      'debug_off',
    ]);
    const ranked = rankProblems([
      { code: 'a', severity: 'low', section: 'x', title: '', hint: '', count: 9 },
      { code: 'b', severity: 'high', section: 'x', title: '', hint: '', count: 1 },
      { code: 'c', severity: 'high', section: 'x', title: '', hint: '', count: 5 },
    ]);
    expect(ranked.map((problem) => problem.code)).toEqual(['c', 'b', 'a']);
  });
});

describe('share filters', () => {
  const now = Date.parse('2026-12-31T15:00:00Z');

  it('reads since, level, section, q, cursor and limit', () => {
    expect(parseSince('2h', now)?.toISOString()).toBe('2026-12-31T13:00:00.000Z');
    expect(parseSince('7d', now)?.toISOString()).toBe('2026-12-24T15:00:00.000Z');
    expect(parseSince('2026-12-31T10:00:00Z', now)?.toISOString()).toBe('2026-12-31T10:00:00.000Z');
    expect(parseSince('soon', now)).toBeUndefined();
    expect(
      parseReportParams(
        {
          since: '30m',
          level: 'warn',
          section: 'errors,bogus,logs',
          q: ' OAuth ',
          cursor: 'abc$',
          limit: '5000',
        },
        now,
      ),
    ).toEqual({
      since: new Date(now - 30 * 60_000),
      levels: ['error', 'warn'],
      sections: ['errors', 'logs'],
      q: 'OAuth',
      limit: 1000,
    });
  });

  it('passes the filters to the store and returns only the asked sections', async () => {
    const queries: unknown[] = [];
    const stored: DebugLogEntry & { id: string } = {
      id: '65f0c2a1b2c3d4e5f6a7b8c9',
      at: new Date(now - 60_000),
      level: 'error',
      source: 'problems',
      message: 'boom for 09121234567',
      bootId: 'b1',
    };
    const builder = createDebugReportBuilder({
      identity: { bootId: 'b2', startedAt: new Date(now), node: 'v20', pid: 1, version: '0.40.75' },
      debugMode: {
        getState: async () => ({
          enabled: true,
          level: 'debug',
          enabledUntil: null,
          enabledBy: 'a',
        }),
      } as unknown as DebugMode,
      probes: { run: async () => ({ checkedAt: '', cached: true, probes: {} }) },
      processMonitor: createProcessMonitor(),
      requests: createRequestStats(),
      settings: () => DEFAULT_DEBUG_SETTINGS,
      logs: {
        queryDebugLogs: async (query) => {
          queries.push(query);
          return { lines: [stored], nextCursor: 'NEXTCURSOR1' };
        },
        countDebugLogs: async () => 42,
      },
      env: {},
      now: () => now,
    });
    const report = (await builder.build(
      parseReportParams(
        { since: '1h', level: 'error', section: 'logs', q: 'boom', limit: '1' },
        now,
      ),
    )) as {
      sections: Record<string, unknown>;
      logs: {
        lines: Array<{ message: string; bootId: string }>;
        total: number;
        nextCursor: string;
      };
    };
    expect(Object.keys(report.sections)).toEqual([]);
    expect(report.logs.total).toBe(42);
    expect(report.logs.nextCursor).toBe('NEXTCURSOR1');
    expect(report.logs.lines[0]).toMatchObject({ bootId: 'b1' });
    expect(report.logs.lines[0].message).not.toContain('09121234567');
    expect(queries[0]).toEqual({
      since: new Date(now - 3_600_000),
      levels: ['error'],
      q: 'boom',
      limit: 1,
    });
  });

  it('refuses a link without expiry while debug mode is off and expires timed links', async () => {
    let clock = 1_000_000;
    const store = createMemoryDebugShareStore(() => clock);
    const handlers = createDebugShareHandlers({
      store,
      buildSnapshot: async () => ({ notes: [] }),
      isDebugOn: async () => false,
      now: () => clock,
    });
    const res = () => {
      const out = {
        statusCode: 200,
        body: undefined as unknown,
        status(code: number) {
          out.statusCode = code;
          return out;
        },
        json(body: unknown) {
          out.body = body;
          return out;
        },
      };
      return out;
    };
    const refused = res();
    await handlers.mintShare({ body: { ttlMs: null } } as never, refused as never);
    expect(refused.statusCode).toBe(400);
    const timed = res();
    await handlers.mintShare({ body: { ttlMs: 120_000 } } as never, timed as never);
    const { code, id } = timed.body as { code: string; id: string };
    const open = res();
    await handlers.fetchShare({ params: { code }, query: {} } as never, open as never);
    expect(open.statusCode).toBe(200);
    clock += 121_000;
    const late = res();
    await handlers.fetchShare({ params: { code }, query: {} } as never, late as never);
    expect(late.statusCode).toBe(404);
    const revoke = res();
    await handlers.revokeShare({ params: { id } } as never, revoke as never);
    expect(revoke.statusCode).toBe(200);
  });
});

describe('probes', () => {
  it('answers within the limit when a service hangs, and caches the run', async () => {
    const hanging = ((_url: string, init?: RequestInit) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'TimeoutError';
          reject(error);
        });
      })) as unknown as typeof fetch;
    const probes = createDebugProbes({
      env: { RAG_API_URL: 'http://rag_api:8000', SEARXNG_INSTANCE_URL: 'http://searxng:8080' },
      fetchImpl: hanging,
      timeoutMs: () => 200,
      cacheMs: () => 10_000,
      pingMongo: () => new Promise(() => undefined),
    });
    const started = Date.now();
    const run = await probes.run();
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(run.probes.rag_api).toMatchObject({
      configured: true,
      ok: false,
      error: 'timeout',
      urlHost: 'rag_api',
    });
    expect(run.probes.mongo).toMatchObject({ ok: false, error: 'timeout' });
    expect(run.probes.voices).toMatchObject({ configured: false, ok: null });
    expect(run.probes.openrouter.configured).toBe(false);
    expect((await probes.run()).cached).toBe(true);
  });

  it('reads Ollama models and flags a missing required one', async () => {
    const fetchImpl = (async (url: string) => ({
      ok: true,
      status: 200,
      json: async () =>
        url.endsWith('/api/tags')
          ? {
              models: [
                {
                  name: 'hivegpt-local:latest',
                  size: 2 * 1024 ** 3,
                  details: { parameter_size: '26B' },
                },
              ],
            }
          : {
              models: [
                {
                  name: 'hivegpt-local:latest',
                  size: 18 * 1024 ** 3,
                  expires_at: '2026-12-31T16:00:00Z',
                },
              ],
            },
    })) as unknown as typeof fetch;
    const probes = createDebugProbes({
      env: {},
      fetchImpl,
      ollamaUrl: () => 'http://ollama:11434/v1',
    });
    const { probes: result } = await probes.run();
    expect(result.ollama.ok).toBe(false);
    expect(result.ollama.error).toBe('missing_models');
    expect(result.ollama.details).toMatchObject({
      required: [
        { name: 'hivegpt-local', installed: true },
        { name: 'hivegpt-uncensored', installed: false },
      ],
      loaded: [{ name: 'hivegpt-local:latest', ramGb: 18, expiresAt: '2026-12-31T16:00:00Z' }],
    });
    expect(hasModel(['gemma:26b'], 'gemma')).toBe(true);
  });

  it('times out a promise that never settles', async () => {
    await expect(withDebugTimeout(new Promise(() => undefined), 20)).rejects.toMatchObject({
      name: 'TimeoutError',
    });
  });
});

describe('log writer', () => {
  it('batches lines into one write, drops past the queue cap and reports a failure once', async () => {
    const inserts: number[] = [];
    let fail = false;
    const onError = jest.fn();
    const writer = createDebugLogWriter({
      sink: {
        insertDebugLogs: async (entries) => {
          if (fail) {
            throw new Error('down');
          }
          inserts.push(entries.length);
        },
        pruneDebugLogs: async () => 0,
      },
      settings: () => ({ retentionDays: 7, maxLogLines: 1000 }),
      flushMs: 60_000,
      batchSize: 100,
      maxQueue: 3,
      onError,
    });
    const line = (message: string): DebugLogEntry => ({
      at: new Date(),
      level: 'info',
      source: 'debug',
      message,
      bootId: 'b',
    });
    for (const message of ['a', 'b', 'c', 'd']) {
      writer.push(line(message));
    }
    await writer.flush();
    expect(inserts).toEqual([3]);
    expect(writer.stats()).toMatchObject({ written: 3, dropped: 1 });
    fail = true;
    writer.push(line('e'));
    await writer.flush();
    writer.push(line('f'));
    await writer.flush();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(writer.stats().failedWrites).toBe(2);
    await writer.close();
  });

  it('stores what the capture keeps: problems always, the rest only while on', async () => {
    const mode = createDebugMode({
      store: {
        get: async () => undefined,
        set: async () => undefined,
        delete: async () => undefined,
      },
    });
    await mode.getState();
    const kept: Array<[string, string]> = [];
    const log = winston.createLogger({
      level: 'silly',
      transports: [
        createDebugCaptureTransport(
          mode,
          new SystemLogBuffer(),
          new SystemLogBuffer(),
          (line, source) => kept.push([line.message, source]),
        ),
      ],
    });
    log.info('quiet');
    log.error('broken');
    log.warn('[debug/store] Could not store debug lines');
    await mode.enable({ level: 'info', by: 'a' });
    log.info('now kept');
    expect(kept).toEqual([
      ['broken', 'problems'],
      ['now kept', 'debug'],
    ]);
  });
});

describe('boots and requests', () => {
  const boot = (patch: Partial<DebugBootRecord>): DebugBootRecord => ({
    bootId: 'b',
    node: 'v20',
    pid: 1,
    startedAt: new Date('2026-12-31T10:00:00Z'),
    lastSeenAt: new Date('2026-12-31T10:05:00Z'),
    ...patch,
  });

  it('reads a silent end near the memory limit as out of memory, and a new version as a deploy', () => {
    expect(inferSilentEnd(boot({ lastHeapUsedMb: 5900, heapLimitMb: 6144 })).reason).toBe(
      'oom_suspected',
    );
    expect(inferSilentEnd(boot({ lastHeapUsedMb: 500, heapLimitMb: 6144 })).reason).toBe(
      'killed_unknown',
    );
    const views = describeBoots(
      [
        boot({ bootId: 'b3', version: '0.40.75' }),
        boot({ bootId: 'b2', version: '0.40.74', endReason: 'shutdown' }),
        boot({ bootId: 'b1', version: '0.40.74', endReason: 'shutdown' }),
      ],
      'b3',
    );
    expect(views.map((view) => view.cause)).toEqual(['deploy', 'restart', 'first']);
    expect(views[0].current).toBe(true);
  });

  it('keeps ids and share codes out of routes and reports percentiles and 5xx', () => {
    expect(normalizeRoute('/api/debug/share/pzbkD098n4N-c7oNRR9yCfOOwvUcePK6')).toBe(
      '/api/debug/share/:id',
    );
    expect(normalizeRoute('/api/debug/share/abcdefghijklmnopqrstuvwxyzABCDEF')).toBe(
      '/api/debug/share/:id',
    );
    expect(normalizeRoute('/api/convos/65f0c2a1b2c3d4e5f6a7b8c9?x=1')).toBe('/api/convos/:id');
    expect(normalizeRoute('/api/mcp/tools')).toBe('/api/mcp/tools');
    const stats = createRequestStats();
    for (let i = 1; i <= 20; i++) {
      stats.record({
        method: 'GET',
        route: '/api/x',
        status: i === 20 ? 500 : 200,
        ms: i * 10,
        requestId: `r${i}`,
      });
    }
    stats.record({ method: 'GET', route: '/api/stream', status: 200, ms: 99_999, stream: true });
    const snap = stats.snapshot();
    expect(snap).toMatchObject({ total: 21, c5xx: 1, p50Ms: 100, p95Ms: 190 });
    expect(snap.routes[0]).toMatchObject({
      route: 'GET /api/x',
      c5xx: 1,
      sampleErrorRequestId: 'r20',
    });
    expect(snap.slowest[0].ms).toBe(200);
  });

  it('names missing variables by feature, never their values', () => {
    const rows = checkConfigSanity({
      OPENROUTER_KEY: 'sk-secret',
      BROWSER_SERVICE_URL: 'http://browser:3100',
    });
    expect(rows.find((row) => row.feature === 'hosted_models')?.status).toBe('ok');
    expect(rows.find((row) => row.feature === 'browser')).toEqual({
      feature: 'browser',
      status: 'partial',
      missing: ['BROWSER_SERVICE_TOKEN'],
    });
    expect(rows.find((row) => row.feature === 'payments')?.status).toBe('off');
    expect(JSON.stringify(rows)).not.toContain('sk-secret');
  });

  it('clamps the debug settings from the config', () => {
    expect(resolveDebugSettings({ retentionDays: 500, probeTimeoutMs: 10 })).toMatchObject({
      retentionDays: 90,
      probeTimeoutMs: 500,
      maxLogLines: DEFAULT_DEBUG_SETTINGS.maxLogLines,
    });
  });
});
