/**
 * HiveGPT effects render worker. Same API shape as the storyboard worker (deploy/remotion):
 *
 *   GET    /health          queue counters (no token)
 *   GET    /status          config, templates, jobs (bearer token)
 *   GET    /logs            the worker's own log ring (bearer token)
 *   POST   /jobs            queue a job; `Idempotency-Key` returns the job already made for it
 *   GET    /jobs/:id        state, stage, progress
 *   GET    /jobs/:id/video  the MP4 once done
 *   DELETE /jobs/:id        cancel (kills the running render and its browser)
 *
 * A job is only a list of scenes `{ template, props, durationSec, narration? }` plus base64
 * narration audio and a music choice. Templates are the vetted folders under `templates/`; props
 * are checked against each template's declared variables. No HTML or script is ever accepted.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog, publicTemplate } from './catalog.mjs';
import { AUDIO_MIME, InputError, parseJob, spreadWords } from './input.mjs';
import { dimensionsFor, mix, musicDir, prepareScene, probeSec, renderScene } from './render.mjs';

const intEnv = (name, fallback, min, max) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : fallback;
};
const PORT = intEnv('PORT', 3300, 1, 65535);
const TOKEN = (process.env.HYPERFRAMES_SERVICE_TOKEN || '').trim();
const MAX_CONCURRENT = intEnv('HYPERFRAMES_MAX_CONCURRENT', 1, 1, 4);
const MAX_QUEUE = intEnv('HYPERFRAMES_MAX_QUEUE', 4, 1, 40);
const JOB_TIMEOUT_MS = intEnv('HYPERFRAMES_JOB_TIMEOUT_MS', 600_000, 30_000, 3_600_000);
const JOB_TIMEOUT_MAX_MS = intEnv('HYPERFRAMES_JOB_TIMEOUT_MAX_MS', 1_800_000, 60_000, 3_600_000);
const BODY_LIMIT = intEnv('HYPERFRAMES_BODY_LIMIT_MB', 40, 1, 200) * 1024 * 1024;
const RESULT_TTL_MS = intEnv('HYPERFRAMES_RESULT_TTL_MS', 30 * 60_000, 60_000, 6 * 3_600_000);
const MAX_DURATION_SEC = intEnv('HYPERFRAMES_MAX_DURATION_SEC', 300, 5, 300);
const QUALITY = ['draft', 'standard', 'high'].includes(process.env.HYPERFRAMES_QUALITY) ? process.env.HYPERFRAMES_QUALITY : 'standard';
const WORK_DIR_PREFIX = 'hivegpt-effects-';
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{6,80}$/;
/** Seconds of silence before a scene's narration starts and after it ends */
export const NARRATION_LEAD_SEC = 0.3;
export const NARRATION_TAIL_SEC = 0.5;

const send = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store' });
  res.end(text);
};

const makeError = (code, message, status = 500) => Object.assign(new Error(message), { code, status });

/** Constant-time bearer check. */
export function sameToken(header, token) {
  if (!token) return false;
  const given = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : '';
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Text that may reach a log or a job view: one line, no control characters, capped. */
const clean = (s, max = 300) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, max);

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(makeError('too_large', `The body is over ${Math.round(limit / 1024 / 1024)} MB`, 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(makeError('invalid_input', 'The body is not JSON', 400));
      }
    });
    req.on('error', reject);
  });
}

export function createLog(max = 500) {
  const entries = [];
  let id = 0;
  const log = (level, event, data = {}, jobId) => {
    id += 1;
    entries.push({ id, at: new Date().toISOString(), level, event, ...(jobId ? { jobId } : {}), ...data });
    if (entries.length > max) entries.shift();
    if (process.env.NODE_ENV !== 'test') console.log(JSON.stringify(entries.at(-1)));
  };
  const rank = { debug: 0, info: 1, warn: 2, error: 3 };
  return {
    info: (e, d, j) => log('info', e, d, j),
    warn: (e, d, j) => log('warn', e, d, j),
    error: (e, d, j) => log('error', e, d, j),
    get: ({ limit = 200, level = 'debug', after = 0 } = {}) =>
      entries.filter((e) => e.id > Number(after) && rank[e.level] >= (rank[level] ?? 0)).slice(-Math.min(500, Number(limit) || 200)),
    lastId: () => id,
  };
}

