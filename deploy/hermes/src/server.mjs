import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import { EGRESS_PORT, LLM_PORT } from './home.mjs';
import { createLoadMonitor } from './load.mjs';
import { HermesError, createInstanceManager, readOwner } from './instances.mjs';
import { readListenerUid, sampleUids } from './procs.mjs';

const BODY_LIMIT = 256 * 1024;
/** The api's group: it may use the control socket; the users' uids may not. */
const API_GID = Number(process.env.HERMES_API_GID ?? 1000);

const bounded = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(Math.max(number, min), max) : fallback;
};

const send = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  res.end(text);
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(new HermesError('too_large', 'Request body is too large', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const value = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        resolve(value && typeof value === 'object' && !Array.isArray(value) ? value : {});
      } catch {
        reject(new HermesError('invalid_json', 'The body is not JSON'));
      }
    });
    req.on('error', reject);
  });

export const sameToken = (header, token) => {
  const match = /^Bearer (.+)$/.exec(header ?? '');
  if (!match || !token) {
    return false;
  }
  const given = crypto.createHash('sha256').update(match[1]).digest();
  const expected = crypto.createHash('sha256').update(token).digest();
  return crypto.timingSafeEqual(given, expected);
};

/** The start limits of a request, clamped to sane bounds. */
export function readStartInput(body) {
  if (typeof body.llmKey !== 'string' || !/^hk1_[\w-]{20,200}$/.test(body.llmKey)) {
    throw new HermesError('invalid_key', 'llmKey is required');
  }
  return {
    llmKey: body.llmKey,
    memoryMb: bounded(body.memoryMb, 256, 16_384, 1536),
    cpus: bounded(body.cpus, 0.25, 8, 1),
    pids: Math.round(bounded(body.pids, 32, 4096, 256)),
    diskMb: Math.round(bounded(body.diskMb, 64, 65_536, 2048)),
    serverLimit: Math.round(bounded(body.serverLimit, 1, 50, 6)),
    ram: bounded(body.ram, 10, 100, 85),
    cpu: bounded(body.cpu, 10, 100, 90),
    idleMs: Math.round(bounded(body.idleMs, 60_000, 4 * 3_600_000, 900_000)),
  };
}

/**
 * Sends one message to the user's Hermes (`/v1/responses`, streamed, in the named conversation)
 * and pipes its event stream back. The turn holds the instance busy until the stream ends.
 */
