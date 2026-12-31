import { PassThrough } from 'node:stream';
import type { AppConfig } from '@librechat/data-schemas';
import type { Response } from 'express';
import type { HermesServiceClient, HermesServiceInstance, HermesTransport } from './client';
import type { ServerRequest } from '~/types/http';
import {
  canUseHermes,
  getHermesConfig,
  getHermesService,
  getHermesStartupConfig,
  resolveUserHermesAccess,
} from './config';
import { createHermesServiceClient, HermesServiceError } from './client';
import { createHermesUserHandlers, toHermesStatus } from './user';
import { createSseReader, toHermesStreamEvent } from './stream';
import { mintHermesLlmKey, readHermesLlmKey } from './token';
import { createHermesAdminHandlers } from './admin';
import { getHermesShareSection } from './debug';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const USER_ID = '65f0c0ffee0000000000abcd';
const OTHER_ID = '65f0c0ffee0000000000dcba';
const TOKEN = 't'.repeat(64);
const ENV = { HERMES_SERVICE_SOCKET: '/run/hermes/control.sock', HERMES_SERVICE_TOKEN: TOKEN };

const appConfig = (hermes: Record<string, unknown> = { enabled: true }, packs: unknown[] = []) =>
  ({ hermes, balance: { enabled: true, packs } }) as unknown as AppConfig;

const instance = (over: Partial<HermesServiceInstance> = {}): HermesServiceInstance => ({
  owner: USER_ID,
  state: 'ready',
  rss: 300 * 1024 * 1024,
  cpu: 12,
  processes: 3,
  disk: 1024,
  startedAt: 1,
  lastActiveAt: 2,
  ...over,
});

function fakeClient(over: Partial<HermesServiceClient> = {}): jest.Mocked<HermesServiceClient> {
  return {
    status: jest.fn(async () => ({
      load: { at: 5, ram: { percent: 40, used: 4, total: 10 }, cpu: 20, container: null },
      instances: [instance()],
    })),
    instance: jest.fn(async () => ({ instance: instance(), hasData: true })),
    start: jest.fn(async () => instance()),
    chat: jest.fn(),
    stop: jest.fn(async () => true),
    wipe: jest.fn(async () => true),
    ...over,
  } as jest.Mocked<HermesServiceClient>;
}

type FakeRes = Response & { statusCode: number; body?: unknown; text: () => string };

function fakeRes(): FakeRes {
  const res = new PassThrough() as unknown as FakeRes;
  const chunks: string[] = [];
  const raw = res as unknown as PassThrough;
  raw.on('data', (chunk: Buffer) => chunks.push(chunk.toString()));
  res.status = jest.fn((code: number) => {
    res.statusCode = code;
    return res;
  }) as unknown as FakeRes['status'];
  res.json = jest.fn((body: unknown) => {
    res.body = body;
    return res;
  }) as unknown as FakeRes['json'];
  res.writeHead = jest.fn((code: number) => {
    res.statusCode = code;
    return res;
  }) as unknown as FakeRes['writeHead'];
  res.text = () => chunks.join('');
  return res;
}

const request = (user: Record<string, unknown> | undefined, config: AppConfig, body?: unknown) =>
  ({ user, config, body }) as unknown as ServerRequest;

