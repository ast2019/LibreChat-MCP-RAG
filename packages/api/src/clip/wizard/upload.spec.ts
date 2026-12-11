import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Readable } from 'node:stream';
import { createRequire } from 'node:module';
import { logger } from '@librechat/data-schemas';
import { clipToolsSchema } from 'librechat-data-provider';
import type { TClipToolsConfig } from 'librechat-data-provider';
import type { AddressInfo } from 'node:net';
import type { UploadRunners, UploadSettings, VideoProbe } from './upload';
import type { ServerRequest } from '~/types';
import { createFfmpegRunners, parseProbe, probeArgs, proxyArgs } from './uploadRunners';
import { sendWizardReply, uploadWizardVideo } from './uploadVideo';
import { createUploadService, sniffVideo } from './upload';
import { createClipWizard } from './index';

const MB = 1024 * 1024;
const MP4_HEAD = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from('ftypisom'),
  Buffer.alloc(16),
]);
const USER = '64b7f0c2a1b2c3d4e5f60718';

const settings = (over: Partial<UploadSettings> = {}): UploadSettings => ({
  ...clipToolsSchema.parse({}).uploads,
  enabled: true,
  ...over,
});

const probeOf = (over: Partial<VideoProbe> = {}): VideoProbe => ({
  durationSec: 60,
  codec: 'h264',
  width: 1920,
  height: 1080,
  ...over,
});

/** Runners that report `probe` and write a small proxy of `proxyBytes` for the conversion. */
const fakeRunners = (
  probe: VideoProbe | null = probeOf(),
  proxyBytes = 1000,
): UploadRunners & { converted: string[]; peak: () => number } => {
  let running = 0;
  let peak = 0;
  const converted: string[] = [];
  return {
    converted,
    peak: () => peak,
    probe: async () => probe,
    convert: async (_input, output) => {
      running += 1;
      peak = Math.max(peak, running);
      converted.push(output);
      await new Promise((resolve) => setTimeout(resolve, 15));
      await fs.promises.writeFile(output, Buffer.alloc(proxyBytes, 1));
      running -= 1;
    },
  };
};

const streamOf = (bytes: number, chunk = 64 * 1024): Readable & { pulled: () => number } => {
  let sent = 0;
  const source = Readable.from(
    (async function* () {
      while (sent < bytes) {
        const size = Math.min(chunk, bytes - sent);
        const data = Buffer.alloc(size, 7);
        if (sent === 0) {
          MP4_HEAD.copy(data);
        }
        sent += size;
        yield data;
      }
    })(),
    { objectMode: false, highWaterMark: chunk },
  );
  return Object.assign(source, { pulled: () => sent });
};

const small = (): Readable => Readable.from([Buffer.concat([MP4_HEAD, Buffer.alloc(100)])]);

const walk = (dir: string): string[] =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir, { withFileTypes: true })
        .flatMap((entry) =>
          entry.isDirectory()
            ? [entry.name, ...walk(path.join(dir, entry.name)).map((n) => `${entry.name}/${n}`)]
            : [entry.name],
        )
    : [];

