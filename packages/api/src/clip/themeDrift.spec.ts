import fs from 'node:fs';
import path from 'node:path';
import {
  CLIP_HARD_MAX_DURATION_SEC,
  clipToolsSchema,
  clipWizardMusicTracks,
} from 'librechat-data-provider';
import {
  CLIP_CHARTS,
  CLIP_BACKDROPS,
  CLIP_SCENE_TYPES,
  CLIP_TRANSITIONS,
  CLIP_MUSIC_TRACKS,
  CLIP_MUSIC_CATEGORIES,
  CLIP_ASPECT_RATIOS,
  CLIP_IMAGE_MOTIONS,
} from './scene';
import { CLIP_THEMES, CLIP_THEME_ALIASES } from './themes';
import { ASSET_PATH_ID } from './wizard/upload';

const root = path.resolve(__dirname, '../../../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

/** The string list of `export const NAME = [...]` in the worker's storyboard module. */
function list(source: string, name: string): string[] {
  const match = new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\];`).exec(source);
  if (!match) {
    throw new Error(`${name} not found`);
  }
  return [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

describe('storyboard contract matches the Remotion worker (drift guard)', () => {
  const worker = read('deploy/remotion/src/storyboard.mjs');

  it.each([
    ['SCENE_TYPES', CLIP_SCENE_TYPES],
    ['THEMES', CLIP_THEMES],
    ['ASPECT_RATIOS', CLIP_ASPECT_RATIOS],
    ['TRANSITIONS', CLIP_TRANSITIONS],
    ['CHART_KINDS', CLIP_CHARTS],
    ['IMAGE_MOTIONS', CLIP_IMAGE_MOTIONS],
    ['MUSIC_TRACKS', CLIP_MUSIC_TRACKS],
    ['BACKDROPS', CLIP_BACKDROPS],
  ])('%s', (name, values) => {
    expect(list(worker, name)).toEqual([...values]);
  });

  it('legacy theme ids map the same way on both sides', () => {
    const body = /export const LEGACY_THEMES = \{([\s\S]*?)\};/.exec(worker)?.[1] ?? '';
    const pairs = Object.fromEntries(
      [...body.matchAll(/'?([a-z0-9-]+)'?: '([a-z]+)'/g)].map((m) => [m[1], m[2]]),
    );
    expect(pairs).toEqual(CLIP_THEME_ALIASES);
  });

  it('the hard length cap agrees', () => {
    expect(worker).toContain(`export const HARD_MAX_DURATION_SEC = ${CLIP_HARD_MAX_DURATION_SEC};`);
  });

  it('every theme has a design in the composition', () => {
    const themes = read('deploy/remotion/src/studio/themes.ts');
    for (const id of CLIP_THEMES) {
      expect(themes).toContain(`  ${id}: {`);
    }
  });

  it('the bundled music tracks exist', () => {
    for (const track of CLIP_MUSIC_TRACKS) {
      expect(fs.existsSync(path.join(root, `deploy/remotion/public/music/${track}.mp3`))).toBe(
        true,
      );
    }
  });

  it('every track has a wizard preview and a CC0 license row', () => {
    const licenses = read('deploy/remotion/public/music/LICENSE.md');
    for (const track of CLIP_MUSIC_TRACKS) {
      const preview = path.join(root, `client/public/assets/clip-music/${track}.mp3`);
      expect(fs.existsSync(preview)).toBe(true);
      expect(fs.statSync(preview).size).toBeLessThan(200 * 1024);
      expect(licenses).toContain(`\`${track}.mp3\``);
    }
  });

  it('the track categories match the music manifest', () => {
    const manifest = JSON.parse(read('deploy/remotion/music/manifest.json')) as {
      tracks: Array<{ id: string; category: string }>;
    };
    const fromManifest = Object.fromEntries(manifest.tracks.map((t) => [t.id, t.category]));
    expect(CLIP_MUSIC_CATEGORIES).toEqual(fromManifest);
  });

  it('the wizard and the api list the same music tracks', () => {
    expect([...clipWizardMusicTracks]).toEqual([...CLIP_MUSIC_TRACKS]);
  });

  describe('uploaded video references (assetRef)', () => {
    const ref = read('deploy/remotion/src/assetRef.mjs');
    const server = read('deploy/remotion/src/server.mjs');

    it('the api and the worker accept the same id characters', () => {
      const worker = /export const REF_ID = (\/.*\/);/.exec(ref)?.[1];
      expect(worker).toBe(String(ASSET_PATH_ID));
    });

    it('the worker reads the volume the api writes by default', () => {
      const uploads = clipToolsSchema.parse({}).uploads;
      expect(server).toContain(`process.env.CLIP_ASSETS_DIR || '${uploads.dir}'`);
    });

    it('uploads stay off by default, and the legacy base64 limits are unchanged', () => {
      const config = clipToolsSchema.parse({});
      expect(config.uploads.enabled).toBe(false);
      expect(config.maxAssetMb).toBe(55);
      expect(server).toContain("intEnv('REMOTION_BODY_LIMIT_MB', 80, 5, 200)");
    });

    it('compose mounts clip-assets read-write for the api and read-only for the worker', () => {
      const compose = read('docker-compose.yml');
      const uploads = clipToolsSchema.parse({}).uploads;
      expect(compose).toMatch(new RegExp(`- clip-assets:${uploads.dir}\\n`));
      expect(compose).toContain(`- clip-assets:${uploads.dir}:ro`);
      expect(compose).toMatch(/^ {2}clip-assets:$/m);
    });
  });
});
