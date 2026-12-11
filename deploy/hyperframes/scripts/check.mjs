#!/usr/bin/env node
/**
 * The Persian render check of the catalogue: renders every template (or the ids given) with its
 * default props, times it, and writes one contact sheet per template (frames at 25%, 55% and 90%)
 * for a person to inspect. Writes `check.json` with the results.
 *
 *   node scripts/check.mjs <outDir> [ids...] [--sec 8] [--aspect 9:16] [--captions]
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadCatalog, validateProps } from '../src/catalog.mjs';
import { dimensionsFor, ffmpegBin, prepareScene, renderScene, run } from '../src/render.mjs';

const argv = process.argv.slice(2);
const pos = [];
const opt = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--captions') opt.captions = true;
  else if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i];
  else pos.push(argv[i]);
}
const [outDir, ...ids] = pos;
if (!outDir) {
  console.error('usage: check.mjs <outDir> [ids...] [--sec 8] [--aspect 9:16] [--captions]');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const catalog = loadCatalog();
const aspect = opt.aspect ?? '9:16';
const size = dimensionsFor(aspect);
const results = [];
for (const template of catalog.values()) {
  if (ids.length && !ids.includes(template.id)) continue;
  const sec = Number(opt.sec ?? Math.min(template.maxSec ?? 10, Math.max(template.minSec ?? 3, 8)));
  const props = validateProps(template, {});
  const text = 'این زیرنویس آزمایشی کلمه به کلمه روشن می‌شود و عدد 45 را هم دارد';
  const words = opt.captions
    ? text.split(/\s+/).map((w, i, all) => [w, 0.3 + (i * (sec - 0.8)) / all.length, 0.3 + ((i + 1) * (sec - 0.8)) / all.length])
    : [];
  const work = mkdtempSync(path.join(tmpdir(), 'hf-check-'));
  const dir = prepareScene({ template, props, durationSec: sec, size, captions: Boolean(opt.captions), words, dir: path.join(work, 'p') });
  const mp4 = path.join(outDir, `${template.id}-${aspect.replace(':', 'x')}.mp4`);
  const started = Date.now();
  let error;
  try {
    await renderScene(dir, mp4, { quality: 'standard', timeoutMs: 600_000 });
  } catch (e) {
    error = String(e.stderr || e.message).slice(-600);
  }
  const seconds = (Date.now() - started) / 1000;
  let sheet;
  if (!error) {
    sheet = mp4.replace(/\.mp4$/, '.png');
    const times = [0.25, 0.55, 0.9].map((s) => (s * sec).toFixed(2));
    const inputs = times.flatMap((t) => ['-ss', t, '-i', mp4]);
    const scale = aspect === '16:9' ? 640 : 360;
    await run(ffmpegBin(), ['-y', '-v', 'error', ...inputs, '-filter_complex', `[0:v]scale=${scale}:-2[a];[1:v]scale=${scale}:-2[b];[2:v]scale=${scale}:-2[c];[a][b][c]hstack=inputs=3`, '-frames:v', '1', sheet]);
  }
  rmSync(work, { recursive: true, force: true });
  const row = { id: template.id, family: template.family, needsFootage: template.needsFootage, aspect, sec, renderSec: Math.round(seconds * 10) / 10, ok: !error, ...(error ? { error } : { sheet: path.basename(sheet) }) };
  results.push(row);
  console.log(JSON.stringify(row));
}
writeFileSync(path.join(outDir, `check-${aspect.replace(':', 'x')}.json`), JSON.stringify(results, null, 2));
