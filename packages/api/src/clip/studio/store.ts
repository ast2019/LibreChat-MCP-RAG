import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';

/** The slice of `fs` the store needs; tests pass an in-memory one. */
export interface StudioFs {
  mkdir: (dir: string, options: { recursive: true; mode: number }) => Promise<unknown>;
  writeFile: (file: string, data: Buffer, options: { mode: number; flag: 'wx' }) => Promise<void>;
  readFile: (file: string) => Promise<Buffer>;
  unlink: (file: string) => Promise<void>;
  createReadStream: (file: string) => Readable;
}

export const DEFAULT_VOICES_DIR = '/data/clip-voices';
/** A recording is never kept under a folder a web server or the client bundle could serve. */
const PUBLIC_SEGMENTS = new Set(['public', 'static', 'dist', 'client', 'www', 'html']);
const STORED_NAME = /^[a-f0-9]{32}\.(wav|mp3|m4a|ogg|webm)$/;

/** The private folder: `CLIP_VOICES_DIR`, else the default. Throws when it would be a public path. */
export function studioVoicesDir(env: Record<string, string | undefined>): string {
  const dir = path.resolve(env.CLIP_VOICES_DIR?.trim() || DEFAULT_VOICES_DIR);
  if (dir.split(path.sep).some((segment) => PUBLIC_SEGMENTS.has(segment.toLowerCase()))) {
    throw new Error('CLIP_VOICES_DIR must not be a public path');
  }
  return dir;
}

export interface StudioStore {
  /** Writes the bytes under a random name (mode 0600) and returns the name. */
  save: (data: Buffer, ext: string) => Promise<string>;
  read: (name: string) => Promise<Buffer>;
  stream: (name: string) => Readable;
  /** Removes the file; a file that is already gone is fine. */
  remove: (name: string) => Promise<void>;
}

export function createStudioStore(deps: { dir: string; fs: StudioFs }): StudioStore {
  const root = path.resolve(deps.dir);
  /** Only names this store made resolve, so no input can leave the folder. */
  const resolve = (name: string): string => {
    if (!STORED_NAME.test(name)) {
      throw new Error('invalid stored name');
    }
    const full = path.join(root, name);
    if (path.dirname(full) !== root) {
      throw new Error('invalid stored name');
    }
    return full;
  };
  return {
    async save(data, ext) {
      const name = `${randomBytes(16).toString('hex')}.${ext}`;
      const full = resolve(name);
      await deps.fs.mkdir(root, { recursive: true, mode: 0o700 });
      await deps.fs.writeFile(full, data, { mode: 0o600, flag: 'wx' });
      return name;
    },
    read: async (name) => deps.fs.readFile(resolve(name)),
    stream: (name) => deps.fs.createReadStream(resolve(name)),
    async remove(name) {
      try {
        await deps.fs.unlink(resolve(name));
      } catch (error) {
        if ((error as { code?: string }).code !== 'ENOENT') {
          throw error;
        }
      }
    },
  };
}