describe('video upload service', () => {
  let dir: string;
  let clock: number;
  let counter: number;
  const make = (runners: UploadRunners, extra: Record<string, unknown> = {}) =>
    createUploadService({
      runners,
      now: () => clock,
      randomId: () => `${(counter += 1).toString(16).padStart(32, '0')}`,
      ...extra,
    });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-upload-'));
    clock = 1_700_000_000_000;
    counter = 0;
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('stores a converted proxy at <dir>/<userId>/<assetId>.mp4 and removes the original', async () => {
    const runners = fakeRunners();
    const result = await make(runners).ingest(settings({ dir }), USER, small());
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(fs.existsSync(path.join(dir, USER, `${result.assetId}.mp4`))).toBe(true);
    expect(result.bytes).toBe(1000);
    expect(result.expiresAt).toBe(clock + 72 * 3_600_000);
    /** Only the proxy and its sidecar remain: no original, no temp file */
    expect(fs.readdirSync(path.join(dir, '.tmp'))).toEqual([]);
    expect(walk(dir).filter((name) => name.endsWith('.upload'))).toEqual([]);
  });

  it('rejects a 201 MB upload at the limit with a clear message, without reading it all', async () => {
    const source = streamOf(201 * MB);
    const result = await make(fakeRunners()).ingest(settings({ dir }), USER, source);
    expect(result).toMatchObject({ ok: false, code: 'upload_too_large' });
    expect(result.ok === false && result.message).toContain('200 MB');
    /** The stream was cut right after the limit, not drained */
    expect(source.pulled()).toBeLessThan(200 * MB + 1024 * 1024);
    expect(walk(dir).filter((name) => /\.(upload|mp4|json)$/.test(name))).toEqual([]);
  });

  it('accepts a 200 MB upload and does not hold it in memory', async () => {
    const source = streamOf(200 * MB);
    const before = process.memoryUsage();
    let peak = 0;
    const timer = setInterval(() => {
      const now = process.memoryUsage();
      peak = Math.max(peak, now.rss - before.rss, now.arrayBuffers - before.arrayBuffers);
    }, 10);
    const result = await make(fakeRunners()).ingest(settings({ dir }), USER, source);
    clearInterval(timer);
    expect(result.ok).toBe(true);
    expect(source.pulled()).toBe(200 * MB);
    expect(peak).toBeLessThan(100 * MB);
  }, 60_000);

  it('rejects 181 seconds, accepts 180 and 180.4 (container rounding)', async () => {
    const run = (durationSec: number) =>
      make(fakeRunners(probeOf({ durationSec }))).ingest(settings({ dir }), USER, small());
    const long = await run(181);
    expect(long).toMatchObject({ ok: false, code: 'upload_too_long' });
    expect(long.ok === false && long.message).toContain('181 seconds');
    expect(long.ok === false && long.message).toContain('180 seconds');
    expect((await run(180)).ok).toBe(true);
    expect((await run(180.4)).ok).toBe(true);
  });

  it('refuses files that are not video by their bytes, whatever they are called', async () => {
    const text = Readable.from([Buffer.from('<html>not a video at all, just text</html>')]);
    const early = await make(fakeRunners()).ingest(settings({ dir }), USER, text);
    expect(early).toMatchObject({ ok: false, code: 'invalid_video' });
    const png = Readable.from([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0]),
    ]);
    expect(await make(fakeRunners()).ingest(settings({ dir }), USER, png)).toMatchObject({
      ok: false,
      code: 'invalid_video',
    });
    /** A video container ffprobe cannot read */
    expect(await make(fakeRunners(null)).ingest(settings({ dir }), USER, small())).toMatchObject({
      ok: false,
      code: 'invalid_video',
    });
    expect(walk(dir).filter((name) => /\.(upload|mp4|json)$/.test(name))).toEqual([]);
  });

  it('sniffs containers from bytes and refuses image brands', () => {
    expect(sniffVideo(MP4_HEAD)).toBe('mp4');
    expect(
      sniffVideo(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(12)])),
    ).toBe('webm');
    expect(
      sniffVideo(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('AVI LIST')])),
    ).toBe('avi');
    expect(
      sniffVideo(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypheic'), Buffer.alloc(8)])),
    ).toBeNull();
    expect(sniffVideo(Buffer.from('GIF89a......'))).toBeNull();
  });

  it('never puts the uploader file name on disk (the service is never given one)', async () => {
    const service = make(fakeRunners());
    const result = await service.ingest(settings({ dir }), USER, small(), { projectId: 'proj1' });
    expect(result.ok).toBe(true);
    const names = walk(dir);
    const assetId = result.ok ? result.assetId : '';
    expect(names.sort()).toEqual(
      ['.tmp', USER, `${USER}/${assetId}.json`, `${USER}/${assetId}.mp4`].sort(),
    );
    expect(fs.readFileSync(path.join(dir, USER, `${assetId}.json`), 'utf8')).not.toMatch(
      /\.mov|name/i,
    );
  });

  it('refuses user ids that could leave the directory', async () => {
    for (const bad of ['..', '../x', 'a/b', '', 'a'.repeat(65)]) {
      const result = await make(fakeRunners()).ingest(settings({ dir }), bad, small());
      expect(result.ok).toBe(false);
    }
    expect(await make(fakeRunners()).resolve(settings({ dir }), '..', 'x')).toBeNull();
    expect(walk(dir)).toEqual([]);
  });

  it('enforces the per-user count and size quota', async () => {
    const service = make(fakeRunners(probeOf(), 600 * 1024));
    const limits = settings({ dir, maxUploadsPerUser: 2, userQuotaMb: 1 });
    expect((await service.ingest(limits, USER, small())).ok).toBe(true);
    /** 600 KB used of 1 MB; the second proxy (600 KB) would pass it */
    expect(await service.ingest(limits, USER, small())).toMatchObject({
      ok: false,
      code: 'upload_quota',
    });
    const count = settings({ dir, maxUploadsPerUser: 1, userQuotaMb: 100 });
    expect(await service.ingest(count, USER, small())).toMatchObject({
      ok: false,
      code: 'upload_quota',
    });
    /** Another user is not affected */
    expect((await service.ingest(count, 'other_user', small())).ok).toBe(true);
    expect(walk(path.join(dir, '.tmp'))).toEqual([]);
  });

  it('counts uploads in progress against the per-user limit', async () => {
    const service = make(fakeRunners());
    const limits = settings({ dir, maxUploadsPerUser: 1 });
    const [first, second] = await Promise.all([
      service.ingest(limits, USER, small()),
      service.ingest(limits, USER, small()),
    ]);
    expect([first.ok, second.ok].sort()).toEqual([false, true]);
  });

  it('runs at most maxConversions conversions at once', async () => {
    const runners = fakeRunners();
    const service = make(runners);
    const limits = settings({ dir, maxConversions: 2, maxUploadsPerUser: 10 });
    const results = await Promise.all(
      ['u1', 'u2', 'u3', 'u4', 'u5'].map((user) => service.ingest(limits, user, small())),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(runners.peak()).toBe(2);
  });

  it('keeps probes inside the conversion slots, so at most maxConversions child processes run', async () => {
    let active = 0;
    let peak = 0;
    const tracked = async <T>(work: () => Promise<T>): Promise<T> => {
      active += 1;
      peak = Math.max(peak, active);
      try {
        await new Promise((resolve) => setTimeout(resolve, 15));
        return await work();
      } finally {
        active -= 1;
      }
    };
    const base = fakeRunners();
    const runners: UploadRunners = {
      probe: (file, timeout) => tracked(() => base.probe(file, timeout)),
      convert: (...args) => tracked(() => base.convert(...args)),
    };
    const service = make(runners);
    const limits = settings({ dir, maxConversions: 2 });
    const results = await Promise.all(
      ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'].map((user) => service.ingest(limits, user, small())),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(peak).toBe(2);
  });

  it('keeps an expired file that a queued job still uses, and removes it when the job is done', async () => {
    const busy = new Set<string>();
    const service = make(fakeRunners(), {
      assetInUse: async (_user: string, assetId: string) => busy.has(assetId),
    });
    const limits = settings({ dir, ttlHours: 1 });
    const made = await service.ingest(limits, USER, small());
    const assetId = made.ok ? made.assetId : '';
    busy.add(assetId);
    clock += 5 * 3_600_000;
    expect(await service.cleanup(limits)).toEqual({ removed: 0 });
    expect(await service.resolve(limits, USER, assetId)).not.toBeNull();
    busy.clear();
    expect(await service.cleanup(limits)).toEqual({ removed: 1 });
    expect(await service.resolve(limits, USER, assetId)).toBeNull();
  });

  it('keeps the file when the job lookup fails', async () => {
    const service = make(fakeRunners(), {
      assetInUse: async () => {
        throw new Error('db down');
      },
    });
    const limits = settings({ dir, ttlHours: 1 });
    await service.ingest(limits, USER, small());
    clock += 5 * 3_600_000;
    expect(await service.cleanup(limits)).toEqual({ removed: 0 });
  });

  it('removes files after ttlHours on a fake clock, and resolve stops answering', async () => {
    const service = make(fakeRunners());
    const limits = settings({ dir, ttlHours: 24 });
    const result = await service.ingest(limits, USER, small());
    const assetId = result.ok ? result.assetId : '';
    expect(await service.resolve(limits, USER, assetId)).not.toBeNull();
    clock += 23 * 3_600_000;
    expect(await service.cleanup(limits)).toEqual({ removed: 0 });
    expect(await service.resolve(limits, USER, assetId)).not.toBeNull();
    clock += 2 * 3_600_000;
    expect(await service.resolve(limits, USER, assetId)).toBeNull();
    expect(await service.cleanup(limits)).toEqual({ removed: 1 });
    expect(walk(path.join(dir, USER))).toEqual([]);
    expect(fs.existsSync(path.join(dir, USER))).toBe(false);
  });

  it('keeps an expired file while its project exists and drops it once the project is gone', async () => {
    const alive = new Set(['proj1']);
    const service = make(fakeRunners(), {
      projectExists: async (_user: string, project: string) => alive.has(project),
    });
    const limits = settings({ dir, ttlHours: 1, maxUploadsPerUser: 5 });
    const held = await service.ingest(limits, USER, small(), { projectId: 'proj1' });
    const loose = await service.ingest(limits, USER, small());
    clock += 2 * 3_600_000;
    expect(await service.cleanup(limits)).toEqual({ removed: 1 });
    const left = fs.readdirSync(path.join(dir, USER));
    expect(left.some((name) => held.ok && name.startsWith(held.assetId))).toBe(true);
    expect(left.some((name) => loose.ok && name.startsWith(loose.assetId))).toBe(false);
    alive.clear();
    expect(await service.cleanup(limits)).toEqual({ removed: 1 });
  });

  it('removes a project’s files when the project is deleted', async () => {
    const service = make(fakeRunners(), { projectExists: async () => true });
    const limits = settings({ dir, maxUploadsPerUser: 5 });
    await service.ingest(limits, USER, small(), { projectId: 'proj1' });
    await service.ingest(limits, USER, small(), { projectId: 'proj1' });
    const other = await service.ingest(limits, USER, small(), { projectId: 'proj2' });
    expect(await service.removeProject(limits, USER, 'proj1')).toEqual({ removed: 2 });
    expect(await service.removeProject(limits, 'someone_else', 'proj2')).toEqual({ removed: 0 });
    expect(other.ok && (await service.resolve(limits, USER, other.assetId))).not.toBeNull();
  });

  it('lets resolve use an expired file while its project exists, and not after', async () => {
    const alive = new Set(['proj1']);
    const service = make(fakeRunners(), {
      projectExists: async (_user: string, project: string) => alive.has(project),
    });
    const limits = settings({ dir, ttlHours: 1 });
    const held = await service.ingest(limits, USER, small(), { projectId: 'proj1' });
    const assetId = held.ok ? held.assetId : '';
    clock += 5 * 3_600_000;
    expect(await service.resolve(limits, USER, assetId)).not.toBeNull();
    alive.clear();
    expect(await service.resolve(limits, USER, assetId)).toBeNull();
  });

  it('does not count expired unusable files against the per-user limit and removes them', async () => {
    const service = make(fakeRunners(), { projectExists: async () => false });
    const limits = settings({ dir, ttlHours: 1, maxUploadsPerUser: 1 });
    const first = await service.ingest(limits, USER, small());
    expect(first.ok).toBe(true);
    expect((await service.ingest(limits, USER, small())).ok).toBe(false);
    clock += 2 * 3_600_000;
    const next = await service.ingest(limits, USER, small());
    expect(next.ok).toBe(true);
    expect(fs.readdirSync(path.join(dir, USER)).filter((n) => n.endsWith('.mp4'))).toHaveLength(1);
  });

  it('attaches an upload only to a project of the user that exists', async () => {
    const service = make(fakeRunners(), {
      projectExists: async (_user: string, project: string) => project === 'mine',
    });
    const limits = settings({ dir, ttlHours: 1, maxUploadsPerUser: 5 });
    const theirs = await service.ingest(limits, USER, small(), { projectId: 'other' });
    const mine = await service.ingest(limits, USER, small(), { projectId: 'mine' });
    clock += 2 * 3_600_000;
    expect(theirs.ok && (await service.resolve(limits, USER, theirs.assetId))).toBeNull();
    expect(mine.ok && (await service.resolve(limits, USER, mine.assetId))).not.toBeNull();
  });

  it('cleanup removes temp files and sidecar-less leftovers an hour after they were written', async () => {
    const limits = settings({ dir });
    fs.mkdirSync(path.join(dir, '.tmp'), { recursive: true });
    fs.mkdirSync(path.join(dir, USER), { recursive: true });
    fs.writeFileSync(path.join(dir, '.tmp', 'x.upload'), 'x');
    fs.writeFileSync(path.join(dir, USER, `${'e'.repeat(32)}.mp4`), 'x');
    const service = make(fakeRunners());
    clock = Date.now();
    expect(await service.cleanup(limits)).toEqual({ removed: 0 });
    clock = Date.now() + 2 * 3_600_000;
    expect(await service.cleanup(limits)).toEqual({ removed: 1 });
    expect(fs.readdirSync(path.join(dir, '.tmp'))).toEqual([]);
  });
});

