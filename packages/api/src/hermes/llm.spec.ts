import { PassThrough } from 'node:stream';
import type { AppConfig } from '@librechat/data-schemas';
import type { Request, Response } from 'express';
import type { HermesLlmDeps } from './llm';
import { buildUpstreamBody, createHermesLlmHandlers, HERMES_LLM_CONTEXT } from './llm';
import { mintHermesLlmKey } from './token';
import { getHermesConfig } from './config';

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const USER_ID = '65f0c0ffee0000000000abcd';
const TOKEN = 't'.repeat(64);
const EGRESS = 'e'.repeat(64);
const KEY = mintHermesLlmKey(USER_ID, TOKEN);
const PLATFORM_KEY = 'sk-or-platform-secret';

const appConfig = (hermes: Record<string, unknown> = {}) =>
  ({
    hermes: { enabled: true, ...hermes },
    balance: { enabled: true },
    endpoints: {
      custom: [
        {
          name: 'OpenRouter',
          apiKey: PLATFORM_KEY,
          baseURL: 'https://openrouter.ai/api/v1',
          models: { default: ['m'] },
        },
      ],
    },
  }) as unknown as AppConfig;

function fakeReq(
  body: unknown,
  headers: Record<string, string> = { 'x-hermes-egress': EGRESS, authorization: `Bearer ${KEY}` },
) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { body, get: (name: string) => lower[name.toLowerCase()] } as unknown as Request;
}

type FakeRes = Response & { statusCode: number; body?: unknown; text: () => string };

function fakeRes(): FakeRes {
  const res = new PassThrough() as unknown as FakeRes;
  const chunks: string[] = [];
  (res as unknown as PassThrough).on('data', (chunk: Buffer) => chunks.push(chunk.toString()));
  res.status = jest.fn((code: number) => {
    res.statusCode = code;
    return res;
  }) as unknown as FakeRes['status'];
  res.json = jest.fn((body: unknown) => {
    res.body = body;
    return res;
  }) as unknown as FakeRes['json'];
  res.setHeader = jest.fn() as unknown as FakeRes['setHeader'];
  res.text = () => chunks.join('');
  return res;
}

type Deps = {
  getAppConfig: jest.Mock;
  findUser: jest.Mock;
  billing: { hold: jest.Mock; record: jest.Mock };
  getMultiplier: jest.Mock;
  getEndpointTokenConfig: jest.Mock;
  fetch: jest.Mock;
  env: Record<string, string>;
};

/** The fakes, as the handlers take them. */
const handlersOf = (deps: Deps) => createHermesLlmHandlers(deps as unknown as HermesLlmDeps);