describe('Hermes access', () => {
  it('is off by default at the schema level, with the owner’s limits', () => {
    const config = getHermesConfig(undefined);
    expect(config.enabled).toBe(false);
    expect(config.idleMinutes).toBe(15);
    expect(config.capacity).toEqual({ ram: 85, cpu: 90 });
    expect(config.instance).toEqual({ memoryMb: 1536, cpus: 1, pids: 256, diskMb: 2048 });
  });

  it('lets admins in always, others only through their own switch or their pack', () => {
    const packs = [{ id: 'pro', label: 'Pro', credits: 1, grants: { hermes: true } }];
    const config = appConfig({ enabled: true }, packs);
    expect(resolveUserHermesAccess({ role: 'ADMIN', hermesAccess: false }, config)).toEqual({
      allowed: true,
      source: 'admin',
    });
    expect(resolveUserHermesAccess({ role: 'USER' }, config)).toEqual({
      allowed: false,
      source: 'rule',
    });
    expect(resolveUserHermesAccess({ role: 'USER', hermesAccess: true }, config).allowed).toBe(
      true,
    );
    expect(resolveUserHermesAccess({ role: 'USER', packId: 'pro' }, config)).toEqual({
      allowed: true,
      source: 'pack',
    });
    expect(
      resolveUserHermesAccess({ role: 'USER', packId: 'pro', hermesAccess: false }, config).allowed,
    ).toBe(false);
  });

  it('needs the yaml switch and the supervisor socket with a long token', () => {
    expect(getHermesService(ENV)).toEqual({ socketPath: ENV.HERMES_SERVICE_SOCKET, token: TOKEN });
    expect(getHermesService({ ...ENV, HERMES_SERVICE_TOKEN: 'short' })).toBeNull();
    expect(getHermesService({ ...ENV, HERMES_SERVICE_SOCKET: 'relative.sock' })).toBeNull();
    expect(getHermesStartupConfig(appConfig(), ENV)).toEqual({ enabled: true });
    expect(getHermesStartupConfig(appConfig({ enabled: false }), ENV)).toEqual({ enabled: false });
    expect(getHermesStartupConfig(appConfig(), {})).toEqual({ enabled: false });
    expect(canUseHermes({ role: 'USER', hermesAccess: true }, appConfig(), ENV)).toBe(true);
    expect(canUseHermes({ role: 'USER' }, appConfig(), ENV)).toBe(false);
  });
});

describe('Hermes model key', () => {
  it('names the user and is refused when tampered with or signed by another token', () => {
    const key = mintHermesLlmKey(USER_ID, TOKEN);
    expect(readHermesLlmKey(key, TOKEN)).toBe(USER_ID);
    expect(readHermesLlmKey(key.replace(USER_ID, OTHER_ID), TOKEN)).toBeNull();
    expect(readHermesLlmKey(key, 'u'.repeat(64))).toBeNull();
    expect(readHermesLlmKey('garbage', TOKEN)).toBeNull();
    expect(readHermesLlmKey(undefined, TOKEN)).toBeNull();
  });
});

describe('Hermes stream', () => {
  it('keeps answer text, tool starts and the end, and drops tool output and keepalives', () => {
    const reader = createSseReader();
    const events = [
      ...reader.push(
        ': keepalive\n\nevent: response.output_text.delta\ndata: {"type":"response.output_text.delta","del',
      ),
      ...reader.push('ta":"سلام"}\n\n'),
      ...reader.push(
        'data: {"type":"response.output_item.added","item":{"type":"function_call","name":"terminal"}}\n\n',
      ),
      ...reader.push(
        'data: {"type":"response.output_item.added","item":{"type":"function_call_output","output":"secret"}}\n\n',
      ),
      ...reader.push('data: {"type":"response.completed"}\n\n'),
    ];
    expect(events.map(toHermesStreamEvent).filter(Boolean)).toEqual([
      { type: 'delta', text: 'سلام' },
      { type: 'tool', name: 'terminal' },
      { type: 'done' },
    ]);
    expect(toHermesStreamEvent({ event: 'response.failed', data: '{}' })).toEqual({
      type: 'error',
      code: 'failed',
    });
  });

  it('shows an idle stop as sleeping with its memory kept', () => {
    expect(toHermesStatus(null, true, 15)).toEqual({
      state: 'sleeping',
      hasData: true,
      idleMinutes: 15,
    });
    expect(toHermesStatus(null, false, 15).state).toBe('stopped');
    expect(toHermesStatus(instance({ state: 'stopped', reason: 'idle' }), true, 15).state).toBe(
      'sleeping',
    );
  });
});

