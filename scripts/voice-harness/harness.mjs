#!/usr/bin/env node
/**
 * Persian voice listening-test harness (clip engines map, phase 1).
 *
 *   node scripts/voice-harness/harness.mjs samples --out DIR [--engines edge,piper,elevenlabs] [options]
 *   node scripts/voice-harness/harness.mjs sheet   --samples DIR/samples.json --listeners 8 [--seed 1]
 *   node scripts/voice-harness/harness.mjs score   --dir DIR
 *
 * samples  makes the 8 texts of texts.mjs with each engine that is available and writes DIR/samples.json.
 *          An engine that is not configured is recorded as "skipped" with the reason, never faked.
 *            edge        Edge TTS (route B, needs `pip install edge-tts==7.3.1` and network)   --python, --edge-voice
 *            piper       Piper CLI (route B, CPU, offline)                                      --piper-bin, --piper-model
 *            elevenlabs  ElevenLabs through OpenRouter (route A)  OPENROUTER_API_KEY + --eleven-voice, --eleven-model
 *          Extra files (the owner's recordings as the hidden reference, OpenVoice output) are added with
 *          `--extra route:voice:textId:file` (repeatable).
 * sheet    writes the blind listening sheet (ratings.csv, pairs.csv, blind-key.json) next to samples.json.
 * score    reads the filled ratings.csv and pairs.csv and prints the MOS table and the A or B decision.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { TEXTS } from './texts.mjs';
import { buildSheet, decide, pairsCsv, parseCsv, ratingsCsv, scorePairs, scoreRatings } from './lib.mjs';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const TTS_PY = path.join(here, '..', '..', 'deploy', 'remotion', 'src', 'tts.py');

function parseArgs(argv) {
  const out = { _: [], extra: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) out._.push(a);
    else if (a === '--extra') out.extra.push(argv[++i]);
    else out[a.slice(2)] = argv[++i];
  }
  return out;
}

async function durationOf(file) {
  try {
    const { stdout } = await run(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
    const d = Number(stdout.trim());
    return Number.isFinite(d) ? d : null;
  } catch {
    return null;
  }
}

async function timed(fn) {
  const t = process.hrtime.bigint();
  await fn();
  return Number(process.hrtime.bigint() - t) / 1e9;
}

const safe = (e) => String(e?.stderr || e?.message || e).split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300);

const ENGINES = {
  async edge(o, text, file) {
    const dir = path.dirname(file);
    const txt = `${file}.txt`;
    writeFileSync(txt, text.text);
    await run(o.python || process.env.REMOTION_TTS_PYTHON || 'python3', [TTS_PY, '--voice', o['edge-voice'] || 'fa-IR-DilaraNeural', '--text-file', txt, '--media', file, '--words', path.join(dir, `${path.basename(file)}.words.json`)]);
  },
  async piper(o, text, file) {
    if (!o['piper-model']) throw new Error('no --piper-model');
    const wav = file;
    const p = run(o['piper-bin'] || 'piper', ['-m', o['piper-model'], '-f', wav]);
    p.child.stdin.end(text.text);
    await p;
  },
  async elevenlabs(o, text, file) {
    const key = process.env.OPENROUTER_API_KEY;
    if (!key || !o['eleven-voice']) throw new Error('no OPENROUTER_API_KEY or --eleven-voice');
    const base = (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
    const res = await fetch(`${base}/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: o['eleven-model'] || 'elevenlabs/eleven-v4', input: text.text, voice: o['eleven-voice'], response_format: 'mp3' }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok || !(res.headers.get('content-type') || '').startsWith('audio/')) throw new Error(`HTTP ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  },
};

const META = {
  edge: (o) => ({ route: 'B', voice: `edge-${(o['edge-voice'] || 'fa-IR-DilaraNeural').replace(/^fa-IR-|Neural$/g, '').toLowerCase()}`, ext: 'mp3' }),
  piper: (o) => ({ route: 'B', voice: `piper-${path.basename(o['piper-model'] || 'model').replace(/^fa_IR-|-medium\.onnx$/g, '')}`, ext: 'wav' }),
  elevenlabs: (o) => ({ route: 'A', voice: `eleven-${o['eleven-voice'] || 'unset'}`, ext: 'mp3' }),
};

async function samples(o) {
  if (!o.out) throw new Error('--out DIR is required');
  mkdirSync(o.out, { recursive: true });
  const engines = (o.engines || 'edge,piper,elevenlabs').split(',');
  const list = [];
  for (const engine of engines) {
    if (!ENGINES[engine]) throw new Error(`unknown engine: ${engine}`);
    const meta = META[engine](o);
    for (const text of TEXTS) {
      const file = path.join(o.out, `${meta.voice}-${meta.route}-${text.id}.${meta.ext}`);
      const row = { voice: meta.voice, route: meta.route, engine, textId: text.id, file: path.basename(file), chars: text.text.length };
      try {
        row.generationSeconds = await timed(() => ENGINES[engine](o, text, file));
        row.durationSec = await durationOf(file);
        row.status = 'ok';
      } catch (e) {
        row.status = 'skipped';
        row.reason = safe(e);
      }
      list.push(row);
    }
  }
  for (const spec of o.extra) {
    const [route, voice, textId, ...rest] = spec.split(':');
    const file = rest.join(':');
    list.push({ voice, route, engine: 'extra', textId, file, status: existsSync(file) ? 'ok' : 'skipped', reason: existsSync(file) ? undefined : 'file not found' });
  }
  writeFileSync(path.join(o.out, 'texts.json'), `${JSON.stringify(TEXTS, null, 2)}\n`);
  writeFileSync(path.join(o.out, 'samples.json'), `${JSON.stringify(list, null, 2)}\n`);
  for (const e of engines) {
    const rows = list.filter((r) => r.engine === e);
    const ok = rows.filter((r) => r.status === 'ok');
    console.log(`${e}: ${ok.length}/${rows.length} samples${ok.length ? '' : ` skipped (${rows[0]?.reason})`}`);
  }
}

function sheet(o) {
  const file = o.samples;
  if (!file) throw new Error('--samples DIR/samples.json is required');
  const dir = path.dirname(file);
  const ok = JSON.parse(readFileSync(file, 'utf8')).filter((s) => s.status === 'ok');
  const listeners = Number(o.listeners || 8);
  const { key, rows, pairs } = buildSheet(ok, listeners, Number(o.seed || 1));
  writeFileSync(path.join(dir, 'ratings.csv'), ratingsCsv(rows));
  writeFileSync(path.join(dir, 'pairs.csv'), pairsCsv(pairs, listeners));
  writeFileSync(path.join(dir, 'blind-key.json'), `${JSON.stringify({ key, pairs }, null, 2)}\n`);
  console.log(`${Object.keys(key).length} samples, ${rows.length} rating rows, ${pairs.length} A/B pairs for ${listeners} listeners`);
  console.log('Give listeners ratings.csv and pairs.csv and the audio only; keep blind-key.json.');
}

function score(o) {
  const dir = o.dir;
  if (!dir) throw new Error('--dir DIR is required');
  const { key, pairs } = JSON.parse(readFileSync(path.join(dir, 'blind-key.json'), 'utf8'));
  const { rows, skipped } = scoreRatings(parseCsv(readFileSync(path.join(dir, 'ratings.csv'), 'utf8')), key);
  const prefs = existsSync(path.join(dir, 'pairs.csv')) ? scorePairs(parseCsv(readFileSync(path.join(dir, 'pairs.csv'), 'utf8')), pairs, key) : {};
  const f = (v) => (v === null ? '-' : v.toFixed(2));
  console.log('voice | route | ratings | naturalness | pronunciation | similarity | misread/100 | passes');
  for (const r of rows) console.log(`${r.voice} | ${r.route} | ${r.ratings} | ${f(r.naturalness)} | ${f(r.pronunciation)} | ${f(r.similarity)} | ${f(r.misreadPer100)} | ${r.passes}`);
  console.log(`\nignored cells: ${skipped}`);
  for (const [voice, d] of Object.entries(decide(rows, prefs))) console.log(`${voice}: ${d.route ?? 'drop'} (${d.reason})`);
}

const o = parseArgs(process.argv.slice(2));
const cmd = o._[0];
try {
  if (cmd === 'samples') await samples(o);
  else if (cmd === 'sheet') sheet(o);
  else if (cmd === 'score') score(o);
  else {
    console.error('usage: harness.mjs samples|sheet|score (see the header of this file)');
    process.exit(2);
  }
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
