// The effects worker stands alone: its image copies only its own folder and the shared
// deploy/clip-assets (Vazirmatn and the music), never the storyboard worker's deploy/remotion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fontDir, musicDir } from '../src/render.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWN = 'deploy/hyperframes/';
const SHARED = 'deploy/clip-assets/';

/** Sources of the COPY/ADD lines that read the build context (not `--from=` stages). */
export function copySources(dockerfile) {
  const joined = dockerfile.replace(/\\\r?\n/g, ' ');
  const sources = [];
  for (const line of joined.split(/\r?\n/)) {
    const match = line.trim().match(/^(COPY|ADD)\s+(.*)$/i);
    if (!match) continue;
    const parts = match[2].split(/\s+/).filter(Boolean);
    if (parts.some((p) => p.startsWith('--from='))) continue;
    const args = parts.filter((p) => !p.startsWith('--'));
    sources.push(...args.slice(0, -1));
  }
  return sources;
}

/** Sources outside the engine's own folder and the shared one. */
export const foreignSources = (dockerfile, own = OWN) =>
  copySources(dockerfile).filter((s) => !s.startsWith(own) && !s.startsWith(SHARED));

test('the Dockerfile copies nothing from the storyboard worker (or any other folder)', () => {
  const dockerfile = readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  assert.ok(copySources(dockerfile).length > 0);
  assert.deepEqual(foreignSources(dockerfile), []);
  assert.doesNotMatch(dockerfile, /deploy\/remotion\//);
});

test('the copy check catches a source from the other engine', () => {
  const bad =
    'FROM x\nCOPY deploy/clip-assets/fonts ./fonts\nCOPY deploy/remotion/public/music \\\n  ./music\n';
  assert.deepEqual(foreignSources(bad), ['deploy/remotion/public/music']);
  assert.deepEqual(foreignSources('COPY --from=build /app/x ./x\n'), []);
});

test('fonts and music resolve from the shared folder in a checkout', () => {
  const fonts = fontDir({});
  const music = musicDir({});
  assert.ok(fonts && music);
  assert.ok(existsSync(path.join(fonts, 'Vazirmatn-OFL.txt')));
  assert.ok(readdirSync(music).some((f) => f.endsWith('.mp3')));
  assert.ok(
    !fonts.includes(`${path.sep}remotion${path.sep}`) &&
      !music.includes(`${path.sep}remotion${path.sep}`),
  );
});

test('every shared file has a licence row', () => {
  const shared = path.join(root, '..', 'clip-assets');
  const licences = readFileSync(path.join(shared, 'LICENSES.md'), 'utf8');
  const musicLicence = readFileSync(path.join(shared, 'music', 'LICENSE.md'), 'utf8');
  for (const name of readdirSync(path.join(shared, 'fonts'))) {
    assert.ok(licences.includes(`fonts/${name.split('-')[0]}-`), name);
  }
  for (const name of readdirSync(path.join(shared, 'music')).filter((f) => f.endsWith('.mp3'))) {
    assert.ok(musicLicence.includes(`\`${name}\``), name);
  }
});
