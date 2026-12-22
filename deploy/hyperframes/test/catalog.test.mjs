import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { classifyFootage } from '../../../scripts/hyperframes-audit.mjs';
import { FAMILIES, PropsError, ROOT, SHARED_DIR, TEMPLATES_DIR, loadCatalog, publicTemplate, validateProps } from '../src/catalog.mjs';
import { RESERVED_VARIABLES, fillTemplate } from '../src/render.mjs';

const catalog = loadCatalog();
const audit = JSON.parse(readFileSync(path.join(ROOT, 'upstream-audit.json'), 'utf8'));
const shared = readFileSync(path.join(SHARED_DIR, 'hf.js'), 'utf8');
/** Third-party brands the map keeps out of the user catalogue */
const BRANDS = /chatgpt|openai|claude|slack|instagram|tiktok|spotify|youtube|reddit|twitter|apple|heygen|google/i;

test('every Phase 4 family has at least one vetted template', () => {
  const families = new Set([...catalog.values()].map((t) => t.family));
  for (const family of FAMILIES) assert.ok(families.has(family), family);
  for (const kind of ['bar-chart', 'line-chart', 'donut-chart', 'counter', 'bar-race']) assert.ok(catalog.has(kind), kind);
});

test('templates load only local files, set text as text and never split words into letters', () => {
  const sources = [...catalog.values()].map((t) => [t.id, t.html]);
  sources.push(['_shared/hf.js', shared]);
  for (const [id, html] of sources) {
    assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org\/2000\/svg)/, `${id}: external URL`);
    assert.doesNotMatch(html, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/, `${id}: HTML sink`);
    assert.doesNotMatch(html, /split\((''|"")\)|Array\.from\(\s*\w*\.?(text|textContent|word)\w*\s*\)|\[\.\.\.\s*\w*([tT]ext|[wW]ord)\w*\]/, `${id}: letter split`);
    assert.doesNotMatch(html, /fetch\(|XMLHttpRequest|WebSocket|import\(/, `${id}: network`);
  }
  for (const t of catalog.values()) {
    assert.match(t.html, /vendor\/gsap\.min\.js/, t.id);
    assert.match(t.html, /shared\/hf\.css/, t.id);
    assert.match(t.html, /dir="rtl"/, t.id);
    assert.match(t.html, /data-width="\{\{W\}\}" data-height="\{\{H\}\}"/, t.id);
    assert.match(t.html, /HF\.done\(/, t.id);
  }
});

test('needsFootage of every template matches the audit rule on its own HTML and on what it adapts', () => {
  for (const t of catalog.values()) {
    assert.equal(classifyFootage(t.html, ['index.html', ...(t.files ?? [])], t.variables).needsFootage, t.needsFootage, t.id);
    assert.ok(Array.isArray(t.upstream) && t.upstream.length > 0, `${t.id}: upstream attribution`);
    for (const id of t.upstream) {
      const row = audit.rows[id];
      assert.ok(row, `${t.id}: ${id} is a registry id`);
      if (t.needsFootage === 'none') assert.equal(row.needsFootage, 'none', `${t.id} adapts ${id}`);
    }
  }
});

test('every audited registry block is adapted by at least one template (none is left unattributed)', () => {
  const adapted = new Set([...catalog.values()].flatMap((t) => t.upstream));
  const missing = Object.keys(audit.rows).filter((id) => !adapted.has(id));
  assert.deepEqual(missing, []);
});

test('no template carries a third-party brand or a hard-coded Latin label', () => {
  for (const t of catalog.values()) {
    assert.doesNotMatch(`${t.id} ${t.label} ${t.description} ${t.upstream.join(' ')}`, BRANDS, t.id);
    const body = t.html.split('<body>')[1];
    const literals = body.replace(/<script[\s\S]*?<\/script>/g, '').match(/>([^<]+)</g) ?? [];
    for (const text of literals) assert.doesNotMatch(text.slice(1, -1).trim(), /[A-Za-z]{2,}/, `${t.id}: ${text}`);
  }
});

test('every template has a Persian label and description, and its defaults validate', () => {
  for (const t of catalog.values()) {
    assert.match(t.label, /[\u0600-\u06ff]/, t.id);
    assert.match(t.description, /[\u0600-\u06ff]/, t.id);
    assert.doesNotMatch(t.label + t.description, /[\u064b-\u0652]/, `${t.id}: vowel marks`);
    const props = validateProps(t, {});
    for (const v of t.variables) assert.notEqual(props[v.id], undefined, `${t.id}.${v.id}`);
    assert.ok(t.minSec <= t.maxSec, t.id);
  }
});

test('Persian defaults keep their half-spaces and use Persian digits', () => {
  const text = [...catalog.values()].flatMap((t) => t.variables.map((v) => String(v.default))).join(' ');
  assert.match(text, /\u200c/);
  assert.match(text, /[\u06f0-\u06f9]/);
});

test('props that do not fit a declaration are refused', () => {
  const t = catalog.get('bar-chart');
  const bad = [
    [{ nope: 'x' }, /unknown prop/],
    [{ title: 5 }, /string expected/],
    [{ title: 'x'.repeat(101) }, /longer than 100/],
    [{ title: '<img src=x onerror=alert(1)>' }, /markup/],
    [{ title: 'see https://evil.example' }, /markup and links/],
    [{ title: 'javascript:alert(1)' }, /markup/],
    [{ accent: 'red' }, /#rrggbb/],
    [{ labels: 'a|b|c|d|e|f|g|h|i' }, /more than 8 items/],
    [{ hfDur: 99 }, /unknown prop/],
    [['a'], /JSON object/],
    [null, /JSON object/],
  ];
  for (const [value, re] of bad) assert.throws(() => validateProps(t, value), (e) => e instanceof PropsError && e.status === 422 && re.test(e.message), JSON.stringify(value));
  assert.throws(() => validateProps(catalog.get('counter'), { decimals: 5 }), /between 0 and 2/);
  assert.throws(() => validateProps(catalog.get('line-chart'), { direction: 'up' }), /one of rtl, ltr/);
});

test('filling a template writes only numbers and declares the reserved variables', () => {
  const t = catalog.get('kinetic-title');
  const html = fillTemplate(t.html, { width: 720, height: 1280, durationSec: 7.5 });
  assert.doesNotMatch(html, /\{\{/);
  assert.match(html, /data-duration="7\.5"/);
  const declared = JSON.parse(html.match(/data-composition-variables='([^']*)'/)[1]);
  for (const r of RESERVED_VARIABLES) assert.ok(declared.some((v) => v.id === r.id), r.id);
  const forged = fillTemplate(t.html, { width: '720"><b>', height: 1, durationSec: 1 });
  assert.doesNotMatch(forged, /<b>/);
  assert.match(forged, /data-width="NaN"/);
});

test('the public view of a template carries no HTML', () => {
  for (const t of catalog.values()) {
    const view = JSON.stringify(publicTemplate(t));
    assert.doesNotMatch(view, /<|html/i, t.id);
  }
});

test('templates live in their own folder and nothing else is a template', () => {
  assert.ok(TEMPLATES_DIR.endsWith('templates'));
  assert.ok(!catalog.has('_shared'));
});
