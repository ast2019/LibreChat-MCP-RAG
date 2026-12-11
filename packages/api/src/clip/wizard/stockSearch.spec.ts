import { clipToolsSchema } from 'librechat-data-provider';
import type { MediaFetch } from '~/media/types';
import type { ClipWizardDeps } from './types';
import type { ServerRequest } from '~/types';
import { pickWizardStock, searchWizardStock } from './stockSearch';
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
function network(options: { pexelsDown?: boolean } = {}) {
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
      return new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } });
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
});
