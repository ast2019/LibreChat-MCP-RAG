#!/usr/bin/env node
/**
 * Renders one vetted template to an MP4 and (optionally) a few PNG frames, for the Persian check.
 *
 *   node scripts/scene.mjs <template> <out.mp4> [--props props.json] [--sec 6] [--aspect 9:16]
 *        [--frames 0.3,0.7] [--captions] [--quality draft|standard] [--json]
 *
 * Props default to the template's declared defaults; they are validated like a job's.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadCatalog, validateProps } from '../src/catalog.mjs';
import { dimensionsFor, ffmpegBin, prepareScene, renderScene, run } from '../src/render.mjs';

const argv = process.argv.slice(2);
const pos = [];
const opt = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--captions' || argv[i] === '--json') opt[argv[i].slice(2)] = true;
  else if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i];
  else pos.push(argv[i]);
}
const [id, out] = pos;
const catalog = loadCatalog();
const template = catalog.get(id);
if (!template || !out) {
  console.error(`usage: scene.mjs <${[...catalog.keys()].join('|')}> <out.mp4> [--props f] [--sec n] [--aspect a] [--frames 0.3,0.7]`);
  process.exit(2);
}
const props = validateProps(template, opt.props ? JSON.parse(readFileSync(opt.props, 'utf8')) : {});
const sec = Number(opt.sec ?? 6);
const size = dimensionsFor(opt.aspect ?? '9:16');
const work = mkdtempSync(path.join(tmpdir(), 'hf-scene-'));
const words = opt.captions
  ? String(props.title ?? props.text ?? 'این یک زیرنویس آزمایشی است که کلمه به کلمه روشن می‌شود')
      .split(/\s+/)
      .filter(Boolean)
      .map((w, i, all) => [w, (i * (sec - 0.6)) / all.length + 0.3, ((i + 1) * (sec - 0.6)) / all.length + 0.3])
  : [];
const dir = prepareScene({ template, props, durationSec: sec, size, captions: Boolean(opt.captions), words, dir: path.join(work, 'p') });
const started = process.hrtime.bigint();
try {
  await renderScene(dir, path.resolve(out), { quality: opt.quality ?? 'standard' });
} catch (e) {
  console.error(`render failed: ${e.stderr || e.message}`);
  process.exit(1);
}
const seconds = Number(process.hrtime.bigint() - started) / 1e9;
const frames = [];
for (const share of String(opt.frames ?? '').split(',').filter(Boolean)) {
  const png = out.replace(/\.mp4$/, `-${share}.png`);
  await run(ffmpegBin(), ['-y', '-v', 'error', '-ss', String(Number(share) * sec), '-i', out, '-frames:v', '1', png]);
  frames.push(png);
}
rmSync(work, { recursive: true, force: true });
if (opt.json) console.log(JSON.stringify({ template: id, sec, aspect: opt.aspect ?? '9:16', seconds: Math.round(seconds * 10) / 10, frames }));
else console.log(`rendered ${id} (${sec}s) in ${seconds.toFixed(1)} s -> ${out}`);