/** FIFO queue: at most `maxConcurrent` run; a full queue answers busy (429). */
export function createQueue(maxConcurrent, maxQueue) {
  let active = 0;
  const waiting = [];
  const pump = () => {
    while (active < maxConcurrent && waiting.length > 0) {
      const next = waiting.shift();
      active += 1;
      Promise.resolve()
        .then(() => next.run())
        .catch(() => undefined)
        .finally(() => {
          active -= 1;
          pump();
        });
    }
  };
  const full = () => active >= maxConcurrent && waiting.length >= maxQueue;
  return {
    stats: () => ({ active, waiting: waiting.length, maxConcurrent, maxQueue }),
    full,
    position: (id) => waiting.findIndex((item) => item.id === id),
    remove(id) {
      const at = waiting.findIndex((item) => item.id === id);
      if (at < 0) return false;
      waiting.splice(at, 1);
      return true;
    },
    enqueue(id, run) {
      if (full()) throw makeError('busy', 'The render queue is full', 429);
      waiting.push({ id, run });
      pump();
    },
  };
}

/**
 * Final scene lengths, narration placement and caption words. Narration lengthens a scene and
 * never shortens it; the parts of one scene play back to back.
 */
export function planTimeline(input, partSec) {
  const scenes = input.scenes.map((s) => ({ ...s }));
  const lineOf = new Map(input.audio.lines.map((l) => [l.index, l.parts]));
  const speech = scenes.map((_, i) => (lineOf.get(i) ?? []).reduce((sum, id) => sum + (partSec[id] ?? 0), 0));
  scenes.forEach((scene, i) => {
    if (speech[i] > 0) scene.durationSec = Math.max(scene.durationSec, Math.round((NARRATION_LEAD_SEC + speech[i] + NARRATION_TAIL_SEC) * 10) / 10);
  });
  const narration = [];
  let at = 0;
  scenes.forEach((scene, i) => {
    scene.startSec = at;
    const parts = lineOf.get(i) ?? [];
    let offset = at + NARRATION_LEAD_SEC;
    for (const id of parts) {
      narration.push({ asset: id, atSec: offset, sec: partSec[id] ?? 0 });
      offset += partSec[id] ?? 0;
    }
    if (input.audio.mode === 'scenes') {
      scene.words = speech[i] > 0 ? spreadWords(scene.narration, NARRATION_LEAD_SEC, NARRATION_LEAD_SEC + speech[i]) : [];
    } else if (input.audio.mode === 'upload') {
      scene.words = spreadWords(scene.narration, 0.1, scene.durationSec - 0.2);
    } else {
      scene.words = [];
    }
    at += scene.durationSec;
  });
  if (input.audio.mode === 'upload') {
    narration.push({ asset: input.audio.asset, atSec: 0, sec: partSec[input.audio.asset] ?? at });
  }
  return { scenes, narration, totalSec: Math.round(at * 100) / 100 };
}

function jobView(job, queue) {
  const position = job.state === 'queued' ? queue.position(job.id) : -1;
  return {
    ok: true,
    jobId: job.id,
    state: job.state,
    stage: job.stage,
    progress: Math.round(job.progress * 1000) / 1000,
    ...(position >= 0 ? { position: position + 1 } : {}),
    createdAt: new Date(job.createdAt).toISOString(),
    ...(job.startedAt ? { startedAt: new Date(job.startedAt).toISOString() } : {}),
    ...(job.finishedAt ? { finishedAt: new Date(job.finishedAt).toISOString() } : {}),
    timeoutMs: job.timeoutMs,
    timings: job.timings,
    ...(job.result.durationSec ? { durationSec: job.result.durationSec, width: job.result.width, height: job.result.height } : {}),
    ...(job.result.bytes ? { bytes: job.result.bytes } : {}),
    warnings: job.warnings,
    ...(job.error ? { error: job.error.code, message: job.error.message, ...(job.error.errors ? { errors: job.error.errors } : {}) } : {}),
  };
}

/**
 * `renderImpl(dir, out, opts)`, `probeImpl(file)` and `mixImpl(opts)` are injectable so tests
 * run without Chrome or ffmpeg.
 */
