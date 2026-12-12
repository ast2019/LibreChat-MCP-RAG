/**
 * The vetted template catalogue: every folder under `templates/` (except `_shared`) holds an
 * `index.html` that declares its variables (`data-composition-variables`) and a `meta.json` with
 * its family, `needsFootage` and Persian label. Requests name a template id and give JSON props;
 * the props are checked here against the declaration before anything renders. No HTML or script
 * ever comes from a request.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.join(here, '..');
export const TEMPLATES_DIR = path.join(ROOT, 'templates');
export const SHARED_DIR = path.join(TEMPLATES_DIR, '_shared');

export const TEMPLATE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const FAMILIES = [
  'typography',
  'titlecards',
  'lower-thirds',
  'data-charts',
  'maps',
  'steps-timeline',
  'handdrawn',
  'backgrounds',
  'transitions',
  'motion-atoms',
  'captions-text',
  'examples',
];
export const FOOTAGE = ['none', 'optional', 'required'];
/** Longest string any prop may hold, whatever a template declares */
export const MAX_STRING = 2000;
/** Variables the worker sets itself; a request may never send them */
export const RESERVED = /^hf[A-Z]/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const TYPES = new Set(['string', 'number', 'color']);
/** Anything that could become markup or a URL is refused in text props (defence in depth: templates use textContent). */
const MARKUP = /[<>]|javascript:|https?:\/\//i;

export class PropsError extends Error {
  constructor(problems) {
    super(`invalid props: ${problems.join('; ')}`);
    this.code = 'invalid_props';
    this.status = 422;
    this.problems = problems;
  }
}

/** Variables a template declares: [{ id, type, default, maxLength?, maxItems?, min?, max?, options? }] */
export function declaredVariables(html) {
  const m = html.match(/data-composition-variables='([^']*)'/);
  if (!m) return [];
  return JSON.parse(m[1]);
}

function checkDeclaration(id, vars) {
  const problems = [];
  const seen = new Set();
  for (const v of vars) {
    if (!v || typeof v.id !== 'string' || !/^[a-z][A-Za-z0-9]{0,30}$/.test(v.id) || RESERVED.test(v.id)) {
      problems.push(`${id}: bad variable id ${v?.id}`);
      continue;
    }
    if (seen.has(v.id)) problems.push(`${id}: duplicate variable ${v.id}`);
    seen.add(v.id);
    if (!TYPES.has(v.type)) problems.push(`${id}.${v.id}: type ${v.type}`);
    if (v.default === undefined) problems.push(`${id}.${v.id}: no default`);
  }
  return problems;
}

/** Loads one template folder; throws when its files or declaration are not well formed. */
export function loadTemplate(id, dir = TEMPLATES_DIR) {
  const folder = path.join(dir, id);
  const html = readFileSync(path.join(folder, 'index.html'), 'utf8');
  const meta = JSON.parse(readFileSync(path.join(folder, 'meta.json'), 'utf8'));
  const variables = declaredVariables(html);
  const problems = checkDeclaration(id, variables);
  if (!FAMILIES.includes(meta.family)) problems.push(`${id}: family ${meta.family}`);
  if (!FOOTAGE.includes(meta.needsFootage)) problems.push(`${id}: needsFootage ${meta.needsFootage}`);
  if (typeof meta.label !== 'string' || !meta.label) problems.push(`${id}: label`);
  if (typeof meta.description !== 'string' || !meta.description) problems.push(`${id}: description`);
  if (typeof meta.use !== 'string' || !meta.use) problems.push(`${id}: use`);
  if (problems.length) throw new Error(problems.join('; '));
  return { id, html, variables, ...meta };
}

/** Every vetted template, by id. */
export function loadCatalog(dir = TEMPLATES_DIR) {
  const catalog = new Map();
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('_') || !statSync(path.join(dir, name)).isDirectory()) continue;
    if (!TEMPLATE_ID.test(name) || !existsSync(path.join(dir, name, 'index.html'))) continue;
    catalog.set(name, loadTemplate(name, dir));
  }
  return catalog;
}

/**
 * Checks props against a template's declaration. Unknown keys, reserved keys, wrong types, text
 * with markup or URLs, over-long strings and lists, out-of-range numbers and colours that are not
 * `#rrggbb` are refused. Returns the props with every declared default filled in.
 */
export function validateProps(template, props) {
  if (props === null || typeof props !== 'object' || Array.isArray(props)) {
    throw new PropsError(['props must be a JSON object']);
  }
  const problems = [];
  const byId = new Map(template.variables.map((v) => [v.id, v]));
  const out = {};
  for (const [key, value] of Object.entries(props)) {
    const v = byId.get(key);
    if (!v) {
      problems.push(`unknown prop: ${key}`);
      continue;
    }
    if (v.type === 'string') {
      if (typeof value !== 'string') {
        problems.push(`${key}: string expected`);
        continue;
      }
      const max = Math.min(MAX_STRING, v.maxLength ?? MAX_STRING);
      if (value.length > max) problems.push(`${key}: longer than ${max} characters`);
      if (MARKUP.test(value)) problems.push(`${key}: markup and links are not allowed`);
      if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(value)) problems.push(`${key}: control characters`);
      if (v.maxItems && value.split('|').length > v.maxItems) problems.push(`${key}: more than ${v.maxItems} items`);
      if (Array.isArray(v.options) && !v.options.includes(value)) problems.push(`${key}: one of ${v.options.join(', ')}`);
    } else if (v.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) problems.push(`${key}: finite number expected`);
      else if ((v.min != null && value < v.min) || (v.max != null && value > v.max)) {
        problems.push(`${key}: between ${v.min ?? '-inf'} and ${v.max ?? 'inf'}`);
      }
    } else if (v.type === 'color') {
      if (typeof value !== 'string' || !COLOR.test(value)) problems.push(`${key}: #rrggbb expected`);
    }
    out[key] = value;
  }
  if (problems.length) throw new PropsError(problems.slice(0, 10));
  for (const v of template.variables) {
    if (!(v.id in out)) out[v.id] = v.default;
  }
  return out;
}

/** What the api and the planner see of a template: no HTML. */
export function publicTemplate(t) {
  return {
    id: t.id,
    family: t.family,
    needsFootage: t.needsFootage,
    label: t.label,
    description: t.description,
    use: t.use,
    minSec: t.minSec ?? 3,
    maxSec: t.maxSec ?? 20,
    props: t.variables.map(({ label, default: _default, ...rest }) => ({ ...rest, hint: label })),
  };
}
