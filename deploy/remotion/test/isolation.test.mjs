// The storyboard worker stands alone: its image copies only its own folder and the shared
// deploy/clip-assets (Vazirmatn and the music), never the effects worker's deploy/hyperframes.
// In a checkout the shared files are found next to it, and the bundler gets one merged public dir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assetDir, assetFile, bundlePublicDir, sharedAssetsDir } from '../src/sharedAssets.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWN = 'deploy/remotion/';
const SHARED = 'deploy/clip-assets/';

/** Sources of the COPY/ADD lines that read the build context (not `--from=` stages). */
function copySources(dockerfile) {
  const joined = dockerfile.replace(/\\\r?\n/g, ' ');
  const sources = [];
  for (const line of joined.split(/\r?\n/)) {
    const match = line.trim().match(/^(COPY|ADD)\s+(.*)$/i);
    if (!match) continue;
    const parts = match[2].split(/\s+/).filter(Boolean);
    if (parts.some((p) => p.startsWith('--from='))) continue;
    sources.push(...parts.filter((p) => !p.startsWith('--')).slice(0, -1));
  }
  return sources;
}

const foreignSources = (dockerfile) =>
  copySources(dockerfile).filter((s) => !s.startsWith(OWN) && !s.startsWith(SHARED));

test('the Dockerfile copies nothing from the effects worker (or any other folder)', () => {
  const dockerfile = readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  assert.ok(copySources(dockerfile).length > 0);
  assert.deepEqual(foreignSources(dockerfile), []);
  assert.doesNotMatch(dockerfile, /deploy\/hyperframes\//);
});

test('the copy check catches a source from the other engine', () => {
  const bad =
    'FROM x\nCOPY deploy/remotion/src ./src\nCOPY deploy/hyperframes/templates \\\n  ./t\n';
  assert.deepEqual(foreignSources(bad), ['deploy/hyperframes/templates']);
});

test('the image puts the shared fonts and music where the worker reads them (public/)', () => {
  const dockerfile = readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /^COPY deploy\/clip-assets\/fonts \.\/public\/fonts$/m);
  assert.match(dockerfile, /^COPY deploy\/clip-assets\/music \.\/public\/music$/m);
  // the shared copies land after public/ itself, so they are not overwritten
  assert.ok(
    dockerfile.indexOf('COPY deploy/remotion/public ./public') <
      dockerfile.indexOf('COPY deploy/clip-assets/fonts'),
  );
});

test('every shared file has a licence row', () => {
  const shared = sharedAssetsDir({});
  const licences = readFileSync(path.join(shared, 'LICENSES.md'), 'utf8');
  const musicLicence = readFileSync(path.join(shared, 'music', 'LICENSE.md'), 'utf8');
  for (const name of readdirSync(path.join(shared, 'fonts'))) {
    const family = name.split('-')[0];
    assert.ok(licences.includes(`fonts/${family}-`), name);
  }
  for (const name of readdirSync(path.join(shared, 'music')).filter((f) => f.endsWith('.mp3'))) {
    assert.ok(musicLicence.includes(`\`${name}\``), name);
  }
});

test('in a checkout the shared files resolve from deploy/clip-assets; Inter stays in public/', () => {
  assert.equal(assetDir('music', {}), path.join(sharedAssetsDir({}), 'music'));
  assert.ok(existsSync(assetFile('fonts', 'Vazirmatn-Bold.ttf', {})));
  assert.equal(
    assetFile('fonts', 'Inter-Bold.ttf', {}),
    path.join(root, 'public', 'fonts', 'Inter-Bold.ttf'),
  );
});

test('the bundler gets public/ as is when it is complete, else one merged copy', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'shared-assets-'));
  const full = path.join(tmp, 'full');
  for (const [kind, marker] of [
    ['fonts', 'Vazirmatn-Regular.ttf'],
    ['music', 'LICENSE.md'],
  ]) {
    mkdirSync(path.join(full, kind), { recursive: true });
    writeFileSync(path.join(full, kind, marker), 'x');
  }
  assert.equal(bundlePublicDir({}, full, tmp), full);

  const merged = bundlePublicDir({}, path.join(root, 'public'), tmp);
  assert.notEqual(merged, path.join(root, 'public'));
  for (const file of [
    'fonts/Inter-Regular.ttf',
    'fonts/Vazirmatn-Regular.ttf',
    'fonts/Vazirmatn-OFL.txt',
    'music/ambient.mp3',
  ]) {
    assert.ok(existsSync(path.join(merged, file)), file);
  }
  assert.equal(
    bundlePublicDir({}, path.join(root, 'public'), tmp),
    merged,
    'made once per process',
  );
});
