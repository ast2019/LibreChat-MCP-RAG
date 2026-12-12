import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createServer, planTimeline } from '../src/server.mjs';
import { mixArgs } from '../src/render.mjs';
import { parseJob } from '../src/input.mjs';
import { loadCatalog } from '../src/catalog.mjs';

process.env.NODE_ENV = 'test';
const TOKEN = 't'.repeat(40);
const catalog = loadCatalog();
const AUDIO = Buffer.from('fake-mp3').toString('base64');

const scene = (template = 'kinetic-title', props = { title: 'سلام' }, durationSec = 4, narration) => ({ template, props, durationSec, ...(narration ? { narration } : {}) });

/** A worker whose render, probe and mix only write files; `gate` holds the render until released. */
function fakeWorker(options = {}) {
  const calls = { renders: [], mixes: [], prepared: [] };
  let release;
  const gate = options.hold ? new Promise((r) => (release = r)) : Promise.resolve();
  const server = createServer({
    token: TOKEN,
    catalog,
    music: undefined,
    resultTtlMs: 60_000,
    prepareImpl: (p) => calls.prepared.push(p),
    renderImpl: async (dir, out, { signal }) => {
      calls.renders.push(dir);
      await Promise.race([gate, new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('killed'), { code: 'cancelled' }))))]);
      writeFileSync(out, 'scene');
    },
    probeImpl: async () => 2.5,
    mixImpl: async (opts) => {
      calls.mixes.push(opts);
      writeFileSync(opts.out, 'mp4-bytes');
    },
    ...options,
  });
  return { server, calls, release: () => release?.() };
}

async function listen(server) {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, path, body, headers = {}) =>
    fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${TOKEN}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
  return { base, call, close: () => new Promise((r) => server.close(r)) };
}

