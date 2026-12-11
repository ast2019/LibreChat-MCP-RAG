import { clipToolsSchema } from 'librechat-data-provider';
import type { MediaFetch } from '~/media/types';
import { allowedLicenceName, allowedLicenceUrl, creditLicence } from './licence';
import { enabledFootageSources, searchFootage, toStockCandidate } from './index';
import { creditFile, signCredit, verifyCredit } from './creditSig';
import { createFootageClient } from './http';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Answers by URL prefix; records the calls. */
const router = (routes: Record<string, unknown | (() => Response)>) => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const doFetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const hit = Object.keys(routes).find((prefix) => url.startsWith(prefix));
    if (!hit) {
      return new Response('no route', { status: 404 });
    }
    const value = routes[hit];
    return typeof value === 'function' ? (value as () => Response)() : json(value);
  }) as MediaFetch;
  return { doFetch, calls };
};

const fast = (extra: Record<string, unknown> = {}) =>
  clipToolsSchema.parse({ footage: { minIntervalMs: 0, ...extra } });

const page = (
  index: number,
  title: string,
  licence: string | undefined,
  over: Record<string, unknown> = {},
) => ({
  index,
  title: `File:${title}.jpg`,
  imageinfo: [
    {
      url: `https://upload.wikimedia.org/wikipedia/commons/a/ab/${title}.jpg`,
      thumburl: `https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/${title}.jpg/1280px-${title}.jpg`,
      descriptionurl: `https://commons.wikimedia.org/wiki/File:${title}.jpg`,
      mime: 'image/jpeg',
      extmetadata: {
        ...(licence ? { LicenseShortName: { value: licence } } : {}),
        Artist: { value: '<a href="//x">Jane <b>Doe</b></a>' },
      },
      ...over,
    },
  ],
});

describe('licence rules', () => {
  it('allows only CC0, public domain, CC BY and CC BY-SA', () => {
    expect(allowedLicenceName('CC0')?.burnCredit).toBe(false);
    expect(allowedLicenceName('Public domain')?.label).toBe('Public Domain');
    expect(allowedLicenceName('PD-USGov-NASA')?.burnCredit).toBe(false);
    expect(allowedLicenceName('CC BY 4.0')).toEqual({ label: 'CC BY 4.0', burnCredit: true });
    expect(allowedLicenceName('CC BY-SA 3.0')?.burnCredit).toBe(true);
    for (const bad of [
      'CC BY-NC 4.0',
      'CC BY-NC-SA 3.0',
      'CC BY-ND 2.0',
      'GFDL',
      'Fair use',
      'Copyrighted free use',
      'All rights reserved',
      '',
      undefined,
    ]) {
      expect(allowedLicenceName(bad)).toBeNull();
    }
  });

  it('reads Creative Commons URLs and refuses the rest', () => {
    expect(allowedLicenceUrl('https://creativecommons.org/licenses/by/4.0/')?.label).toBe(
      'CC BY 4.0',
    );
    expect(allowedLicenceUrl('https://creativecommons.org/publicdomain/zero/1.0/')?.label).toBe(
      'CC0 1.0',
    );
    expect(allowedLicenceUrl('https://creativecommons.org/licenses/by-nc/4.0/')).toBeNull();
    expect(allowedLicenceUrl('https://creativecommons.org/licenses/by-nd/4.0/')).toBeNull();
    expect(allowedLicenceUrl('https://evil.example/licenses/by/4.0/')).toBeNull();
  });

  it('accepts a carried credit only with an allowed licence name', () => {
    expect(creditLicence('Pexels License')).toEqual({ burnCredit: true });
    expect(creditLicence('CC BY-NC 4.0')).toBeNull();
    expect(creditLicence('Anything')).toBeNull();
  });

  it('does not take Object.prototype names for licences', () => {
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
      expect(creditLicence(name)).toBeNull();
    }
  });

  it('signs a credit so any change to it, or to its file, is detected', () => {
    const env = { JWT_SECRET: 'k' };
    const credit = { text: 'Jo', source: 'nasa', licence: 'CC0 1.0', url: 'https://x.org/a' };
    const file = creditFile.file('f1');
    const sig = signCredit(env, credit, file);
    expect(verifyCredit(env, credit, sig, file)).toBe(true);
    expect(verifyCredit(env, { ...credit, licence: 'CC BY 4.0' }, sig, file)).toBe(false);
    expect(verifyCredit(env, { ...credit, text: 'Other' }, sig, file)).toBe(false);
    expect(verifyCredit(env, credit, sig, creditFile.file('f2'))).toBe(false);
    expect(verifyCredit(env, credit, sig, creditFile.asset('f1'))).toBe(false);
    expect(verifyCredit({ JWT_SECRET: 'other' }, credit, sig, file)).toBe(false);
    expect(verifyCredit(env, credit, undefined, file)).toBe(false);
    expect(signCredit({}, credit, file)).toBeUndefined();
    expect(verifyCredit({}, credit, sig, file)).toBe(false);
  });
});