export function createServer({
  token = TOKEN,
  catalog = loadCatalog(),
  allow = process.env.HYPERFRAMES_TEMPLATES ? new Set(process.env.HYPERFRAMES_TEMPLATES.split(',').map((s) => s.trim()).filter(Boolean)) : undefined,
  renderImpl = renderScene,
  probeImpl = probeSec,
  mixImpl = mix,
  prepareImpl = prepareScene,
  maxConcurrent = MAX_CONCURRENT,
  maxQueue = MAX_QUEUE,
  jobTimeoutMs = JOB_TIMEOUT_MS,
  minJobTimeoutMs = 30_000,
  jobGraceMs = 5000,
  resultTtlMs = RESULT_TTL_MS,
  bodyLimit = BODY_LIMIT,
  maxDurationSec = MAX_DURATION_SEC,
  quality = QUALITY,
  music = musicDir(),
  log = createLog(),
} = {}) {
  const queue = createQueue(maxConcurrent, maxQueue);
  const jobs = new Map();
  const keys = new Map();
  const startedAt = Date.now();
  const counters = { accepted: 0, done: 0, failed: 0, cancelled: 0, rejected: 0 };

  const forget = (job) => {
    jobs.delete(job.id);
    if (job.idempotencyKey && keys.get(job.idempotencyKey) === job.id) keys.delete(job.idempotencyKey);
    fs.rm(job.workDir, { recursive: true, force: true }).catch(() => undefined);
  };

  const finish = (job, state, error) => {
    if (job.finishedAt) return;
    job.state = state;
    job.finishedAt = Date.now();
    if (state === 'done') {
      job.progress = 1;
      job.stage = 'done';
    }
    if (error) job.error = error;
    clearTimeout(job.timer);
    clearTimeout(job.deadline);
    counters[state === 'done' ? 'done' : state === 'cancelled' ? 'cancelled' : 'failed'] += 1;
    log[state === 'failed' ? 'error' : 'info']('job.finish', { state, stage: job.stage, code: error?.code, ms: job.finishedAt - (job.startedAt ?? job.createdAt), ...job.timings }, job.id);
    if (state !== 'done') fs.rm(path.join(job.workDir, 'scenes'), { recursive: true, force: true }).catch(() => undefined);
    const ttl = setTimeout(() => forget(job), resultTtlMs);
    ttl.unref?.();
  };

  async function runJob(job) {
    const input = job.input;
    job.setStage('assets', 0.02);
    const files = {};
    for (const [id, asset] of Object.entries(input.assets)) {
      const file = path.join(job.workDir, `${id}.${AUDIO_MIME.get(asset.mime)}`);
      await fs.writeFile(file, Buffer.from(asset.base64, 'base64'));
      files[id] = file;
    }
    job.input.assets = {};
    job.setStage('tts', 0.04);
    const partSec = {};
    for (const [id, file] of Object.entries(files)) {
      const sec = await probeImpl(file, { signal: job.abort.signal });
      if (!(sec > 0)) throw makeError('invalid_input', `assets.${id}: the audio could not be read`, 422);
      partSec[id] = sec;
    }
    const plan = planTimeline(input, partSec);
    if (plan.totalSec > input.maxDurationSec + 0.05) {
      throw makeError('narration_too_long', `The narration needs ${Math.round(plan.totalSec)}s but the limit is ${input.maxDurationSec}s; shorten the narration`, 422);
    }
    const size = dimensionsFor(input.aspectRatio, input.shortSide);
    job.result.width = size.width;
    job.result.height = size.height;
    const sceneFiles = [];
    await fs.mkdir(path.join(job.workDir, 'scenes'), { recursive: true });
    const renderStart = Date.now();
    for (const [i, scene] of plan.scenes.entries()) {
      if (job.abort.signal.aborted) throw makeError('cancelled', 'The job was cancelled');
      job.setStage('render', 0.05 + (0.85 * i) / plan.scenes.length);
      const dir = path.join(job.workDir, 'scenes', `p${i}`);
      const own = Boolean(scene.template.ownCaptions);
      prepareImpl({
        template: scene.template,
        props: scene.props,
        durationSec: scene.durationSec,
        size,
        captions: input.captions && !own && scene.words.length > 0,
        words: scene.words,
        dir,
      });
      const out = path.join(job.workDir, 'scenes', `s${i}.mp4`);
      const started = Date.now();
      await renderImpl(dir, out, { signal: job.abort.signal, quality, timeoutMs: job.timeoutMs });
      await fs.rm(dir, { recursive: true, force: true });
      log.info('scene.ok', { index: i, template: scene.template.id, sec: scene.durationSec, ms: Date.now() - started }, job.id);
      sceneFiles.push(out);
    }
    job.timings.renderMs = Date.now() - renderStart;
    job.setStage('encode', 0.92);
    const encodeStart = Date.now();
    const output = path.join(job.workDir, 'out.mp4');
    const track = input.music && music ? path.join(music, `${input.music.track}.mp3`) : null;
    const hasTrack = track ? await fs.stat(track).then(() => true, () => false) : false;
    if (input.music && !hasTrack) job.warnings.push('music_missing: the music track is not installed');
    await mixImpl({
      files: sceneFiles,
      workDir: job.workDir,
      totalSec: plan.totalSec,
      narration: plan.narration.map((n) => ({ file: files[n.asset], atSec: n.atSec, sec: n.sec })),
      music: hasTrack ? { file: track, volume: input.music.volume, duck: input.music.duck } : undefined,
      out: output,
      signal: job.abort.signal,
    });
    job.timings.encodeMs = Date.now() - encodeStart;
    const stat = await fs.stat(output);
    await fs.rm(path.join(job.workDir, 'scenes'), { recursive: true, force: true });
    job.result.file = output;
    job.result.bytes = stat.size;
    job.result.durationSec = plan.totalSec;
  }

  const start = (job) => async () => {
    if (job.cancelled) return;
    job.state = 'running';
    job.startedAt = Date.now();
    let timedOut = false;
    job.timer = setTimeout(() => {
      timedOut = true;
      job.abort.abort();
    }, job.timeoutMs);
    const deadline = new Promise((_, reject) => {
      job.deadline = setTimeout(() => reject(makeError('timeout', `Job exceeded ${job.timeoutMs}ms`)), job.timeoutMs + jobGraceMs);
      job.deadline.unref?.();
    });
    const work = runJob(job);
    work.catch(() => undefined);
    try {
      await Promise.race([work, deadline]);
      finish(job, 'done');
    } catch (raw) {
      job.abort.abort();
      if (job.cancelled) finish(job, 'cancelled', { code: 'cancelled', message: 'The job was cancelled' });
      else if (timedOut || raw?.code === 'timeout') finish(job, 'failed', { code: 'timeout', message: `Job exceeded ${job.timeoutMs}ms at stage ${job.stage}` });
      else {
        const known = ['invalid_input', 'narration_too_long'].includes(raw?.code);
        finish(job, 'failed', { code: known ? raw.code : 'render_failed', message: known ? clean(raw.message) : 'The render failed' });
        if (!known) log.error('job.exception', { stage: job.stage, message: clean(raw?.message), stderr: clean(raw?.stderr, 600) }, job.id);
      }
    }
  };

  const cancelJob = (job) => {
    if (job.finishedAt) return false;
    job.cancelled = true;
    if (queue.remove(job.id)) {
      finish(job, 'cancelled', { code: 'cancelled', message: 'The job was cancelled' });
      return true;
    }
    job.abort.abort();
    return true;
  };

  const health = () => ({ ok: true, ...queue.stats(), jobs: jobs.size, templates: catalog.size, uptimeSec: Math.round((Date.now() - startedAt) / 1000) });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://worker');
    try {
      if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, health());
      if (!sameToken(req.headers.authorization, token)) return send(res, 401, { error: 'unauthorized', message: 'Unauthorized' });
      if (req.method === 'GET' && url.pathname === '/status') {
        return send(res, 200, {
          ...health(),
          config: { maxConcurrent, maxQueue, jobTimeoutMs, bodyLimitMb: Math.round(bodyLimit / 1024 / 1024), maxDurationSec, quality, music: Boolean(music) },
          counters,
          templates: [...catalog.values()].filter((t) => !allow || allow.has(t.id)).map(publicTemplate),
          activeJobs: [...jobs.values()].filter((job) => !job.finishedAt).map((job) => jobView(job, queue)),
          memory: { rssMb: Math.round(process.memoryUsage().rss / 1024 / 1024) },
          lastLogId: log.lastId(),
        });
      }
      if (req.method === 'GET' && url.pathname === '/logs') {
        return send(res, 200, { ok: true, entries: log.get({ limit: url.searchParams.get('limit'), level: url.searchParams.get('level') ?? 'debug', after: url.searchParams.get('after') ?? 0 }), lastId: log.lastId() });
      }
      if (req.method === 'POST' && url.pathname === '/jobs') {
        const header = req.headers['idempotency-key'];
        const key = typeof header === 'string' && IDEMPOTENCY_KEY.test(header) ? header : null;
        const known = key ? jobs.get(keys.get(key)) : undefined;
        if (known) {
          req.resume();
          await new Promise((resolve) => req.on('end', resolve).on('error', resolve));
          log.info('job.resubmitted', { state: known.state }, known.id);
          return send(res, 200, jobView(known, queue));
        }
        const body = await readBody(req, bodyLimit);
        let input;
        try {
          input = parseJob(body, { catalog, allow, maxDurationSec });
        } catch (error) {
          counters.rejected += 1;
          throw error;
        }
        if (queue.full()) throw makeError('busy', 'The render queue is full', 429);
        const requested = Number(body.timeoutMs);
        const id = crypto.randomUUID().slice(0, 12);
        const job = {
          id,
          state: 'queued',
          stage: 'queued',
          progress: 0,
          createdAt: Date.now(),
          startedAt: null,
          finishedAt: null,
          timeoutMs: Number.isFinite(requested) && requested > 0 ? Math.min(JOB_TIMEOUT_MAX_MS, Math.max(minJobTimeoutMs, requested)) : jobTimeoutMs,
          timings: { renderMs: 0, encodeMs: 0 },
          warnings: [],
          result: {},
          cancelled: false,
          abort: new AbortController(),
          input,
          idempotencyKey: key ?? undefined,
          workDir: await fs.mkdtemp(path.join(os.tmpdir(), WORK_DIR_PREFIX)),
          setStage(stage, progress) {
            job.stage = stage;
            if (progress != null) job.progress = Math.max(job.progress, progress);
          },
        };
        try {
          queue.enqueue(job.id, start(job));
        } catch (error) {
          await fs.rm(job.workDir, { recursive: true, force: true });
          throw error;
        }
        jobs.set(job.id, job);
        if (key) keys.set(key, job.id);
        counters.accepted += 1;
        log.info('job.queued', { scenes: input.scenes.length, templates: [...new Set(input.scenes.map((s) => s.template.id))].join(','), audio: input.audio.mode, timeoutMs: job.timeoutMs }, job.id);
        return send(res, 202, jobView(job, queue));
      }
      const match = /^\/jobs\/([a-f0-9-]{6,40})(\/video)?$/.exec(url.pathname);
      if (match) {
        const job = jobs.get(match[1]);
        if (!job) return send(res, 404, { error: 'not_found', message: 'Unknown or expired job' });
        if (req.method === 'GET' && !match[2]) return send(res, 200, jobView(job, queue));
        if (req.method === 'DELETE' && !match[2]) {
          const cancelled = cancelJob(job);
          log.info('job.cancel', { cancelled, state: job.state }, job.id);
          return send(res, 200, { ...jobView(job, queue), cancelled });
        }
        if (req.method === 'GET' && match[2]) {
          if (job.state !== 'done' || !job.result.file) return send(res, 409, { error: 'not_ready', message: `The job is ${job.state}` });
          res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': job.result.bytes, 'Cache-Control': 'no-store' });
          const stream = createReadStream(job.result.file);
          stream.on('error', () => res.destroy());
          res.on('close', () => stream.destroy());
          stream.pipe(res);
          return undefined;
        }
      }
      return send(res, 404, { error: 'not_found', message: 'Not found' });
    } catch (error) {
      const status = error instanceof InputError ? 422 : error?.status || 500;
      const code = error?.code || 'failed';
      log.warn('request.fail', { code, status });
      return send(res, status, {
        ok: false,
        error: code,
        message: status >= 500 ? 'Request failed' : clean(error?.message, 600),
        ...(error?.errors ? { errors: error.errors.map((e) => clean(e, 200)) } : {}),
      });
    }
  });
  /** Longer than any client poll gap, so a reused keep-alive socket is not closed under a request */
  server.keepAliveTimeout = 65_000;
  server.jobs = jobs;
  server.log = log;
  return server;
}

/** Removes the work dirs a crashed worker left behind (startup only). */
export async function sweepTempDirs(dir = os.tmpdir()) {
  let removed = 0;
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory() && entry.name.startsWith(WORK_DIR_PREFIX)) {
      await fs.rm(path.join(dir, entry.name), { recursive: true, force: true }).catch(() => undefined);
      removed += 1;
    }
  }
  return removed;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (TOKEN.length < 32) {
    console.error('[effects] HYPERFRAMES_SERVICE_TOKEN must be at least 32 characters');
    process.exit(1);
  }
  const server = createServer();
  const swept = await sweepTempDirs();
  if (swept) server.log.warn('startup.swept_temp_dirs', { count: swept });
  server.listen(PORT, () => server.log.info('server.listening', { port: PORT, maxConcurrent: MAX_CONCURRENT, maxQueue: MAX_QUEUE, quality: QUALITY }));
}