export async function relayChat({ manager, owner, body, res, request = http.request }) {
  const text = typeof body.text === 'string' ? body.text : '';
  const conversation =
    typeof body.conversation === 'string' ? body.conversation.slice(0, 64) : 'hivegpt';
  if (text.trim() === '' || text.length > 20_000) {
    throw new HermesError('invalid_message', 'text is required');
  }
  const turn = await manager.acquire(owner);
  const payload = JSON.stringify({
    model: 'hermes-agent',
    input: text,
    conversation,
    stream: true,
    store: true,
  });
  await new Promise((resolve) => {
    const upstream = request({
      host: '127.0.0.1',
      port: turn.port,
      path: '/v1/responses',
      method: 'POST',
      headers: {
        Authorization: `Bearer ${turn.key}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
    });
    const finish = () => {
      turn.release();
      resolve();
    };
    upstream.on('response', (answer) => {
      res.writeHead(answer.statusCode === 200 ? 200 : 502, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
      });
      answer.on('data', () => turn.touch());
      answer.pipe(res);
      answer.on('end', finish);
      answer.on('error', finish);
    });
    upstream.on('error', () => {
      if (!res.headersSent) {
        send(res, 502, { error: 'start_failed' });
      } else {
        res.end();
      }
      finish();
    });
    res.on('close', () => {
      upstream.destroy();
      finish();
    });
    upstream.end(payload);
  });
}

/** The supervisor's API on its unix socket. Every route but `/health` needs the token. */
export function createServer({ manager, monitor, token, relay = relayChat }) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://hermes');
    const parts = url.pathname.split('/').filter(Boolean);
    try {
      if (req.method === 'GET' && url.pathname === '/health') {
        return send(res, 200, { ok: true });
      }
      if (!sameToken(req.headers.authorization, token)) {
        return send(res, 401, { error: 'unauthorized' });
      }
      if (req.method === 'GET' && url.pathname === '/status') {
        return send(res, 200, { load: monitor.current(), instances: await manager.list() });
      }
      if (parts[0] !== 'instances' || parts.length < 2) {
        return send(res, 404, { error: 'not_found' });
      }
      const owner = readOwner(parts[1]);
      const action = parts[2];
      if (!action && req.method === 'GET') {
        return send(res, 200, await manager.instance(owner));
      }
      if (!action && req.method === 'DELETE') {
        return send(res, 200, { wiped: await manager.wipe(owner) });
      }
      if (action === 'start' && req.method === 'POST') {
        const input = readStartInput(await readBody(req));
        return send(res, 200, { instance: await manager.start(owner, input) });
      }
      if (action === 'stop' && req.method === 'POST') {
        const body = await readBody(req);
        const reason = ['user', 'admin'].includes(body.reason) ? body.reason : 'admin';
        return send(res, 200, { stopped: await manager.stop(owner, reason) });
      }
      if (action === 'chat' && req.method === 'POST') {
        return await relay({ manager, owner, body: await readBody(req), res });
      }
      return send(res, 404, { error: 'not_found' });
    } catch (error) {
      if (error instanceof HermesError) {
        return res.headersSent ? res.end() : send(res, error.status, { error: error.code });
      }
      console.error('[hermes] request failed:', error?.message ?? error);
      return res.headersSent ? res.end() : send(res, 500, { error: 'internal' });
    }
  });
}

/**
 * A loopback TCP port that forwards every connection to a unix socket. This container has no
 * network; the bridges are how the users' Hermes reach the api's model endpoint and the egress
 * proxy, both in the `hermes_egress` service.
 */
export function createBridge(port, socketPath, connect = net.connect) {
  const server = net.createServer((client) => {
    const upstream = connect(socketPath);
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
    client.pipe(upstream);
    upstream.pipe(client);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

/** Spawns `hermes gateway` as the user's uid, with RLIMIT_NPROC and a file-size cap, niced. */
export function createSpawner(bin = process.env.HERMES_BIN ?? 'hermes') {
  return ({ uid, env, cwd, pids, fileBytes }) =>
    spawn(
      'prlimit',
      [
        `--nproc=${pids}`,
        '--nofile=4096',
        `--fsize=${fileBytes}`,
        '--core=0',
        '--',
        'nice',
        '-n',
        '10',
        bin,
        'gateway',
      ],
      { uid, gid: uid, env, cwd, detached: true, stdio: ['ignore', 'inherit', 'inherit'] },
    );
}

const healthCheck = (port, key) =>
  new Promise((resolve) => {
    const req = http.get(
      {
        host: '127.0.0.1',
        port,
        path: '/health',
        headers: { Authorization: `Bearer ${key}` },
        timeout: 2_000,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      },
    );
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });

async function listenOnSocket(server, socketPath) {
  await fs.rm(socketPath, { force: true });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });
  await fs.chown(socketPath, 0, API_GID);
  await fs.chmod(socketPath, 0o660);
}

async function main() {
  const token = process.env.HERMES_SERVICE_TOKEN?.trim() ?? '';
  if (token.length < 32) {
    console.error('[hermes] HERMES_SERVICE_TOKEN must be set (32+ characters)');
    process.exit(1);
  }
  const runDir = process.env.HERMES_RUN_DIR ?? '/run/hermes';
  const dataDir = process.env.HERMES_DATA_DIR ?? '/data';
  /* The run directory holds the three sockets: only root and the api's group may enter it. */
  await fs.mkdir(runDir, { recursive: true });
  await fs.chown(runDir, API_GID, API_GID);
  await fs.chmod(runDir, 0o770);
  await fs.mkdir(`${dataDir}/users`, { recursive: true, mode: 0o711 });
  await fs.chmod(dataDir, 0o711);

  const monitor = createLoadMonitor();
  monitor.start();
  const manager = createInstanceManager({
    dataDir,
    monitor,
    spawnHermes: createSpawner(),
    health: healthCheck,
    listenerUid: (port) => readListenerUid(port),
    sample: (uids) => sampleUids(uids),
  });
  manager.startTimers();
  await createBridge(LLM_PORT, `${runDir}/llm.sock`);
  await createBridge(EGRESS_PORT, `${runDir}/egress.sock`);
  const server = createServer({ manager, monitor, token });
  await listenOnSocket(server, `${runDir}/control.sock`);
  console.log(`[hermes] supervisor listening on ${runDir}/control.sock`);

  const shutdown = async () => {
    server.close();
    await manager.shutdown().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  void main();
}
