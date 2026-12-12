import { Readable } from 'node:stream';
import type { StudioFs } from './store';
import { createStudioStore, studioVoicesDir } from './store';

function memoryFs() {
  const files = new Map<string, { data: Buffer; mode: number }>();
  const fs: StudioFs = {
    mkdir: jest.fn(async () => undefined),
    writeFile: jest.fn(async (file, data, options) => {
      if (files.has(file)) {
        throw Object.assign(new Error('exists'), { code: 'EEXIST' });
      }
      files.set(file, { data, mode: options.mode });
    }),
    readFile: jest.fn(async (file) => {
      const found = files.get(file);
      if (!found) {
        throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      }
      return found.data;
    }),
    unlink: jest.fn(async (file) => {
      if (!files.delete(file)) {
        throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      }
    }),
    createReadStream: jest.fn((file) => Readable.from([files.get(file)?.data ?? Buffer.alloc(0)])),
  };
  return { fs, files };
}

describe('studio store', () => {
  it('writes under a random name with mode 0600 inside its folder', async () => {
    const { fs, files } = memoryFs();
    const store = createStudioStore({ dir: '/data/clip-voices', fs });
    const name = await store.save(Buffer.from('audio'), 'wav');
    expect(name).toMatch(/^[a-f0-9]{32}\.wav$/);
    const [[file, entry]] = [...files.entries()];
    expect(file).toBe(`/data/clip-voices/${name}`);
    expect(entry.mode).toBe(0o600);
    expect(fs.mkdir).toHaveBeenCalledWith('/data/clip-voices', { recursive: true, mode: 0o700 });
    expect(await store.read(name)).toEqual(Buffer.from('audio'));
    expect(await store.save(Buffer.from('audio'), 'wav')).not.toBe(name);
  });

  it('refuses any name it did not make, including path traversal', async () => {
    const { fs } = memoryFs();
    const store = createStudioStore({ dir: '/data/clip-voices', fs });
    for (const name of [
      '../etc/passwd',
      '/etc/passwd',
      'a.wav',
      `${'a'.repeat(32)}.exe`,
      `../${'a'.repeat(32)}.wav`,
    ]) {
      await expect(store.read(name)).rejects.toThrow('invalid stored name');
      expect(() => store.stream(name)).toThrow('invalid stored name');
      await expect(store.remove(name)).rejects.toThrow('invalid stored name');
    }
    expect(fs.readFile).not.toHaveBeenCalled();
  });

  it('removes a file and tolerates one that is already gone', async () => {
    const { fs, files } = memoryFs();
    const store = createStudioStore({ dir: '/data/clip-voices', fs });
    const name = await store.save(Buffer.from('x'), 'mp3');
    await store.remove(name);
    expect(files.size).toBe(0);
    await expect(store.remove(name)).resolves.toBeUndefined();
  });

  it('takes its folder from CLIP_VOICES_DIR and refuses a public path', () => {
    expect(studioVoicesDir({})).toBe('/data/clip-voices');
    expect(studioVoicesDir({ CLIP_VOICES_DIR: '/srv/private/voices' })).toBe('/srv/private/voices');
    expect(() => studioVoicesDir({ CLIP_VOICES_DIR: '/app/client/public/voices' })).toThrow();
    expect(() => studioVoicesDir({ CLIP_VOICES_DIR: '/app/client/dist/v' })).toThrow();
  });
});
