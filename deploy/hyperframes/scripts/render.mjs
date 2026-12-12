#!/usr/bin/env node
/**
 * Renders one vetted template with JSON props to an MP4 (clip engines map, phase 1 spike).
 *
 *   node scripts/render.mjs <template> <props.json> <out.mp4> [--quality draft|standard|high]
 *        [--fps 30] [--workers N] [--templates <dir>] [--json]
 *
 * The model never supplies HTML: <template> must be a folder name under the templates directory, and
 * the props are checked against the variables the template declares (data-composition-variables)
 * before anything runs. A temporary project is assembled from the template, the local GSAP build and
 * the local Vazirmatn fonts, so the render needs no network.
 */
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.join(here, '..');
export const DEFAULT_TEMPLATES = path.join(ROOT, 'spike', 'templates');
const FONT_FILES = ['Vazirmatn-Regular.ttf', 'Vazirmatn-Bold.ttf', 'Vazirmatn-OFL.txt'];
export const QUALITIES = ['draft', 'standard', 'high'];
export const MAX_STRING = 2000;
const TEMPLATE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;

export class PropsError extends Error {
  constructor(problems) {
    super(`invalid props: ${problems.join('; ')}`);
    this.problems = problems;
  }
}

export function fontDir() {
  const candidates = [process.env.HF_FONT_DIR, path.join(ROOT, 'fonts'), path.join(ROOT, '..', 'remotion', 'public', 'fonts')];
  return candidates.find((d) => d && FONT_FILES.every((f) => existsSync(path.join(d, f))));
}

export function gsapFile() {
  const p = path.join(ROOT, 'node_modules', 'gsap', 'dist', 'gsap.min.js');
  return existsSync(p) ? p : undefined;
}

/** Variables a template declares: [{id, type, default}] */
export function declaredVariables(html) {
  const m = html.match(/data-composition-variables='([^']*)'/) ?? html.match(/data-composition-variables="([^"]*)"/);
  if (!m) return [];
  return JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'"));
}

export function resolveTemplate(id, templatesDir = DEFAULT_TEMPLATES) {
  if (typeof id !== 'string' || !TEMPLATE_ID.test(id)) throw new PropsError(['template id must match [a-z0-9-]']);
  const file = path.join(templatesDir, id, 'index.html');
  if (!existsSync(file)) throw new PropsError([`unknown template: ${id}`]);
  return file;
}

/** Throws PropsError when props do not fit the declared variables. Returns the props as given. */
export function validateProps(props, declared) {
  const problems = [];
  if (props === null || typeof props !== 'object' || Array.isArray(props)) throw new PropsError(['props must be a JSON object']);
  const byId = new Map(declared.map((v) => [v.id, v]));
  for (const [key, value] of Object.entries(props)) {
    const v = byId.get(key);
    if (!v) {
      problems.push(`unknown prop: ${key}`);
      continue;
    }
    if (v.type === 'string') {
      if (typeof value !== 'string') problems.push(`${key}: string expected`);
      else if (value.length > MAX_STRING) problems.push(`${key}: longer than ${MAX_STRING} characters`);
    } else if (v.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) problems.push(`${key}: finite number expected`);
    } else if (v.type === 'color') {
      if (typeof value !== 'string' || !COLOR.test(value)) problems.push(`${key}: #rrggbb expected`);
    } else {
      problems.push(`${key}: type ${v.type} is not accepted by the spike`);
    }
  }
  if (problems.length) throw new PropsError(problems);
  return props;
}

export function prepareProject({ templateFile, props, fonts = fontDir(), gsap = gsapFile() }) {
  if (!fonts) throw new Error('Vazirmatn fonts not found (set HF_FONT_DIR or build from the repository root)');
  if (!gsap) throw new Error('gsap is not installed: run npm ci in deploy/hyperframes');
  const dir = mkdtempSync(path.join(tmpdir(), 'hf-project-'));
  cpSync(templateFile, path.join(dir, 'index.html'));
  mkdirSync(path.join(dir, 'vendor'));
  cpSync(gsap, path.join(dir, 'vendor', 'gsap.min.js'));
  mkdirSync(path.join(dir, 'fonts'));
  for (const f of FONT_FILES) cpSync(path.join(fonts, f), path.join(dir, 'fonts', f));
  writeFileSync(path.join(dir, 'hyperframes.json'), JSON.stringify({ paths: { blocks: 'compositions', components: 'compositions/components', assets: 'assets' }, media: { autoProxy: true } }));
  writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ id: 'job', name: 'job' }));
  writeFileSync(path.join(dir, 'props.json'), JSON.stringify(props));
  return dir;
}

export async function render({ template, propsFile, out, quality = 'standard', fps = 30, workers, templatesDir = DEFAULT_TEMPLATES }) {
  if (!QUALITIES.includes(quality)) throw new PropsError([`quality must be one of ${QUALITIES.join(', ')}`]);
  const templateFile = resolveTemplate(template, templatesDir);
  const props = JSON.parse(readFileSync(propsFile, 'utf8'));
  validateProps(props, declaredVariables(readFileSync(templateFile, 'utf8')));
  const dir = prepareProject({ templateFile, props });
  const bin = path.join(ROOT, 'node_modules', '.bin', 'hyperframes');
  const args = ['render', dir, '--output', path.resolve(out), '--quality', quality, '--fps', String(fps), '--variables-file', path.join(dir, 'props.json')];
  if (workers) args.push('--workers', String(workers));
  const started = process.hrtime.bigint();
  try {
    const { stdout, stderr } = await run(existsSync(bin) ? bin : 'hyperframes', args, { maxBuffer: 16 * 1024 * 1024, timeout: 600_000 });
    return { seconds: Number(process.hrtime.bigint() - started) / 1e9, stdout, stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') opt.json = true;
    else if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i];
    else pos.push(argv[i]);
  }
  if (pos.length !== 3) {
    console.error('usage: render.mjs <template> <props.json> <out.mp4> [--quality draft|standard|high] [--fps 30] [--workers N] [--json]');
    process.exit(2);
  }
  try {
    const r = await render({
      template: pos[0],
      propsFile: pos[1],
      out: pos[2],
      quality: opt.quality,
      fps: opt.fps ? Number(opt.fps) : undefined,
      workers: opt.workers ? Number(opt.workers) : undefined,
      templatesDir: opt.templates,
    });
    if (opt.json) console.log(JSON.stringify({ template: pos[0], quality: opt.quality ?? 'standard', seconds: r.seconds }));
    else console.log(`rendered ${pos[0]} in ${r.seconds.toFixed(1)} s -> ${pos[2]}`);
  } catch (e) {
    console.error(e instanceof PropsError ? e.message : `render failed: ${e.stderr || e.stdout || e.message}`);
    process.exit(e instanceof PropsError ? 2 : 1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2));