describe('footage sources switch', () => {
  it('are all off by default and need the yaml switch', () => {
    expect(enabledFootageSources(clipToolsSchema.parse({}))).toEqual([]);
    expect(
      enabledFootageSources(
        clipToolsSchema.parse({ footage: { sources: { wikimedia: true, nasa: true } } }),
      ),
    ).toEqual(['wikimedia', 'nasa']);
  });

  it('keeps the archive off until a collection is whitelisted, and with stockImages off', () => {
    const on = { footage: { sources: { archive: true } } };
    expect(enabledFootageSources(clipToolsSchema.parse(on))).toEqual([]);
    expect(
      enabledFootageSources(
        clipToolsSchema.parse({ footage: { ...on.footage, archiveCollections: ['prelinger'] } }),
      ),
    ).toEqual(['archive']);
    expect(
      enabledFootageSources(
        clipToolsSchema.parse({ stockImages: false, footage: { sources: { nasa: true } } }),
      ),
    ).toEqual([]);
  });
});

describe('Wikimedia Commons', () => {
  const answer = {
    batchcomplete: true,
    query: {
      pages: [
        page(3, 'Disallowed_nc', 'CC BY-NC 4.0'),
        page(1, 'Sea_by', 'CC BY-SA 4.0'),
        page(2, 'Sea_pd', 'Public domain'),
        page(4, 'No_licence', undefined),
        page(5, 'Svg', 'CC0', { mime: 'image/svg+xml' }),
        page(6, 'Evil_host', 'CC0', {
          url: 'https://evil.example/x.jpg',
          thumburl: 'https://evil.example/x.jpg',
        }),
      ],
    },
  };

  it('lists only allowed licences, in search order, with attribution', async () => {
    const { doFetch, calls } = router({ 'https://commons.wikimedia.org/w/api.php': answer });
    const result = await searchFootage(doFetch, fast(), 'wikimedia', {
      query: 'sea',
      kind: 'photo',
      count: 6,
    });
    expect(result.ok).toBe(true);
    const found = result.ok ? result.candidates : [];
    expect(found.map((c) => c.licence)).toEqual(['CC BY-SA 4.0', 'Public Domain']);
    expect(found[0]).toMatchObject({
      source: 'wikimedia',
      kind: 'photo',
      burnCredit: true,
      attribution: 'Sea_by by Jane Doe, CC BY-SA 4.0 (Wikimedia Commons)',
      pageUrl: 'https://commons.wikimedia.org/wiki/File:Sea_by.jpg',
    });
    expect(found[0].previewUrl).toContain('/480px-');
    expect(found[1].burnCredit).toBe(false);
    const url = new URL(calls[0].url);
    expect(url.searchParams.get('gsrsearch')).toContain('filetype:bitmap');
    expect((calls[0].init?.headers as Record<string, string>)['User-Agent']).toContain('HiveGPT');
  });

  it('serves only mp4 as video', async () => {
    const mp4 = page(1, 'Wave', 'CC0', {
      mime: 'video/mp4',
      duration: 12.5,
      url: 'https://upload.wikimedia.org/w.mp4',
    });
    const webm = page(2, 'Wave2', 'CC0', { mime: 'video/webm' });
    const { doFetch } = router({
      'https://commons.wikimedia.org/w/api.php': { query: { pages: [mp4, webm] } },
    });
    const result = await searchFootage(doFetch, fast(), 'wikimedia', {
      query: 'wave',
      kind: 'video',
      count: 6,
    });
    const found = result.ok ? result.candidates : [];
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      kind: 'video',
      durationSec: 12.5,
      downloadUrl: 'https://upload.wikimedia.org/w.mp4',
    });
  });

  it('answers an empty search with no candidates', async () => {
    const { doFetch } = router({ 'https://commons.wikimedia.org/': { batchcomplete: true } });
    const result = await searchFootage(doFetch, fast(), 'wikimedia', {
      query: 'zzz',
      kind: 'photo',
      count: 6,
    });
    expect(result).toEqual({ ok: true, candidates: [] });
  });

  it('turns HTTP errors, timeouts and network errors into typed results', async () => {
    const down = router({
      'https://commons.wikimedia.org/': () => new Response('x', { status: 503 }),
    });
    expect(
      await searchFootage(down.doFetch, fast(), 'wikimedia', {
        query: 'a',
        kind: 'photo',
        count: 3,
      }),
    ).toEqual({ ok: false, error: { code: 'http', status: 503 } });
    const slow = (async () => {
      throw Object.assign(new Error('t'), { name: 'TimeoutError' });
    }) as unknown as MediaFetch;
    expect(
      await searchFootage(slow, fast(), 'wikimedia', { query: 'a', kind: 'photo', count: 3 }),
    ).toEqual({
      ok: false,
      error: { code: 'timeout' },
    });
    const broken = (async () => {
      throw new Error('ECONNRESET');
    }) as unknown as MediaFetch;
    expect(
      await searchFootage(broken, fast(), 'wikimedia', { query: 'a', kind: 'photo', count: 3 }),
    ).toEqual({
      ok: false,
      error: { code: 'network' },
    });
    const junk = router({
      'https://commons.wikimedia.org/': () => new Response('<html>', { status: 200 }),
    });
    expect(
      await searchFootage(junk.doFetch, fast(), 'wikimedia', {
        query: 'a',
        kind: 'photo',
        count: 3,
      }),
    ).toEqual({ ok: false, error: { code: 'bad_response' } });
  });
});