describe('Hermes user routes', () => {
  const user = { id: USER_ID, role: 'USER', hermesAccess: true };

  it('refuses a user without access on every route, before the supervisor is called', async () => {
    const client = fakeClient();
    const handlers = createHermesUserHandlers({ getClient: () => client, env: ENV });
    for (const handler of [
      handlers.getStatus,
      handlers.start,
      handlers.chat,
      handlers.stop,
      handlers.reset,
    ]) {
      const res = fakeRes();
      await handler(request({ id: USER_ID, role: 'USER' }, appConfig(), { text: 'hi' }), res);
      expect(res.statusCode).toBe(403);
      expect(res.body).toEqual({ error: 'not_allowed' });
    }
    const off = fakeRes();
    await handlers.start(request(user, appConfig({ enabled: false })), off);
    expect(off.statusCode).toBe(403);
    expect(client.start).not.toHaveBeenCalled();
    expect(client.wipe).not.toHaveBeenCalled();
  });

  it('starts the user’s own instance with the yaml limits and a key only that user has', async () => {
    const client = fakeClient();
    const handlers = createHermesUserHandlers({ getClient: () => client, env: ENV });
    const res = fakeRes();
    await handlers.start(request(user, appConfig({ enabled: true, idleMinutes: 10 })), res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ state: 'ready', hasData: true, idleMinutes: 10 });
    const [owner, input] = client.start.mock.calls[0];
    expect(owner).toBe(USER_ID);
    expect(readHermesLlmKey(input.llmKey, TOKEN)).toBe(USER_ID);
    expect(input).toMatchObject({
      memoryMb: 1536,
      cpus: 1,
      pids: 256,
      idleMs: 600_000,
      ram: 85,
      cpu: 90,
    });
  });

  it('answers a full server with the capacity code and never with the supervisor’s text', async () => {
    const client = fakeClient({
      start: jest.fn(async () => {
        throw new HermesServiceError('capacity', 'ram at 91%', 503);
      }),
    });
    const handlers = createHermesUserHandlers({ getClient: () => client, env: ENV });
    const res = fakeRes();
    await handlers.start(request(user, appConfig()), res);
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ error: 'capacity' });

    const odd = fakeClient({
      start: jest.fn(async () => {
        throw new HermesServiceError('EACCES /data/users', 'x', 500);
      }),
    });
    const other = fakeRes();
    await createHermesUserHandlers({ getClient: () => odd, env: ENV }).start(
      request(user, appConfig()),
      other,
    );
    expect(other.body).toEqual({ error: 'unavailable' });
  });

  it('streams Hermes’s answer as page events and refuses an empty balance', async () => {
    const upstream = new PassThrough();
    const client = fakeClient({ chat: jest.fn(async () => upstream) });
    const handlers = createHermesUserHandlers({ getClient: () => client, env: ENV });
    const res = fakeRes();
    const done = handlers.chat(request(user, appConfig(), { text: 'سلام' }), res);
    await new Promise((resolve) => setImmediate(resolve));
    upstream.write('data: {"type":"response.output_text.delta","delta":"درود"}\n\n');
    upstream.end('data: {"type":"response.completed"}\n\n');
    await done;
    expect(client.chat).toHaveBeenCalledWith(
      USER_ID,
      { text: 'سلام', conversation: 'hivegpt' },
      expect.any(AbortSignal),
    );
    expect(res.text()).toBe('data: {"type":"delta","text":"درود"}\n\ndata: {"type":"done"}\n\n');

    const broke = createHermesUserHandlers({
      getClient: () => client,
      getBalance: async () => 0,
      env: ENV,
    });
    const poor = fakeRes();
    await broke.chat(request(user, appConfig(), { text: 'hi' }), poor);
    expect(poor.statusCode).toBe(402);
  });

  it('ends a stream that stops without a terminal event with an error event', async () => {
    const upstream = new PassThrough();
    const client = fakeClient({ chat: jest.fn(async () => upstream) });
    const res = fakeRes();
    const done = createHermesUserHandlers({ getClient: () => client, env: ENV }).chat(
      request(user, appConfig(), { text: 'hi' }),
      res,
    );
    await new Promise((resolve) => setImmediate(resolve));
    upstream.end();
    await done;
    expect(res.text()).toBe('data: {"type":"error","code":"failed"}\n\n');
  });

  it('erases only the signed-in user’s own instance on reset', async () => {
    const client = fakeClient();
    const res = fakeRes();
    await createHermesUserHandlers({ getClient: () => client, env: ENV }).reset(
      request(user, appConfig()),
      res,
    );
    expect(client.wipe).toHaveBeenCalledWith(USER_ID);
    expect(res.body).toEqual({ state: 'stopped', hasData: false, idleMinutes: 15 });
  });
});

