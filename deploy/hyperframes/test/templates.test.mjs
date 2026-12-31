import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  DEFAULT_TEMPLATES,
  MAX_STRING,
  PropsError,
  ROOT,
  declaredVariables,
  fontDir,
  render,
  resolveTemplate,
  validateProps,
} from '../scripts/render.mjs';

const ids = readdirSync(DEFAULT_TEMPLATES).filter((d) => statSync(path.join(DEFAULT_TEMPLATES, d)).isDirectory());
const read = (id) => readFileSync(path.join(DEFAULT_TEMPLATES, id, 'index.html'), 'utf8');
const props = (id) => JSON.parse(readFileSync(path.join(ROOT, 'spike', 'props', `${id}.json`), 'utf8'));

test('the spike ships the three templates', () => {
  assert.deepEqual(ids.sort(), ['counter', 'title', 'words']);
});

test('every template loads only local files and never splits text into letters', () => {
  for (const id of ids) {
    const html = read(id);
    assert.doesNotMatch(html, /https?:\/\//, `${id}: external URL`);
    assert.doesNotMatch(html, /split\((''|"")\)|Array\.from\([^)]*\)\.map|\[\.\.\.\w*[tT]ext\]/, `${id}: letter split`);
    assert.match(html, /vendor\/gsap\.min\.js/);
    assert.match(html, /fonts\/Vazirmatn-Regular\.ttf/);
    assert.match(html, /dir="rtl"/);
    assert.match(html, /data-width="720" data-height="1280"/);
  }
});

test('the default props of every template validate against its declared variables', () => {
  for (const id of ids) {
    const declared = declaredVariables(read(id));
    assert.ok(declared.length > 0, id);
    assert.doesNotThrow(() => validateProps(props(id), declared), id);
    for (const v of declared) assert.ok(v.default !== undefined, `${id}.${v.id}`);
  }
});

test('Persian test text uses real half-spaces and Persian digits, with Latin words and Latin digits mixed in', () => {
  const raw = ids.map((id) => read(id) + readFileSync(path.join(ROOT, 'spike', 'props', `${id}.json`), 'utf8')).join('\n');
  const text = ids.map((id) => Object.values(props(id)).join(' ')).join(' ');
  assert.match(text, /\u200c/);
  assert.match(text, /[\u06f0-\u06f9]/);
  assert.match(text, /HiveGPT/);
  assert.match(text, /\b0\.40\.50\b/);
  assert.doesNotMatch(text, /[\u064b-\u0652]/, 'vowel marks');
  assert.doesNotMatch(raw, /\u200c/, 'sources write the half-space as the escape \\u200c');
});

test('props that do not fit the declared variables are rejected', () => {
  const declared = declaredVariables(read('title'));
  const bad = [
    [{ nope: 'x' }, /unknown prop/],
    [{ title: 5 }, /string expected/],
    [{ title: 'x'.repeat(MAX_STRING + 1) }, /longer than/],
    [{ accent: 'red' }, /#rrggbb/],
    [['a'], /JSON object/],
    [null, /JSON object/],
  ];
  for (const [value, re] of bad) assert.throws(() => validateProps(value, declared), (e) => e instanceof PropsError && re.test(e.message));
  assert.throws(() => validateProps({ wordSec: '1' }, declaredVariables(read('words'))), /finite number/);
});

test('template ids cannot leave the templates folder', () => {
  for (const id of ['../x', 'title/../../x', '/etc/passwd', '', 'Title', undefined]) {
    assert.throws(() => resolveTemplate(id), PropsError, String(id));
  }
  assert.throws(() => resolveTemplate('missing'), /unknown template/);
  assert.ok(existsSync(resolveTemplate('title')));
});

test('render refuses a bad quality before touching anything', async () => {
  await assert.rejects(render({ template: 'title', propsFile: 'x', out: 'y', quality: 'ultra' }), PropsError);
});

test('Vazirmatn fonts are found in the shared clip-assets folder', () => {
  assert.ok(fontDir());
});

// Real render: needs Chrome, FFmpeg and `npm ci` here. HYPERFRAMES_E2E=1 node --test test/templates.test.mjs
test('e2e: each template renders a 720x1280 MP4', { skip: process.env.HYPERFRAMES_E2E !== '1' }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hf-e2e-'));
  for (const id of ids) {
    const out = path.join(dir, `${id}.mp4`);
    await render({ template: id, propsFile: path.join(ROOT, 'spike', 'props', `${id}.json`), out, quality: 'draft' });
    assert.ok(statSync(out).size > 10_000, id);
  }
});
