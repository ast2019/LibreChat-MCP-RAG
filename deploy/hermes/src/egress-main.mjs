import fs from 'node:fs/promises';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { createEgressProxy } from './egress.mjs';

const HOP_BY_HOP = ['connection', 'keep-alive', 'proxy-authorization', 'te', 'trailer', 'upgrade'];
const RETRY_MS = 2_000;

/**
 * The model forwarder: every request on the `llm.sock` socket goes to the api's Hermes model
 * endpoint with the egress token added. Only `/v1/...` paths pass, and the caller cannot set
 * the egress header itself. The users' Hermes send their own key; the api checks both.
 */
export function createLlmForwarder({ upstream, egressToken, request = http.request }) {
  const base = new URL(upstream);
  return http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
      return;
    }
    if (!req.url?.startsWith('/v1/') || req.url.includes('..')) {
      res.writeHead(404).end();
      return;
    }
    const headers = { ...req.headers };
    for (const name of HOP_BY_HOP) {
      delete headers[name];
    }
    delete headers['x-hermes-egress'];
    delete headers['x-forwarded-for'];
    headers.host = base.host;
    headers['x-hermes-egress'] = egressToken;
    const forward = request({
      protocol: base.protocol,
      host: base.hostname,
      port: base.port || 80,
      method: req.method,
      path: `${base.pathname.replace(/\/+$/, '')}${req.url}`,
      headers,
    });
    forward.on('response', (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    forward.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
      }
      res.end('{"error":{"code":"upstream_failed"}}');
    });
    res.on('close', () => forward.destroy());
    req.pipe(forward);
  });
}

/** Listens on a unix socket, waiting until the supervisor has made the run directory ours. */
async function listen(server, socketPath) {
  for (;;) {
    try {
      await fs.rm(socketPath, { force: true });
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(socketPath, resolve);
      });
      await fs.chmod(socketPath, 0o660);
      return;
    } catch (error) {
      console.log(
        `[hermes-egress] ${socketPath} not ready (${error.code ?? error.message}); retrying`,
      );
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}

async function main() {
  const egressToken = process.env.HERMES_EGRESS_TOKEN?.trim() ?? '';
  const upstream = process.env.HERMES_LLM_UPSTREAM?.trim() ?? '';
  if (egressToken.length < 32 || !/^https?:\/\//.test(upstream)) {
    console.error('[hermes-egress] HERMES_EGRESS_TOKEN (32+) and HERMES_LLM_UPSTREAM are required');
    process.exit(1);
  }
  const runDir = process.env.HERMES_RUN_DIR ?? '/run/hermes';
  const proxy = createEgressProxy({
    onBlocked: ({ host, reason }) => console.log(`[hermes-egress] blocked ${host} (${reason})`),
  });
  await listen(proxy, `${runDir}/egress.sock`);
  await listen(createLlmForwarder({ upstream, egressToken }), `${runDir}/llm.sock`);
  console.log('[hermes-egress] listening');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  void main();
}
