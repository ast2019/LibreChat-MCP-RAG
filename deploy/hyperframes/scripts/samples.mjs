#!/usr/bin/env node
/**
 * End-to-end run of the Persian sample texts (samples/fa.json) through a real worker: narration
 * per scene (Edge TTS through the `edge-tts` CLI when `--edge-tts` names it, else none), one
 * POST /jobs per sample, polling, the MP4 download and a contact sheet of frames per sample.
 * The scene plans are written by hand here; in the app the wizard's planner writes them.
 *
 *   node scripts/samples.mjs <outDir> [--edge-tts /path/to/edge-tts] [--voice fa-IR-DilaraNeural] [--only id]
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/catalog.mjs';
import { ffmpegBin, probeSec, run } from '../src/render.mjs';
import { createServer } from '../src/server.mjs';

const argv = process.argv.slice(2);
const pos = [];
const opt = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i];
  else pos.push(argv[i]);
}
const [outDir] = pos;
if (!outDir) {
  console.error('usage: samples.mjs <outDir> [--edge-tts bin] [--voice name] [--only id]');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const token = 'sample-token-'.padEnd(40, 'x');
const server = createServer({ token, maxQueue: 10 });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const call = async (method, p, body) => {
  const res = await fetch(base + p, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return res;
};
const samples = JSON.parse(readFileSync(path.join(ROOT, 'samples', 'fa.json'), 'utf8')).filter((s) => !opt.only || s.id === opt.only);
const report = [];
for (const sample of samples) {
  const assets = {};
  const lines = {};
  if (opt['edge-tts']) {
    for (const [i, scene] of sample.scenes.entries()) {
      if (!scene.narration) continue;
      const file = path.join(outDir, `${sample.id}-n${i}.mp3`);
      execFileSync(opt['edge-tts'], ['--voice', opt.voice ?? 'fa-IR-DilaraNeural', '--text', scene.narration, '--write-media', file], { stdio: 'ignore' });
      assets[`nar-${i}`] = { kind: 'audio', mime: 'audio/mpeg', base64: readFileSync(file).toString('base64') };
      lines[i] = `nar-${i}`;
    }
  }
  const started = Date.now();
  const res = await call('POST', '/jobs', {
    scenes: sample.scenes,
    aspectRatio: '9:16',
    captions: true,
    music: { track: 'ambient', volume: 0.18, duck: 0.72 },
    assets,
    audio: Object.keys(lines).length ? { mode: 'scenes', lines } : { mode: 'none' },
    maxDurationSec: 90,
    timeoutMs: 600_000,
  });
  const accepted = await res.json();
  if (res.status !== 202) {
    report.push({ id: sample.id, ok: false, status: res.status, error: accepted });
    console.log(JSON.stringify(report.at(-1)));
    continue;
  }
  let view;
  for (;;) {
    view = await (await call('GET', `/jobs/${accepted.jobId}`)).json();
    if (['done', 'failed', 'cancelled'].includes(view.state)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const totalSec = (Date.now() - started) / 1000;
  if (view.state !== 'done') {
    report.push({ id: sample.id, ok: false, view, logs: server.log.get({ level: 'warn' }).slice(-5) });
    console.log(JSON.stringify(report.at(-1)));
    continue;
  }
  const mp4 = path.join(outDir, `${sample.id}.mp4`);
  writeFileSync(mp4, Buffer.from(await (await call('GET', `/jobs/${accepted.jobId}/video`)).arrayBuffer()));
  const sec = await probeSec(mp4);
  /** One frame 60% into each scene, as the worker planned them */
  let at = 0;
  const times = [];
  const planned = server.log.get({ limit: 500 }).filter((e) => e.jobId === accepted.jobId && e.event === 'scene.ok');
  for (const entry of planned) {
    times.push(at + entry.sec * 0.6);
    at += entry.sec;
  }
  const sheet = path.join(outDir, `${sample.id}.png`);
  const inputs = times.flatMap((t) => ['-ss', t.toFixed(2), '-i', mp4]);
  const scaled = times.map((_, i) => `[${i}:v]scale=240:-2[v${i}]`).join(';');
  await run(ffmpegBin(), ['-y', '-v', 'error', ...inputs, '-filter_complex', `${scaled};${times.map((_, i) => `[v${i}]`).join('')}hstack=inputs=${times.length}`, '-frames:v', '1', sheet]);
  const audio = execFileSync(process.env.HYPERFRAMES_FFPROBE_PATH || 'ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', mp4]).toString().trim();
  report.push({ id: sample.id, ok: true, scenes: sample.scenes.length, videoSec: sec && Math.round(sec * 10) / 10, wallSec: Math.round(totalSec * 10) / 10, renderMs: view.timings.renderMs, encodeMs: view.timings.encodeMs, bytes: view.bytes, audio: audio || 'none', narrationLines: Object.keys(lines).length, sheet: path.basename(sheet) });
  console.log(JSON.stringify(report.at(-1)));
}
writeFileSync(path.join(outDir, 'samples.json'), JSON.stringify(report, null, 2));
server.close();
