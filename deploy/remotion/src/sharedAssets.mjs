// Where the files shared with the effects worker live: Vazirmatn and the background music.
// In the repository they are in deploy/clip-assets (one copy for both engines). The Docker image
// copies them into public/fonts and public/music at build time, so in the container public/ is
// complete and nothing here changes. In a checkout public/ holds only this worker's own files, so
// the bundler gets a merged copy of public/ and the shared folder instead.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const WORKER_ROOT = path.join(__dirname, '..');
export const PUBLIC_DIR = path.join(WORKER_ROOT, 'public');

/** The shared folder: CLIP_SHARED_ASSETS_DIR, else deploy/clip-assets next to this worker. */
export const sharedAssetsDir = (env = process.env) =>
  env.CLIP_SHARED_ASSETS_DIR || path.join(WORKER_ROOT, '..', 'clip-assets');

/** The shared kinds and the file that proves a folder has them. */
export const SHARED_KINDS = { fonts: 'Vazirmatn-Regular.ttf', music: 'LICENSE.md' };

/** The folder that holds `kind` (`fonts` or `music`): public/<kind> when the image filled it, else the shared one. */
export function assetDir(kind, env = process.env, publicDir = PUBLIC_DIR) {
  const marker = SHARED_KINDS[kind];
  const own = path.join(publicDir, kind);
  if (marker && existsSync(path.join(own, marker))) return own;
  const shared = path.join(sharedAssetsDir(env), kind);
  return existsSync(shared) ? shared : own;
}

/** The file `name` of `kind`: this worker's own copy first (Inter is only in public/fonts), then the shared one. */
export function assetFile(kind, name, env = process.env, publicDir = PUBLIC_DIR) {
  const own = path.join(publicDir, kind, name);
  return existsSync(own) ? own : path.join(sharedAssetsDir(env), kind, name);
}

/**
 * The public dir to bundle with. public/ itself when it already has the shared files (the image);
 * otherwise a temporary merge of public/ and the shared folder, made once per process.
 */
const staged = new Map();
export function bundlePublicDir(env = process.env, publicDir = PUBLIC_DIR, tmpRoot = os.tmpdir()) {
  const complete = Object.entries(SHARED_KINDS).every(([kind, marker]) =>
    existsSync(path.join(publicDir, kind, marker)),
  );
  if (complete) return publicDir;
  const cached = staged.get(publicDir);
  if (cached && existsSync(cached)) return cached;
  const dir = mkdtempSync(path.join(tmpRoot, 'hivegpt-remotion-public-'));
  if (existsSync(publicDir)) cpSync(publicDir, dir, { recursive: true });
  for (const kind of Object.keys(SHARED_KINDS)) {
    const from = path.join(sharedAssetsDir(env), kind);
    if (!existsSync(from)) continue;
    mkdirSync(path.join(dir, kind), { recursive: true });
    for (const name of readdirSync(from)) {
      cpSync(path.join(from, name), path.join(dir, kind, name), { recursive: true });
    }
  }
  staged.set(publicDir, dir);
  return dir;
}