describe('busboy dependency', () => {
  it('resolves to a 1.x release from packages/api (it is only declared by multer)', () => {
    const file = createRequire(__filename).resolve('busboy/package.json');
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as { version: string };
    expect(manifest.version.split('.')[0]).toBe('1');
  });
});

describe('ffmpeg runners', () => {
  it('uses fixed arguments, no shell, and the configured binary paths', async () => {
    const calls: Array<{ bin: string; args: string[]; shell: unknown }> = [];
    const exec = ((
      bin: string,
      args: string[],
      options: { shell?: unknown },
      cb: (error: Error | null, stdout: string, stderr: string) => void,
    ) => {
      calls.push({ bin, args, shell: options.shell });
      cb(
        null,
        JSON.stringify({
          streams: [{ codec_type: 'video', codec_name: 'h264', width: 640, height: 360 }],
          format: { duration: '12.5' },
        }),
        '',
      );
    }) as never;
    const runners = createFfmpegRunners({
      ffmpegPath: '/opt/ff/ffmpeg',
      ffprobePath: '/opt/ff/ffprobe',
      exec,
    });
    const info = await runners.probe('/data/in.upload', 30);
    await runners.convert('/data/in.upload', '/data/out.mp4', 180, 30);
    expect(info).toMatchObject({ durationSec: 12.5, width: 640, height: 360 });
    expect(calls[0]).toMatchObject({ bin: '/opt/ff/ffprobe', shell: false });
    expect(calls[1]).toMatchObject({ bin: '/opt/ff/ffmpeg', shell: false });
    expect(calls[1].args).toEqual(proxyArgs('/data/in.upload', '/data/out.mp4', 180));
    expect(calls[0].args).toEqual(probeArgs('/data/in.upload'));
  });

  it('builds a 720p, 30 fps, audio-free H.264 proxy command', () => {
    const args = proxyArgs('in', 'out', 180);
    expect(args).toContain('-an');
    expect(args).toContain("scale=-2:'min(720,ih)',fps=30");
    expect(args[args.indexOf('-c:v') + 1]).toBe('libx264');
    expect(args[args.indexOf('-t') + 1]).toBe('181');
    expect(args[args.indexOf('-i') + 1]).toBe('in');
    expect(args[args.length - 1]).toBe('out');
  });

  it('reads ffprobe output and rejects files without a picture', () => {
    expect(parseProbe('not json')).toBeNull();
    expect(
      parseProbe(JSON.stringify({ streams: [{ codec_type: 'audio' }], format: { duration: '3' } })),
    ).toBeNull();
    expect(
      parseProbe(
        JSON.stringify({
          streams: [{ codec_type: 'video', width: 2, height: 2 }],
          format: { duration: 'N/A' },
        }),
      ),
    ).toBeNull();
  });
});

