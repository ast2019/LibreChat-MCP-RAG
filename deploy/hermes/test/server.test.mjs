import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createLlmForwarder } from '../src/egress-main.mjs';
import { HermesError } from '../src/instances.mjs';
import { createServer, readStartInput, relayChat } from '../src/server.mjs';

const TOKEN = 'k'.repeat(64);
const OWNER = '65f0c0ffee0000000000aaaa';
const socket = path.join(os.tmpdir(), `hermes-test-${process.pid}.sock`);
const calls = [];

const manager = {
  start: async (owner, input) => {
    calls.push(['start', owner, input]);
    if (input.serverLimit === 1) throw new HermesError('capacity', 'full', 503);
    return { owner, state: 'ready' };
  },
  stop: async (owner, reason) => (calls.push(['stop', owner, reason]), true),
  wipe: async (owner) => (calls.push(['wipe', owner]), true),
  instance: async () => ({ instance: null, hasData: true }),
  list: async () => [],
};

let server;
before(async () => {
  server = createServer({
    manager,
    monitor: { current: () => ({ at: 1, ram: null, cpu: null, container: null }) },
    token: TOKEN,
    relay: async ({ res }) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('data: {"type":"response.completed"}\n\n');
    },
  });
  await new Promise((resolve) => server.listen(socket, resolve));
});
after(() => server.close());

function call(method, pathname, body, token = TOKEN) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : undefined;
    const req = http.request(
      {
        socketPath: socket,
        method,
        path: pathname,
        headers: {
          ...(token && { Authorization: `Bearer ${token}` }),
          ...(payload && { 'Content-Type': 'application/json' }),
        },
      },
      (res) => {
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode, text }));
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

test('needs the token on every route but health', async () => {
  assert.equal((await call('GET', '/health', undefined, '')).status, 200);
  assert.equal((await call('GET', '/status', undefined, '')).status, 401);
  assert.equal(
    (await call('DELETE', `/instances/${OWNER}`, undefined, 'x'.repeat(64))).status,
    401,
  );
  assert.equal(calls.length, 0);
});

test('refuses an owner that is not a user id, so no path leaves /data/users', async () => {
  const res = await call('DELETE', '/instances/..%2F..%2Fetc');
  assert.equal(res.status, 400);
  assert.match(res.text, /invalid_owner/);
});

test('maps a capacity refusal to 503 with its code, and wipes and stops by owner', async () => {
  const refused = await call('POST', `/instances/${OWNER}/start`, {
    llmKey: `hk1_${'a'.repeat(30)}`,
    serverLimit: 1,
  });
  assert.equal(refused.status, 503);
  assert.deepEqual(JSON.parse(refused.text), { error: 'capacity' });
  assert.equal((await call('POST', `/instances/${OWNER}/stop`, { reason: 'user' })).status, 200);
  assert.equal((await call('DELETE', `/instances/${OWNER}`)).status, 200);
  assert.deepEqual(calls.slice(-2), [
    ['stop', OWNER, 'user'],
    ['wipe', OWNER],
  ]);
  const chat = await call('POST', `/instances/${OWNER}/chat`, { text: 'hi' });
  assert.match(chat.text, /response\.completed/);
});

test('clamps start limits and needs a model key', () => {
  assert.throws(() => readStartInput({}), { code: 'invalid_key' });
  const input = readStartInput({
    llmKey: `hk1_${'a'.repeat(30)}`,
    memoryMb: 1e9,
    cpus: 0,
    pids: 'x',
  });
  assert.equal(input.memoryMb, 16_384);
  assert.equal(input.cpus, 0.25);
  assert.equal(input.pids, 256);
});

test('relays one turn to the user’s own port with its key, and frees the instance after', async () => {
  const sent = [];
  let released = 0;
  const hermes = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      sent.push({ auth: req.headers.authorization, path: req.url, body: JSON.parse(body) });
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('data: {"type":"response.output_text.delta","delta":"ok"}\n\n');
    });
  });
  await new Promise((resolve) => hermes.listen(0, '127.0.0.1', resolve));
  const port = hermes.address().port;
  const fakeManager = {
    acquire: async () => ({
      port,
      key: 'instance-key',
      touch: () => {},
      release: () => released++,
    }),
  };
  const out = await new Promise((resolve) => {
    const front = http.createServer((req, res) =>
      relayChat({
        manager: fakeManager,
        owner: OWNER,
        body: { text: 'سلام', conversation: 'hivegpt' },
        res,
      }),
    );
    front.listen(0, '127.0.0.1', () => {
      http.get({ host: '127.0.0.1', port: front.address().port }, (res) => {
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => {
          front.close();
          resolve(text);
        });
      });
    });
  });
  hermes.close();
  assert.match(out, /"delta":"ok"/);
  assert.deepEqual(sent[0], {
    auth: 'Bearer instance-key',
    path: '/v1/responses',
    body: {
      model: 'hermes-agent',
      input: 'سلام',
      conversation: 'hivegpt',
      stream: true,
      store: true,
    },
  });
  assert.ok(released >= 1);
});

test('the model forwarder adds the egress token, keeps the user key and passes only /v1', async () => {
  const seen = [];
  const api = http.createServer((req, res) => {
    seen.push({
      path: req.url,
      egress: req.headers['x-hermes-egress'],
      auth: req.headers.authorization,
    });
    res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":1}');
  });
  await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));
  const forwarder = createLlmForwarder({
    upstream: `http://127.0.0.1:${api.address().port}/api/hermes/llm`,
    egressToken: 'e'.repeat(64),
  });
  await new Promise((resolve) => forwarder.listen(0, '127.0.0.1', resolve));
  const port = forwarder.address().port;
  const request = (pathname, headers = {}) =>
    new Promise((resolve) => {
      const req = http.request(
        { host: '127.0.0.1', port, path: pathname, method: 'POST', headers },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        },
      );
      req.end('{}');
    });
  assert.equal(
    await request('/v1/chat/completions', {
      Authorization: 'Bearer hk1_user',
      'X-Hermes-Egress': 'forged',
    }),
    200,
  );
  assert.equal(await request('/admin/anything'), 404);
  assert.equal(await request('/v1/../../api/admin'), 404);
  forwarder.close();
  api.close();
  assert.deepEqual(seen, [
    {
      path: '/api/hermes/llm/v1/chat/completions',
      egress: 'e'.repeat(64),
      auth: 'Bearer hk1_user',
    },
  ]);
});
