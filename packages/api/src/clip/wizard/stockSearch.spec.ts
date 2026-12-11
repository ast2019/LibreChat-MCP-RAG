import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clipToolsSchema } from 'librechat-data-provider';
import type { SignableCredit } from '../footage/creditSig';
import type { MediaFetch } from '~/media/types';
import type { ClipWizardDeps } from './types';
import type { ServerRequest } from '~/types';
import { pickWizardStock, searchWizardStock } from './stockSearch';
import { creditFile, verifyCredit } from '../footage/creditSig';
import { createUploadService } from './upload';
import { wizardConfigBody } from './config';

const u16 = (n: number): Buffer => {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n);
  return b;
};
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]),
  Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08]),
  u16(48),
  u16(64),
  Buffer.alloc(16),
]);

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const commonsPage = (index: number, name: string, licence: string) => ({
  index,
  title: `File:${name}.jpg`,
  imageinfo: [
    {
      url: `https://upload.wikimedia.org/o/${name}.jpg`,
      thumburl: `https://thumb.wikimedia.org/t/1280px-${name}.jpg`,
      mime: 'image/jpeg',
      extmetadata: { LicenseShortName: { value: licence }, Artist: { value: 'Ann' } },
    },
  ],
});

/** Fake network: Pexels (3 photos), Commons (2 allowed + 1 NC), image bytes for every preview. */
function network(options: { pexelsDown?: boolean; bigThumbs?: boolean } = {}) {
  const calls: string[] = [];
  const doFetch = (async (url: string) => {
    calls.push(url);
    if (url.startsWith('https://api.pexels.com/v1/search')) {
      if (options.pexelsDown) {
        return new Response('x', { status: 500 });
      }
      return json({
        photos: [1, 2, 3].map((i) => ({
          photographer: `P${i}`,
          url: `https://www.pexels.com/photo/${i}`,
          src: {
            large2x: `https://images.pexels.com/p${i}.jpg`,
            medium: `https://images.pexels.com/p${i}m.jpg`,
          },
        })),
      });
    }
    if (url.startsWith('https://commons.wikimedia.org/w/api.php')) {
      return json({
        query: {
          pages: [
            commonsPage(1, 'A', 'CC BY-SA 4.0'),
            commonsPage(2, 'NC', 'CC BY-NC 4.0'),
            commonsPage(3, 'B', 'CC0'),
          ],
        },
      });
    }
    if (
      url.startsWith('https://images.pexels.com/') ||
      url.startsWith('https://upload.wikimedia.org/') ||
      url.startsWith('https://thumb.wikimedia.org/')
    ) {
      const bytes = options.bigThumbs ? Buffer.concat([JPEG, Buffer.alloc(3000)]) : JPEG;
      return new Response(bytes, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }
    return new Response('no', { status: 404 });
  }) as MediaFetch;
  return { doFetch, calls };
}

const req = (clipTools: Record<string, unknown>, body: unknown) =>
  ({
    user: { id: 'u1' },
    config: { clipTools: { wizard: { enabled: true, access: 'everyone' }, ...clipTools } },
    body,
  }) as unknown as ServerRequest;

const deps = (
  doFetch: MediaFetch,
  env: Record<string, string>,
  saved: Array<{ filename: string }> = [],
): ClipWizardDeps =>
  ({
    findBalanceByUser: async () => null,
    env,
    fetch: doFetch,
    saveUpload: async (_req: unknown, file: { filename: string }) => {
      saved.push(file);
      return { file_id: 'file_abcdef' };
    },
  }) as unknown as ClipWizardDeps;

const FOOTAGE = { footage: { minIntervalMs: 0, sources: { wikimedia: true } } };

describe('wizard stock search across sources', () => {
  it('returns up to 6 candidates from at least 2 sources and never a disallowed licence', async () => {
    const { doFetch } = network();
    const reply = await searchWizardStock(
      req(FOOTAGE, { query: 'sea' }),
      deps(doFetch, { PEXELS_API_KEY: 'k' }),
    );
    expect(reply.status).toBe(200);
    const body = reply.body as {
      results: Array<{ provider: string; creditText: string; licence?: string }>;
    };
    expect(body.results.length).toBeLessThanOrEqual(6);
    expect(body.results).toHaveLength(5);
    expect(new Set(body.results.map((r) => r.provider)).size).toBeGreaterThanOrEqual(2);
    expect(body.results.map((r) => r.licence)).not.toContain('CC BY-NC 4.0');
    expect(JSON.stringify(body)).not.toContain('NC');
    /** First two come from different sources */
    expect(body.results[0].provider).not.toBe(body.results[1].provider);
  });

  it('caps at footage.maxCandidates', async () => {
    const { doFetch } = network();
    const reply = await searchWizardStock(
      req({ footage: { ...FOOTAGE.footage, maxCandidates: 3 } }, { query: 'sea' }),
      deps(doFetch, { PEXELS_API_KEY: 'k' }),
    );
    expect((reply.body as { results: unknown[] }).results).toHaveLength(3);
  });

  it('still answers from the other sources when one fails, and fails only when all fail', async () => {
    const { doFetch } = network({ pexelsDown: true });
    const some = await searchWizardStock(
      req(FOOTAGE, { query: 'sea' }),
      deps(doFetch, { PEXELS_API_KEY: 'k' }),
    );
    expect(some.status).toBe(200);
    expect(
      (some.body as { results: Array<{ provider: string }> }).results.every(
        (r) => r.provider === 'wikimedia',
      ),
    ).toBe(true);
    const all = await searchWizardStock(
      req({ footage: { minIntervalMs: 0 } }, { query: 'sea' }),
      deps(doFetch, { PEXELS_API_KEY: 'k' }),
    );
    expect(all.status).toBe(502);
  });

  it('is unavailable with no key and no footage switch', async () => {
    const { doFetch } = network();
    const reply = await searchWizardStock(req({}, { query: 'sea' }), deps(doFetch, {}));
    expect(reply.status).toBe(503);
  });

  it('picks the exact hit by source and position, keeping licence and attribution', async () => {
    const { doFetch } = network();
    const saved: Array<{ filename: string }> = [];
    const reply = await pickWizardStock(
      req(FOOTAGE, { query: 'sea', id: 3, provider: 'wikimedia', sourceIndex: 1 }),
      deps(doFetch, { PEXELS_API_KEY: 'k' }, saved),
    );
    expect(reply.status).toBe(200);
    const body = reply.body as {
      fileId: string;
      credit: { licence: string; text: string; source: string };
    };
    /** Index 1 of Commons' own allowed list is `B` (the NC file is never in it) */
    expect(body.credit).toMatchObject({ licence: 'CC0 1.0', source: 'wikimedia' });
    expect(body.credit.text).toContain('B by Ann');
    expect(saved).toHaveLength(1);
  });

  it('signs the credit it picked so the job can trust the licence', async () => {
    const { doFetch } = network();
    const env = { PEXELS_API_KEY: 'k', JWT_SECRET: 'prod-secret' };
    const reply = await pickWizardStock(
      req(FOOTAGE, { query: 'sea', id: 3, provider: 'wikimedia', sourceIndex: 1 }),
      deps(doFetch, env),
    );
    const { credit } = reply.body as { credit: { sig?: string; licence: string } & SignableCredit };
    const { sig, ...plain } = credit;
    const file = creditFile.file((reply.body as { fileId: string }).fileId);
    expect(verifyCredit(env, plain, sig, file)).toBe(true);
    expect(verifyCredit(env, plain, sig, creditFile.file('another'))).toBe(false);
    expect(verifyCredit(env, { ...plain, licence: 'CC BY 4.0' }, sig, file)).toBe(false);
  });

  it('drops search thumbnails larger than footage.thumbMaxKb', async () => {
    const { doFetch } = network({ bigThumbs: true });
    const kept = await searchWizardStock(
      req(FOOTAGE, { query: 'sea' }),
      deps(doFetch, { PEXELS_API_KEY: 'k' }),
    );
    expect((kept.body as { results: unknown[] }).results.length).toBeGreaterThan(0);
    const cut = await searchWizardStock(
      req({ footage: { ...FOOTAGE.footage, thumbMaxKb: 1 } }, { query: 'sea' }),
      deps(doFetch, { PEXELS_API_KEY: 'k' }),
    );
    expect((cut.body as { results: unknown[] }).results).toEqual([]);
  });
});

describe('a picked stock video goes through the upload pipeline when uploads are on', () => {
  const MP4 = Buffer.concat([
    Buffer.from([0, 0, 0, 0x18]),
    Buffer.from('ftypisom'),
    Buffer.alloc(64),
  ]);
  const videoNet = (async (url: string) => {
    if (url.startsWith('https://api.pexels.com/videos/search')) {
      return json({
        videos: [
          {
            user: { name: 'Vee' },
            url: 'https://www.pexels.com/video/1',
            image: 'https://images.pexels.com/v1.jpg',
            video_files: [
              { link: 'https://videos.pexels.com/v1.mp4', file_type: 'video/mp4', quality: 'hd' },
            ],
          },
        ],
      });
    }
    if (url === 'https://videos.pexels.com/v1.mp4') {
      return new Response(MP4, { status: 200, headers: { 'content-type': 'video/mp4' } });
    }
    return new Response('no', { status: 404 });
  }) as MediaFetch;

  it('is probed and converted to a proxy; the original is never saved as a file', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-proxy-'));
    const probe = jest.fn(async () => ({
      durationSec: 12,
      codec: 'h264',
      width: 1920,
      height: 1080,
    }));
    const convert = jest.fn(async (_in: string, out: string) => fs.writeFileSync(out, 'proxy'));
    const uploads = createUploadService({ runners: { probe, convert } });
    const saved: Array<{ filename: string }> = [];
    try {
      const reply = await pickWizardStock(
        req({ uploads: { enabled: true, dir } }, { query: 'sea', id: 0, media: 'video' }),
        { ...deps(videoNet, { PEXELS_API_KEY: 'k' }, saved), uploads } as ClipWizardDeps,
      );
      expect(reply.status).toBe(200);
      const body = reply.body as { assetId?: string; fileId: string; credit?: { source: string } };
      expect(body.assetId).toMatch(/^[a-f0-9]{32}$/);
      expect(body.fileId).toBe('');
      expect(body.credit?.source).toBe('pexels');
      expect(saved).toHaveLength(0);
      expect(convert).toHaveBeenCalledTimes(1);
      expect(fs.existsSync(path.join(dir, 'u1', `${body.assetId}.mp4`))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps the saved-file path while uploads are off (the default)', async () => {
    const saved: Array<{ filename: string }> = [];
    const reply = await pickWizardStock(
      req({}, { query: 'sea', id: 0, media: 'video' }),
      deps(videoNet, { PEXELS_API_KEY: 'k' }, saved),
    );
    expect(reply.status).toBe(200);
    expect((reply.body as { fileId: string }).fileId).toBe('file_abcdef');
    expect(saved).toHaveLength(1);
  });
});

describe('wizard config reports active sources', () => {
  const config = clipToolsSchema.parse({ footage: { sources: { nasa: true } } });
  it('lists only keyless sources the yaml enabled when no keys are set', () => {
    const body = wizardConfigBody(config, {});
    expect(body.imageSources.stockProviders).toEqual([]);
    expect(body.imageSources.footageSources).toEqual(['nasa']);
    expect(body.imageSources.stock).toBe(true);
  });

  it('adds Pexels when PEXELS_API_KEY is set (Openverse stays off until switched on)', () => {
    const body = wizardConfigBody(config, { PEXELS_API_KEY: 'k' });
    expect(body.imageSources.stockProviders).toEqual(['pexels']);
    const open = wizardConfigBody(clipToolsSchema.parse({ stockSources: { openverse: true } }), {});
    expect(open.imageSources.stockProviders).toEqual(['openverse']);
    expect(wizardConfigBody(clipToolsSchema.parse({}), {}).imageSources.stock).toBe(false);
  });

  it('reports the video upload switch and its limits', () => {
    expect(wizardConfigBody(clipToolsSchema.parse({}), {}).uploads).toEqual({
      enabled: false,
      maxUploadMb: 200,
      maxSeconds: 180,
    });
    const on = clipToolsSchema.parse({ uploads: { enabled: true, maxUploadMb: 50 } });
    expect(wizardConfigBody(on, {}).uploads).toMatchObject({ enabled: true, maxUploadMb: 50 });
  });
});