describe('NASA', () => {
  const search = {
    collection: {
      items: [
        {
          href: 'http://images-assets.nasa.gov/image/PIA1/collection.json',
          data: [{ nasa_id: 'PIA1', title: 'Mars rim', center: 'JPL', media_type: 'image' }],
          links: [
            { rel: 'preview', href: 'http://images-assets.nasa.gov/image/PIA1/PIA1~thumb.jpg' },
          ],
        },
        {
          href: 'https://images-assets.nasa.gov/image/PIA2/collection.json',
          data: [{ nasa_id: 'PIA2', title: 'No renditions', media_type: 'image' }],
          links: [],
        },
        {
          href: 'https://evil.example/collection.json',
          data: [{ nasa_id: 'X', title: 'Off host', media_type: 'image' }],
        },
      ],
    },
  };

  it('credits NASA, adds the no-endorsement note and uses https hosts only', async () => {
    const { doFetch } = router({
      'https://images-api.nasa.gov/search': search,
      'https://images-assets.nasa.gov/image/PIA1/': [
        'http://images-assets.nasa.gov/image/PIA1/PIA1~orig.tif',
        'http://images-assets.nasa.gov/image/PIA1/PIA1~large.jpg',
        'http://images-assets.nasa.gov/image/PIA1/PIA1~thumb.jpg',
      ],
      'https://images-assets.nasa.gov/image/PIA2/': [
        'https://images-assets.nasa.gov/image/PIA2/PIA2~orig.tif',
      ],
    });
    const result = await searchFootage(doFetch, fast(), 'nasa', {
      query: 'mars',
      kind: 'photo',
      count: 6,
    });
    const found = result.ok ? result.candidates : [];
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      source: 'nasa',
      downloadUrl: 'https://images-assets.nasa.gov/image/PIA1/PIA1~large.jpg',
      previewUrl: 'https://images-assets.nasa.gov/image/PIA1/PIA1~thumb.jpg',
      pageUrl: 'https://images.nasa.gov/details/PIA1',
      burnCredit: false,
    });
    expect(found[0].attribution).toContain('Source: NASA / JPL');
    expect(found[0].attribution).toContain('does not endorse');
  });

  it('skips items that name a rights holder other than NASA', async () => {
    const item = (id: string, extra: Record<string, unknown>) => ({
      href: `https://images-assets.nasa.gov/image/${id}/collection.json`,
      data: [{ nasa_id: id, title: id, media_type: 'image', ...extra }],
    });
    const { doFetch } = router({
      'https://images-api.nasa.gov/search': {
        collection: {
          items: [
            item('OK1', { description: 'The Moon seen from orbit.' }),
            item('BAD1', { description: 'Photo (c) ©2020 Some Agency, used with permission' }),
            item('BAD2', { secondary_creator: 'Getty Images' }),
            item('BAD3', { description: 'Image credit: ESA/Hubble' }),
          ],
        },
      },
      'https://images-assets.nasa.gov/image/': ['https://images-assets.nasa.gov/x~large.jpg'],
    });
    const result = await searchFootage(doFetch, fast(), 'nasa', {
      query: 'moon',
      kind: 'photo',
      count: 6,
    });
    const found = result.ok ? result.candidates : [];
    expect(found.map((c) => c.pageUrl)).toEqual(['https://images.nasa.gov/details/OK1']);
    expect(found[0].licence).toContain('usage guidelines');
    expect(creditLicence(found[0].licence)).toEqual({ burnCredit: false });
    expect(creditLicence('NASA media (public domain)')).toEqual({ burnCredit: false });
  });

  it('picks a small mp4 for video', async () => {
    const video = {
      collection: {
        items: [
          {
            href: 'https://images-assets.nasa.gov/video/V1/collection.json',
            data: [{ nasa_id: 'V1', title: 'Launch', media_type: 'video' }],
            links: [
              { rel: 'preview', href: 'https://images-assets.nasa.gov/video/V1/V1~thumb.jpg' },
            ],
          },
        ],
      },
    };
    const { doFetch } = router({
      'https://images-api.nasa.gov/search': video,
      'https://images-assets.nasa.gov/video/V1/': [
        'https://images-assets.nasa.gov/video/V1/V1~orig.mp4',
        'https://images-assets.nasa.gov/video/V1/V1~medium.mp4',
        'https://images-assets.nasa.gov/video/V1/V1~mobile.mp4',
      ],
    });
    const result = await searchFootage(doFetch, fast(), 'nasa', {
      query: 'launch',
      kind: 'video',
      count: 3,
    });
    expect(result.ok && result.candidates[0].downloadUrl).toBe(
      'https://images-assets.nasa.gov/video/V1/V1~mobile.mp4',
    );
  });

  it('returns a typed failure when NASA errors', async () => {
    const { doFetch } = router({
      'https://images-api.nasa.gov/': () => new Response('x', { status: 500 }),
    });
    expect(
      await searchFootage(doFetch, fast(), 'nasa', { query: 'a', kind: 'photo', count: 3 }),
    ).toEqual({
      ok: false,
      error: { code: 'http', status: 500 },
    });
  });
});