describe('Hermes supervisor client', () => {
  it('sends the token’s requests to the owner’s path and maps refusals to coded errors', async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const transport: HermesTransport = async (req) => {
      calls.push({ method: req.method, path: req.path, body: req.body });
      const refused = req.path.endsWith('/start');
      return {
        status: refused ? 503 : 200,
        json: async () => (refused ? { error: 'server_full' } : { wiped: true }),
        stream: new PassThrough(),
      };
    };
    const client = createHermesServiceClient({ socketPath: '/x', token: TOKEN }, transport);
    await expect(client.wipe(USER_ID)).resolves.toBe(true);
    await expect(
      client.start(USER_ID, {
        llmKey: 'k',
        model: 'm',
        memoryMb: 1,
        cpus: 1,
        pids: 1,
        diskMb: 1,
        serverLimit: 1,
        ram: 85,
        cpu: 90,
        idleMs: 1,
      }),
    ).rejects.toMatchObject({ code: 'server_full', status: 503 });
    await expect(client.stop('../etc', 'user')).rejects.toMatchObject({ code: 'invalid_owner' });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `DELETE /instances/${USER_ID}`,
      `POST /instances/${USER_ID}/start`,
    ]);
  });

  it('reports a dead socket as unavailable', async () => {
    const client = createHermesServiceClient({ socketPath: '/x', token: TOKEN }, async () => {
      throw new Error('ECONNREFUSED');
    });
    await expect(client.status()).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('Hermes admin and debug', () => {
  it('lists instances with their owner’s name, and stops or erases one', async () => {
    const client = fakeClient();
    const handlers = createHermesAdminHandlers({
      getClient: () => client,
      findUsersByIds: async () => [{ _id: USER_ID, name: 'Sara', email: 's@example.com' }],
    });
    const res = fakeRes();
    await handlers.getStatus(request(undefined, appConfig()), res);
    expect(res.body).toMatchObject({
      enabled: true,
      reachable: true,
      cpu: 20,
      instances: [{ user: { id: USER_ID, name: 'Sara' }, state: 'ready', cpu: 12 }],
    });
    const bad = fakeRes();
    await handlers.wipeInstance({ params: { userId: 'nope' } } as unknown as ServerRequest, bad);
    expect(bad.statusCode).toBe(400);
    const wiped = fakeRes();
    await handlers.wipeInstance({ params: { userId: USER_ID } } as unknown as ServerRequest, wiped);
    expect(client.wipe).toHaveBeenCalledWith(USER_ID);
    expect(wiped.body).toEqual({ wiped: true });
  });

  it('builds a share section without user ids and with hints', async () => {
    const section = await getHermesShareSection({
      appConfig: appConfig(),
      getClient: () => fakeClient(),
      env: ENV,
    });
    expect(section).toMatchObject({
      enabled: true,
      configured: true,
      healthOk: true,
      instances: { total: 1, byState: { ready: 1 } },
    });
    expect(JSON.stringify(section)).not.toContain(USER_ID);
    const off = await getHermesShareSection({
      appConfig: undefined,
      getClient: () => null,
      env: {},
    });
    expect(off.configured).toBe(false);
    expect(off.hints.length).toBe(2);
  });
});