describe('POST upload (streamed multipart)', () => {
  let dir: string;
  let server: http.Server;
  let base: string;
  let uploads: ReturnType<typeof createUploadService>;
  let config: Partial<TClipToolsConfig['uploads']>;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-route-'));
    config = {};
    uploads = createUploadService({ runners: fakeRunners() });
    server = http.createServer((req, res) => {
      const request = Object.assign(req, {
        user: { id: USER },
        config: {
          clipTools: {
            wizard: { enabled: true, access: 'everyone' },
            uploads: { enabled: true, dir, ...config },
          },
        },
      }) as unknown as ServerRequest;
      void uploadWizardVideo(request, {
        uploads,
        findBalanceByUser: async () => null,
      } as never).then((reply) => sendWizardReply(req, res, reply));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const send = (bytes: Buffer, name = 'holiday-trip.mov', fields: Record<string, string> = {}) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      form.append(key, value);
    }
    form.append('file', new Blob([new Uint8Array(bytes)]), name);
    return fetch(`${base}/`, { method: 'POST', body: form });
  };

  it('answers with the asset id, and the file name never reaches the disk', async () => {
    const res = await send(Buffer.concat([MP4_HEAD, Buffer.alloc(4096)]), 'holiday-trip.mov', {
      projectId: 'proj1',
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { assetId: string; durationSec: number };
    expect(body.assetId).toMatch(/^[a-f0-9]{32}$/);
    expect(body.durationSec).toBe(60);
    expect(walk(dir).join('|')).not.toContain('holiday');
    expect(fs.existsSync(path.join(dir, USER, `${body.assetId}.mp4`))).toBe(true);
  });

  it('refuses when uploads are off (the default)', async () => {
    config = { enabled: false };
    const res = await send(Buffer.concat([MP4_HEAD, Buffer.alloc(64)]));
    expect(res.status).toBe(503);
    expect(walk(dir)).toEqual([]);
  });

  it('refuses a body over the limit from its declared size, with a clear message', async () => {
    config = { maxUploadMb: 1 };
    const res = await send(Buffer.concat([MP4_HEAD, Buffer.alloc(2 * MB)]));
    expect(res.status).toBe(413);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('upload_too_large');
    expect(body.error.message).toContain('1 MB');
  });

  const chunked = (bytesPastLimit: number, abortAfter?: number) => {
    const boundary = '----t';
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.mp4"\r\nContent-Type: video/mp4\r\n\r\n`;
    let yielded = 0;
    const body = Readable.from(
      (async function* () {
        yield Buffer.from(head);
        yield Buffer.concat([MP4_HEAD, Buffer.alloc(1000)]);
        for (let i = 0; i < bytesPastLimit; i += 1) {
          yielded += 1;
          yield Buffer.alloc(MB, 1);
          if (abortAfter != null && i + 1 >= abortAfter) {
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
        }
        yield Buffer.from(`\r\n--${boundary}--\r\n`);
      })(),
    );
    const outcome = new Promise<{ status: number; text: string }>((resolve) => {
      const req = http.request(
        base,
        {
          method: 'POST',
          headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
        },
        (response) => {
          let text = '';
          response.on('data', (d: Buffer) => (text += d));
          response.on('end', () => resolve({ status: response.statusCode ?? 0, text }));
        },
      );
      req.on('error', () => resolve({ status: 0, text: '' }));
      body.pipe(req);
      if (abortAfter != null) {
        setTimeout(() => req.destroy(), 100);
      }
    });
    return { outcome, yielded: () => yielded };
  };

  it('cuts a stream past the limit when the size is not declared, and stops reading the rest', async () => {
    config = { maxUploadMb: 1 };
    const sent = chunked(40);
    const res = await sent.outcome;
    /** The refusal reaches the client even though the body is larger than the drain cap */
    expect(res.status).toBe(413);
    expect(JSON.parse(res.text).error.code).toBe('upload_too_large');
    expect(sent.yielded()).toBeLessThan(40);
    expect(walk(dir).filter((name) => /\.(upload|mp4|json)$/.test(name))).toEqual([]);
  });

  it('does not log a server error when the client disconnects mid-upload', async () => {
    const errors = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    try {
      const sent = chunked(30, 1);
      await sent.outcome;
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(errors).not.toHaveBeenCalled();
      expect(walk(dir).filter((name) => /\.(upload|mp4|json)$/.test(name))).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  it('answers 400 for a request that is not multipart or has no file', async () => {
    const plain = await fetch(`${base}/`, { method: 'POST', body: '{}' });
    expect(plain.status).toBe(400);
    const empty = new FormData();
    empty.append('projectId', 'x');
    expect((await fetch(`${base}/`, { method: 'POST', body: empty })).status).toBe(400);
  });
});

describe('sweepUploads', () => {
  it('cleans only when uploads are on', async () => {
    const cleanup = jest.fn(async () => ({ removed: 3 }));
    const wizard = createClipWizard({
      findBalanceByUser: async () => null,
      uploads: { ingest: jest.fn(), resolve: jest.fn(), removeProject: jest.fn(), cleanup },
    } as never);
    expect(await wizard.sweepUploads({ clipTools: {} } as never)).toEqual({ removed: 0 });
    expect(cleanup).not.toHaveBeenCalled();
    const on = { clipTools: { uploads: { enabled: true, ttlHours: 5 } } } as never;
    expect(await wizard.sweepUploads(on)).toEqual({ removed: 3 });
    expect(cleanup).toHaveBeenCalledWith(expect.objectContaining({ ttlHours: 5 }));
  });
});
