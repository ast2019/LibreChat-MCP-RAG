import { clipToolsSchema } from 'librechat-data-provider';
import type { MediaFetch } from '~/media/types';
import {
  enabledStockProviders,
  fetchStockPhoto,
  fetchStockVideo,
  pickStockProvider,
  preferWizardStockProvider,
  searchStock,
  searchStockVideos,
  stockKey,
} from './stock';

const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

describe('stock sources', () => {
  const config = clipToolsSchema.parse({});

  it('enables a keyed source only when its key is set, Openverse only when switched on', () => {
    expect(enabledStockProviders(config, {})).toEqual([]);
    expect(
      enabledStockProviders(config, { UNSPLASH_ACCESS_KEY: ' k ', PEXELS_API_KEY: 'p' }),
    ).toEqual(['pexels', 'unsplash']);
    const on = clipToolsSchema.parse({ stockSources: { openverse: true } });
    expect(enabledStockProviders(on, {})).toEqual(['openverse']);
    expect(stockKey('unsplash', { UNSPLASH_ACCESS_KEY: ' k ' })).toBe('k');
    expect(
      enabledStockProviders({ ...config, stockImages: false }, { PEXELS_API_KEY: 'p' }),
    ).toEqual([]);
  });

  it('picks the asked source when usable, else the first enabled', () => {
    expect(pickStockProvider('unsplash', ['pexels', 'unsplash'])).toBe('unsplash');
    expect(pickStockProvider('pixabay', ['pexels'])).toBe('pexels');
    expect(pickStockProvider(undefined, [])).toBeNull();
  });

  it('returns several Pexels results, credits burned', async () => {
    const doFetch = jest.fn(async () =>
      json({
        photos: [
          { photographer: 'A', src: { large2x: 'https://images.pexels.com/1.jpg' } },
          { photographer: 'B', src: { large: 'https://images.pexels.com/2.jpg' } },
          { photographer: 'C', src: { large: 'https://evil.example/3.jpg' } },
        ],
      }),
    ) as unknown as MediaFetch;
    const found = await searchStock(doFetch, 'pexels', 'k', 'sea', '16:9', 3);
    expect(found.map((c) => c.credit.text)).toEqual(['Photo: A / Pexels', 'Photo: B / Pexels']);
    expect(found[0].burnCredit).toBe(true);
  });

  it('Unsplash: attribution links carry utm, the photo is not burned, the download is tracked', async () => {
    const calls: string[] = [];
    const doFetch = (async (url: string) => {
      calls.push(url);
      if (url.startsWith('https://api.unsplash.com/search')) {
        return json({
          results: [
            {
              urls: { regular: 'https://images.unsplash.com/photo-1' },
              user: { name: 'Jane', links: { html: 'https://unsplash.com/@jane' } },
              links: { download_location: 'https://api.unsplash.com/photos/x/download?ixid=1' },
            },
          ],
        });
      }
      return new Response(Buffer.from('img'), { headers: { 'content-type': 'image/jpeg' } });
    }) as unknown as MediaFetch;
    const [candidate] = await searchStock(doFetch, 'unsplash', 'key', 'sea', '9:16', 1);
    expect(candidate.credit).toEqual({
      text: 'Photo by Jane on Unsplash',
      url: 'https://unsplash.com/@jane?utm_source=hivegpt&utm_medium=referral',
      source: 'unsplash',
      licence: 'Unsplash License',
    });
    expect(candidate.burnCredit).toBe(false);
    const photo = await fetchStockPhoto(doFetch, candidate, 'key');
    expect(photo.type).toBe('image/jpeg');
    expect(calls).toContain('https://api.unsplash.com/photos/x/download?ixid=1');
  });

  it('Openverse keeps only CC0 and public domain results from allowed hosts', async () => {
    const doFetch = (async (url: string) => {
      expect(url).toContain('license=cc0%2Cpdm');
      return json({
        results: [
          { license: 'by', url: 'https://upload.wikimedia.org/a.jpg', title: 'a' },
          { license: 'cc0', url: 'https://evil.example/b.jpg', title: 'b' },
          { license: 'cc0', url: 'https://upload.wikimedia.org/c.jpg', title: 'c', creator: 'Z' },
        ],
      });
    }) as unknown as MediaFetch;
    const found = await searchStock(doFetch, 'openverse', '', 'sea', '1:1', 3);
    expect(found).toHaveLength(1);
    expect(found[0].credit.licence).toBe('CC0 1.0');
  });

  it('refuses redirects and oversized stock pictures', async () => {
    const candidate = {
      downloadUrl: 'https://images.unsplash.com/p',
      credit: { text: 't', url: 'u', source: 'unsplash', licence: 'l' },
      burnCredit: false,
    } as never;
    let init: RequestInit | undefined;
    const big = (async (_url: string, options?: RequestInit) => {
      init = options;
      return new Response('x', { headers: { 'content-length': String(50 * 1024 * 1024) } });
    }) as unknown as MediaFetch;
    await expect(fetchStockPhoto(big, candidate, 'k')).rejects.toThrow('too large');
    expect(init?.redirect).toBe('error');
  });

  it('prefers Unsplash in the wizard when it is enabled', () => {
    expect(preferWizardStockProvider(undefined, ['pexels', 'unsplash'])).toBe('unsplash');
    expect(preferWizardStockProvider('pixabay', ['pexels', 'unsplash', 'pixabay'])).toBe('pixabay');
  });

  it('searches Pexels Videos and downloads an MP4', async () => {
    const ftyp = Buffer.alloc(32);
    ftyp.write('ftyp', 4);
    const doFetch = (async (url: string) => {
      if (url.startsWith('https://api.pexels.com/videos/search')) {
        return json({
          videos: [
            {
              user: { name: 'Cam' },
              url: 'https://www.pexels.com/video/1/',
              image: 'https://images.pexels.com/videos/1.jpg',
              video_files: [
                {
                  quality: 'uhd',
                  file_type: 'video/mp4',
                  link: 'https://videos.pexels.com/uhd.mp4',
                  width: 3840,
                },
                {
                  quality: 'hd',
                  file_type: 'video/mp4',
                  link: 'https://videos.pexels.com/hd.mp4',
                  width: 1280,
                },
              ],
            },
          ],
        });
      }
      return new Response(ftyp, { headers: { 'content-type': 'video/mp4' } });
    }) as unknown as MediaFetch;
    const found = await searchStockVideos(doFetch, 'pexels', 'k', 'city', '9:16', 2);
    expect(found).toHaveLength(1);
    expect(found[0].downloadUrl).toBe('https://videos.pexels.com/hd.mp4');
    expect(found[0].credit.text).toContain('Cam');
    const video = await fetchStockVideo(doFetch, found[0]);
    expect(video.type).toBe('video/mp4');
    expect(video.buffer.toString('ascii', 4, 8)).toBe('ftyp');
    expect(await searchStockVideos(doFetch, 'unsplash', 'k', 'city', '9:16', 2)).toEqual([]);
  });

  describe('video download redirects', () => {
    const ftyp = Buffer.alloc(64);
    ftyp.write('ftyp', 4);
    const candidate = (downloadUrl: string) => ({
      downloadUrl,
      credit: { text: 'x', source: 'test', licence: 'CC0 1.0' },
      burnCredit: false,
    });
    const fetchVia = (target: string) =>
      (async (url: string) =>
        url === target
          ? new Response(ftyp, { headers: { 'content-type': 'video/mp4' } })
          : new Response(null, {
              status: 302,
              headers: { location: target },
            })) as unknown as MediaFetch;

    it('follows a redirect that stays within the source it was asked of', async () => {
      const cases: Array<[string, string]> = [
        ['https://videos.pexels.com/a.mp4', 'https://player.vimeo.com/b.mp4'],
        ['https://archive.org/download/x/a.mp4', 'https://ia800.us.archive.org/b.mp4'],
        ['https://upload.wikimedia.org/a.mp4', 'https://upload.wikimedia.org/b.mp4'],
      ];
      for (const [from, to] of cases) {
        const video = await fetchStockVideo(fetchVia(to), candidate(from) as never);
        expect(video.type).toBe('video/mp4');
      }
    });

    it('refuses a redirect to another source, even one that is allow-listed', async () => {
      const cases: Array<[string, string]> = [
        ['https://videos.pexels.com/a.mp4', 'https://upload.wikimedia.org/b.mp4'],
        ['https://archive.org/download/x/a.mp4', 'https://upload.wikimedia.org/b.mp4'],
        ['https://archive.org/download/x/a.mp4', 'https://videos.pexels.com/b.mp4'],
        ['https://upload.wikimedia.org/a.mp4', 'https://images-assets.nasa.gov/b.mp4'],
        ['https://images-assets.nasa.gov/a.mp4', 'https://evil.example/b.mp4'],
      ];
      for (const [from, to] of cases) {
        await expect(fetchStockVideo(fetchVia(to), candidate(from) as never)).rejects.toThrow(
          'redirect host refused',
        );
      }
    });
  });
});