const waitFor = async (call, id, states) => {
  for (let i = 0; i < 200; i++) {
    const view = await (await call('GET', `/jobs/${id}`)).json();
    if (states.includes(view.state)) return view;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('timeout');
};

test('health needs no token; everything else does', async () => {
  const { server } = fakeWorker();
  const { base, close } = await listen(server);
  assert.equal((await fetch(`${base}/health`)).status, 200);
  for (const path of ['/status', '/jobs/abcdef123456', '/logs']) assert.equal((await fetch(base + path)).status, 401, path);
  assert.equal((await fetch(`${base}/jobs`, { method: 'POST', headers: { Authorization: 'Bearer wrong' }, body: '{}' })).status, 401);
  await close();
});

test('a job renders each scene, mixes narration and serves the MP4', async () => {
  const { server, calls } = fakeWorker();
  const { call, close } = await listen(server);
  const res = await call('POST', '/jobs', {
    scenes: [scene('kinetic-title', { title: 'هوش مصنوعی' }, 3, 'یک دو سه'), scene('counter', { value: 42 }, 4)],
    assets: { 'nar-0': { kind: 'audio', mime: 'audio/mpeg', base64: AUDIO } },
    audio: { mode: 'scenes', lines: { 0: 'nar-0' } },
    captions: true,
    maxDurationSec: 60,
  });
  assert.equal(res.status, 202);
  const { jobId } = await res.json();
  const done = await waitFor(call, jobId, ['done', 'failed']);
  assert.equal(done.state, 'done', JSON.stringify(done));
  assert.equal(calls.renders.length, 2);
  /** 0.3 lead + 2.5 s of speech + 0.5 tail lengthen the 3 s scene to 3.3 s */
  assert.equal(calls.prepared[0].durationSec, 3.3);
  assert.equal(calls.prepared[0].captions, true);
  assert.deepEqual(calls.prepared[0].words.map((w) => w[0]), ['یک', 'دو', 'سه']);
  assert.equal(calls.prepared[1].captions, false);
  assert.equal(calls.mixes[0].narration.length, 1);
  assert.equal(calls.mixes[0].narration[0].atSec, 0.3);
  assert.equal(calls.mixes[0].totalSec, 7.3);
  const video = await call('GET', `/jobs/${jobId}/video`);
  assert.equal(video.status, 200);
  assert.equal(await video.text(), 'mp4-bytes');
  await close();
});

test('arbitrary HTML, unknown templates and bad props are refused with 422 before a job exists', async () => {
  const { server, calls } = fakeWorker();
  const { call, close } = await listen(server);
  const bad = [
    { html: '<script>alert(1)</script>', scenes: [scene()] },
    { scenes: [{ ...scene(), html: '<b>x</b>' }] },
    { scenes: [scene('../../etc/passwd')] },
    { scenes: [scene('not-a-template')] },
    { scenes: [scene('kinetic-title', { title: '<img src=x onerror=alert(1)>' })] },
    { scenes: [scene('kinetic-title', { script: 'alert(1)' })] },
    { scenes: [scene('kinetic-title', { hfWords: '[]' })] },
    { scenes: [scene('kinetic-title', { title: 'x' }, 0)] },
    { scenes: [] },
    { scenes: [scene()], assets: { a: { kind: 'video', mime: 'video/mp4', base64: AUDIO } } },
    { scenes: [scene()], assets: { a: { kind: 'audio', mime: 'audio/mpeg', ref: { userId: 'u', assetId: 'x' } } } },
    { scenes: [scene()], audio: { mode: 'tts', voice: 'fa-IR-DilaraNeural' } },
  ];
  for (const body of bad) {
    const res = await call('POST', '/jobs', body);
    assert.equal(res.status, 422, JSON.stringify(body));
    const json = await res.json();
    assert.equal(json.ok, false);
    assert.doesNotMatch(JSON.stringify(json), /<script>|onerror/);
  }
  assert.equal(calls.renders.length, 0);
  assert.equal(server.jobs.size, 0);
  await close();
});

test('the worker allow-list narrows the vetted templates', async () => {
  const { server } = fakeWorker({ allow: new Set(['counter']) });
  const { call, close } = await listen(server);
  assert.equal((await call('POST', '/jobs', { scenes: [scene('kinetic-title')] })).status, 422);
  assert.equal((await call('POST', '/jobs', { scenes: [scene('counter', {})] })).status, 202);
  const status = await (await call('GET', '/status')).json();
  assert.deepEqual(status.templates.map((t) => t.id), ['counter']);
  await close();
});

test('the same idempotency key returns the same job', async () => {
  const { server } = fakeWorker({ hold: true });
  const { call, close } = await listen(server);
  const body = { scenes: [scene()] };
  const a = await (await call('POST', '/jobs', body, { 'Idempotency-Key': 'media-job-1' })).json();
  const b = await (await call('POST', '/jobs', body, { 'Idempotency-Key': 'media-job-1' })).json();
  assert.equal(a.jobId, b.jobId);
  assert.equal(server.jobs.size, 1);
  await call('DELETE', `/jobs/${a.jobId}`);
  await close();
});

test('cancel stops the running render; a full queue answers 429', async () => {
  const { server, calls } = fakeWorker({ hold: true, maxConcurrent: 1, maxQueue: 1 });
  const { call, close } = await listen(server);
  const first = await (await call('POST', '/jobs', { scenes: [scene()] })).json();
  await waitFor(call, first.jobId, ['running']);
  const second = await (await call('POST', '/jobs', { scenes: [scene()] })).json();
  assert.equal(second.state, 'queued');
  assert.equal((await call('POST', '/jobs', { scenes: [scene()] })).status, 429);
  const cancelled = await (await call('DELETE', `/jobs/${first.jobId}`)).json();
  assert.equal(cancelled.cancelled, true);
  const view = await waitFor(call, first.jobId, ['cancelled', 'failed']);
  assert.equal(view.state, 'cancelled');
  assert.equal(calls.renders.length >= 1, true);
  await call('DELETE', `/jobs/${second.jobId}`);
  await close();
});

test('a job past its timeout fails with timeout and frees the slot', async () => {
  const { server } = fakeWorker({ hold: true, jobGraceMs: 10, minJobTimeoutMs: 50 });
  const { call, close } = await listen(server);
  const res = await call('POST', '/jobs', { scenes: [scene()], timeoutMs: 1 });
  const { jobId, timeoutMs } = await res.json();
  assert.equal(timeoutMs, 50);
  const view = await waitFor(call, jobId, ['failed', 'cancelled']);
  assert.equal(view.state, 'failed');
  assert.equal(view.error, 'timeout');
  await close();
});

test('narration that does not fit the limit fails with narration_too_long', async () => {
  const { server } = fakeWorker({ probeImpl: async () => 50 });
  const { call, close } = await listen(server);
  const res = await call('POST', '/jobs', {
    scenes: [scene('kinetic-title', {}, 4, 'متن')],
    assets: { a: { kind: 'audio', mime: 'audio/mpeg', base64: AUDIO } },
    audio: { mode: 'scenes', lines: { 0: 'a' } },
    maxDurationSec: 20,
  });
  const view = await waitFor(call, (await res.json()).jobId, ['failed', 'done']);
  assert.equal(view.error, 'narration_too_long');
  await close();
});

test('a render failure is reported as render_failed without the raw error text', async () => {
  const { server } = fakeWorker({
    renderImpl: async () => {
      throw Object.assign(new Error('secret path /home/x'), { stderr: 'token=abc' });
    },
  });
  const { call, close } = await listen(server);
  const { jobId } = await (await call('POST', '/jobs', { scenes: [scene()] })).json();
  const view = await waitFor(call, jobId, ['failed']);
  assert.equal(view.error, 'render_failed');
  assert.doesNotMatch(JSON.stringify(view), /secret|token=/);
  await close();
});

test('a captions template takes the scene narration when its text is empty', () => {
  const input = parseJob({ scenes: [scene('kinetic-captions', { text: '' }, 4, 'گفتار این صحنه')] }, { catalog });
  assert.equal(input.scenes[0].props.text, 'گفتار این صحنه');
});

test('the timeline places uploaded audio at zero and spreads caption words over each scene', () => {
  const input = parseJob(
    {
      scenes: [scene('kinetic-title', {}, 4, 'الف ب'), scene('counter', {}, 6, 'ج')],
      assets: { voice: { kind: 'audio', mime: 'audio/mpeg', base64: AUDIO } },
      audio: { mode: 'upload', asset: 'voice' },
    },
    { catalog },
  );
  const plan = planTimeline(input, { voice: 9.5 });
  assert.equal(plan.totalSec, 10);
  assert.deepEqual(plan.narration, [{ asset: 'voice', atSec: 0, sec: 9.5 }]);
  assert.equal(plan.scenes[1].startSec, 4);
  assert.equal(plan.scenes[0].words.length, 2);
});

test('the mix joins scenes without re-encoding video and ducks the music under narration', () => {
  const args = mixArgs({
    list: 'l.txt',
    totalSec: 10,
    narration: [{ file: 'n.mp3', atSec: 0.3, sec: 2 }],
    music: { file: 'm.mp3', volume: 0.2, duck: 0.7 },
    out: 'o.mp4',
  });
  const filter = args[args.indexOf('-filter_complex') + 1];
  assert.match(filter, /adelay=300\|300/);
  assert.match(filter, /volume=0\.300:enable='between\(t,0\.30,2\.30\)'/);
  assert.ok(args.includes('copy'));
  const silent = mixArgs({ list: 'l', totalSec: 3, out: 'o' });
  assert.ok(!silent.includes('-filter_complex'));
  assert.deepEqual(silent.slice(-7), ['-c:v', 'copy', '-t', '3.00', '-movflags', '+faststart', 'o']);
});