function makeDeps(over: Partial<Deps> = {}) {
  const release = jest.fn(async () => undefined);
  const deps: Deps = {
    getAppConfig: jest.fn(async () => appConfig()),
    findUser: jest.fn(async () => ({ _id: USER_ID, role: 'USER', hermesAccess: true })),
    billing: {
      hold: jest.fn(async () => ({ release })),
      record: jest.fn(async () => undefined),
    },
    getMultiplier: jest.fn(({ tokenType }: { tokenType?: string }) =>
      tokenType === 'prompt' ? 2 : 10,
    ),
    getEndpointTokenConfig: jest.fn(async () => undefined),
    fetch: jest.fn(),
    env: { HERMES_SERVICE_TOKEN: TOKEN, HERMES_EGRESS_TOKEN: EGRESS },
    ...over,
  };
  return { deps, release };
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('buildUpstreamBody', () => {
  it('forces the yaml model, caps the output, asks for usage and drops routing fields', () => {
    const config = getHermesConfig(
      appConfig({ llm: { model: 'cheap/model', maxOutputTokens: 1000 } }),
    );
    const body = buildUpstreamBody(
      {
        model: 'expensive/model',
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 50_000,
        stream: true,
        provider: { order: ['x'] },
        plugins: [{ id: 'web' }],
        models: ['a', 'b'],
        tools: [{ type: 'function' }],
      },
      config,
      USER_ID,
    );
    expect(body).toEqual({
      model: 'cheap/model',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function' }],
      max_tokens: 1000,
      stream: true,
      stream_options: { include_usage: true },
      usage: { include: true },
      user: USER_ID,
    });
  });
});

describe('Hermes model proxy', () => {
  const body = { model: 'x', messages: [{ role: 'user', content: 'سلام' }] };

  it('refuses a call without the egress header or with a forged key, before any lookup', async () => {
    const { deps } = makeDeps();
    const handlers = handlersOf(deps);
    const attempts: Array<Record<string, string>> = [
      { authorization: `Bearer ${KEY}` },
      { 'x-hermes-egress': TOKEN, authorization: `Bearer ${KEY}` },
      {
        'x-hermes-egress': EGRESS,
        authorization: `Bearer ${mintHermesLlmKey(USER_ID, 'u'.repeat(64))}`,
      },
    ];
    for (const headers of attempts) {
      const res = fakeRes();
      await handlers.chatCompletions(fakeReq(body, headers), res);
      expect(res.statusCode).toBe(401);
    }
    expect(deps.findUser).not.toHaveBeenCalled();
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it('checks the user’s current access on every call', async () => {
    const { deps } = makeDeps({
      findUser: jest.fn(async () => ({ _id: USER_ID, role: 'USER', hermesAccess: false })),
    });
    const res = fakeRes();
    await handlersOf(deps).chatCompletions(fakeReq(body), res);
    expect(res.statusCode).toBe(403);
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it('refuses when the credit does not cover the estimate', async () => {
    const { deps } = makeDeps();
    deps.billing.hold = jest.fn(async () => 'insufficient');
    const res = fakeRes();
    await handlersOf(deps).chatCompletions(fakeReq(body), res);
    expect(res.statusCode).toBe(402);
    expect(res.body).toMatchObject({ error: { code: 'insufficient_credit' } });
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it('adds the platform key itself and charges the tokens used at chat’s rates', async () => {
    const { deps, release } = makeDeps();
    deps.fetch = jest.fn(async () =>
      jsonResponse({
        id: 'c1',
        model: 'google/gemini',
        provider: 'Google',
        choices: [{ message: { role: 'assistant', content: 'درود' } }],
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      }),
    );
    const res = fakeRes();
    await handlersOf(deps).chatCompletions(fakeReq(body), res);
    const [url, init] = (deps.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(init.headers.Authorization).toBe(`Bearer ${PLATFORM_KEY}`);
    expect(JSON.parse(init.body).model).toBe('~google/gemini-flash-latest');
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ model: 'hivegpt-hermes' });
    expect(JSON.stringify(res.body)).not.toContain('Google');
    expect(deps.billing.record).toHaveBeenCalledWith(
      expect.objectContaining({ user: expect.objectContaining({ id: USER_ID }) }),
      { model: '~google/gemini-flash-latest', endpoint: 'OpenRouter', context: HERMES_LLM_CONTEXT },
      100 * 2 + 20 * 10,
    );
    expect(release).toHaveBeenCalled();
  });

  it('meters a streamed answer from its final usage chunk', async () => {
    const { deps, release } = makeDeps();
    const sse = [
      'data: {"choices":[{"delta":{"content":"د"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"رود"}}],"usage":{"prompt_tokens":7,"completion_tokens":3}}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    deps.fetch = jest.fn(async () => new Response(sse, { status: 200 }));
    const res = fakeRes();
    await handlersOf(deps).chatCompletions(fakeReq({ ...body, stream: true }), res);
    expect(res.text()).toContain('"content":"رود"');
    expect(res.text()).toContain('data: [DONE]');
    expect(deps.billing.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      7 * 2 + 3 * 10,
    );
    expect(release).toHaveBeenCalled();
  });

  it('charges an estimate when the provider sends no usage, never nothing', async () => {
    const { deps } = makeDeps();
    deps.fetch = jest.fn(async () => jsonResponse({ choices: [{ message: { content: 'abcd' } }] }));
    await handlersOf(deps).chatCompletions(fakeReq(body), fakeRes());
    const credits = (deps.billing.record as jest.Mock).mock.calls[0][2];
    expect(credits).toBeGreaterThan(0);
  });

  it('passes no provider text on a failure and charges nothing', async () => {
    const { deps, release } = makeDeps();
    deps.fetch = jest.fn(async () =>
      jsonResponse({ error: { message: 'OpenRouter: key sk-or-xyz invalid' } }, 401),
    );
    const res = fakeRes();
    await handlersOf(deps).chatCompletions(fakeReq(body), res);
    expect(res.statusCode).toBe(502);
    expect(JSON.stringify(res.body)).not.toMatch(/OpenRouter|sk-or/);
    expect(deps.billing.record).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalled();
  });

  it('limits calls per minute per user', async () => {
    const { deps } = makeDeps({
      getAppConfig: jest.fn(async () => appConfig({ llm: { callsPerMinute: 1 } })),
    });
    deps.fetch = jest.fn(async () => jsonResponse({ choices: [] }));
    const handlers = handlersOf(deps);
    await handlers.chatCompletions(fakeReq(body), fakeRes());
    const second = fakeRes();
    await handlers.chatCompletions(fakeReq(body), second);
    expect(second.statusCode).toBe(429);
  });
});