describe('Internet Archive', () => {
  const docs = [
    {
      identifier: 'good',
      title: 'Good reel',
      creator: 'A',
      licenseurl: 'https://creativecommons.org/licenses/by/4.0/',
    },
    {
      identifier: 'nc',
      title: 'NC reel',
      licenseurl: 'https://creativecommons.org/licenses/by-nc/4.0/',
    },
    { identifier: 'nolic', title: 'No licence' },
    {
      identifier: 'elsewhere',
      title: 'Other collection',
      licenseurl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    },
  ];
  const meta = (collection: string, files: unknown[]) => ({
    metadata: { collection, licenseurl: 'https://creativecommons.org/licenses/by/4.0/' },
    files,
  });
  const routes = () => ({
    'https://archive.org/advancedsearch.php': { response: { docs } },
    'https://archive.org/metadata/good': meta('prelinger', [
      { name: 'good.ogv', size: '100' },
      { name: 'good_small.mp4', size: '5000000', length: '42.2' },
      { name: 'good_big.mp4', size: '90000000' },
    ]),
    'https://archive.org/metadata/elsewhere': {
      metadata: {
        collection: 'other',
        licenseurl: 'https://creativecommons.org/publicdomain/zero/1.0/',
      },
      files: [{ name: 'e.mp4', size: '10' }],
    },
  });

  it('does nothing without whitelisted collections (default off)', async () => {
    const { doFetch, calls } = router(routes());
    const result = await searchFootage(doFetch, fast(), 'archive', {
      query: 'city',
      kind: 'video',
      count: 3,
    });
    expect(result).toEqual({ ok: true, candidates: [] });
    expect(calls).toHaveLength(0);
  });

  it('keeps only licensed items of whitelisted collections with a small mp4', async () => {
    const { doFetch, calls } = router(routes());
    const config = fast({ sources: { archive: true }, archiveCollections: ['prelinger'] });
    const result = await searchFootage(doFetch, config, 'archive', {
      query: 'city',
      kind: 'video',
      count: 6,
    });
    const found = result.ok ? result.candidates : [];
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      source: 'archive',
      licence: 'CC BY 4.0',
      kind: 'video',
      durationSec: 42,
      burnCredit: true,
      downloadUrl: 'https://archive.org/download/good/good_small.mp4',
    });
    expect(new URL(calls[0].url).searchParams.get('q')).toContain('collection:(prelinger)');
    expect(calls.some((c) => c.url.includes('/metadata/nc'))).toBe(false);
  });

  it('skips videos over footage.archiveMaxMb', async () => {
    const { doFetch } = router(routes());
    const config = fast({
      sources: { archive: true },
      archiveCollections: ['prelinger'],
      archiveMaxMb: 4,
    });
    const result = await searchFootage(doFetch, config, 'archive', {
      query: 'city',
      kind: 'video',
      count: 6,
    });
    expect(result).toEqual({ ok: true, candidates: [] });
  });

  it('serves no photos', async () => {
    const { doFetch } = router(routes());
    const config = fast({ sources: { archive: true }, archiveCollections: ['prelinger'] });
    expect(
      await searchFootage(doFetch, config, 'archive', { query: 'city', kind: 'photo', count: 3 }),
    ).toEqual({
      ok: true,
      candidates: [],
    });
  });
});

describe('footage client', () => {
  it('pauses between calls to the same host', async () => {
    const sleeps: number[] = [];
    let t = 1_000_000;
    const { doFetch } = router({ 'https://rate.test/': {} });
    const client = createFootageClient({
      doFetch,
      minIntervalMs: 500,
      now: () => t,
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms;
      },
    });
    await client.getJson('https://rate.test/a');
    await client.getJson('https://rate.test/b');
    expect(sleeps).toEqual([500]);
  });

  it('adds the contact to the user agent and maps a candidate for the downloader', async () => {
    const { doFetch, calls } = router({ 'https://ua.test/': {} });
    await createFootageClient({ doFetch, contact: 'ops@example.com', minIntervalMs: 0 }).getJson(
      'https://ua.test/x',
    );
    expect((calls[0].init?.headers as Record<string, string>)['User-Agent']).toContain(
      'ops@example.com',
    );
    expect(
      toStockCandidate({
        source: 'nasa',
        licence: 'L',
        attribution: 'A',
        pageUrl: 'https://p',
        downloadUrl: 'https://d',
        kind: 'photo',
        burnCredit: false,
      }),
    ).toEqual({
      downloadUrl: 'https://d',
      credit: { text: 'A', url: 'https://p', source: 'nasa', licence: 'L' },
      burnCredit: false,
    });
  });
});
