import { clipWizardAspectRatios } from 'librechat-data-provider';
import type { TClipToolsConfig, TMediaCredit } from 'librechat-data-provider';
import type { MediaFetch } from '~/media/types';
import { footageFamily } from './footage/http';

/** Same ratios as the clip storyboard; kept here so stock does not import `scene` (cycle). */
type ClipAspectRatio = (typeof clipWizardAspectRatios)[number];

/** Stock sources a clip may use. Terms and licences: docs/saas/clip-wizard-fa.md. */
export const STOCK_PROVIDERS = ['pexels', 'unsplash', 'pixabay', 'openverse'] as const;
export type StockProvider = (typeof STOCK_PROVIDERS)[number];

export const isStockProvider = (value: unknown): value is StockProvider =>
  typeof value === 'string' && (STOCK_PROVIDERS as readonly string[]).includes(value);

/** The env var holding each source's key; Openverse is used anonymously. */
const KEY_VARS: Record<StockProvider, string | null> = {
  pexels: 'PEXELS_API_KEY',
  unsplash: 'UNSPLASH_ACCESS_KEY',
  pixabay: 'PIXABAY_API_KEY',
  openverse: null,
};

/** Appended to every link back to Unsplash, as its attribution guideline asks. */
const UNSPLASH_UTM = 'utm_source=hivegpt&utm_medium=referral';

/** Hosts Openverse results may be downloaded from (an Openverse result can point anywhere). */
const OPENVERSE_HOSTS = ['upload.wikimedia.org', 'live.staticflickr.com', 'images-assets.nasa.gov'];

/** Only public domain and CC0 results are used: they need no credit on the video itself. */
const OPENVERSE_LICENCES = 'cc0,pdm';

const ORIENTATION: Record<ClipAspectRatio, 'portrait' | 'landscape' | 'square'> = {
  '9:16': 'portrait',
  '4:5': 'portrait',
  '1:1': 'square',
  '16:9': 'landscape',
};

/** One picture a source offered, ready to download. */
export interface StockCandidate {
  downloadUrl: string;
  credit: TMediaCredit;
  /** Unsplash: the endpoint to ping when the picture is used (its download guideline) */
  trackUrl?: string;
  /** Whether the licence or the source's terms ask for the credit on the video itself */
  burnCredit: boolean;
  /** Smaller HTTPS URL for a UI preview (same host allow-list as downloadUrl when set) */
  previewUrl?: string;
}

export interface StockPhoto {
  buffer: Buffer;
  type: string;
  credit: TMediaCredit;
  burnCredit: boolean;
}

/** The key for a source, empty string for keyless Openverse, null when it is not set. */
export function stockKey(
  provider: StockProvider,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const name = KEY_VARS[provider];
  if (name == null) {
    return '';
  }
  return env[name]?.trim() || null;
}

/** The sources this deployment can use now: the lever is on and the key (if any) is set. */
export function enabledStockProviders(
  config: Pick<TClipToolsConfig, 'stockImages' | 'stockSources'>,
  env: Record<string, string | undefined> = process.env,
): StockProvider[] {
  if (!config.stockImages) {
    return [];
  }
  return STOCK_PROVIDERS.filter((id) => config.stockSources[id] && stockKey(id, env) != null);
}

const clean = (value: unknown, max: number): string => {
  if (typeof value !== 'string') {
    return '';
  }
  let out = '';
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    out += code < 32 ? ' ' : ch;
  }
  return out.trim().slice(0, max);
};

const httpsHost = (url: unknown, hosts: readonly string[]): url is string => {
  if (typeof url !== 'string') {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && hosts.includes(parsed.hostname);
  } catch {
    return false;
  }
};

async function getJson(
  doFetch: MediaFetch,
  url: string,
  headers: Record<string, string>,
): Promise<unknown> {
  const response = await doFetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) {
    throw new Error(`stock search answered ${response.status}`);
  }
  return response.json();
}

// JSON from stock APIs is loosely shaped; callers check hosts and fields before use.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

/** Searches one source and returns up to `count` candidates (fewer, or none, when nothing matched). */
export async function searchStock(
  doFetch: MediaFetch,
  provider: StockProvider,
  key: string,
  query: string,
  aspectRatio: ClipAspectRatio,
  count: number,
): Promise<StockCandidate[]> {
  const n = Math.max(1, Math.min(count, 15));
  const orientation = ORIENTATION[aspectRatio];
  if (provider === 'pexels') {
    const url = new URL('https://api.pexels.com/v1/search');
    url.searchParams.set('query', query);
    url.searchParams.set('per_page', String(n));
    url.searchParams.set('orientation', orientation);
    const body = (await getJson(doFetch, url.toString(), { Authorization: key })) as Json;
    const out: StockCandidate[] = [];
    for (const photo of (body.photos ?? []) as Json[]) {
      const src = photo?.src?.large2x ?? photo?.src?.large;
      if (!httpsHost(src, ['images.pexels.com'])) {
        continue;
      }
      const preview = photo?.src?.medium ?? photo?.src?.small;
      out.push({
        downloadUrl: src,
        ...(httpsHost(preview, ['images.pexels.com']) ? { previewUrl: preview } : {}),
        burnCredit: true,
        credit: {
          text: `Photo: ${clean(photo.photographer, 50) || 'Pexels'} / Pexels`,
          ...(httpsHost(photo.url, ['www.pexels.com']) ? { url: photo.url } : {}),
          source: 'pexels',
          licence: 'Pexels License',
        },
      });
    }
    return out;
  }
  if (provider === 'unsplash') {
    const url = new URL('https://api.unsplash.com/search/photos');
    url.searchParams.set('query', query);
    url.searchParams.set('per_page', String(n));
    url.searchParams.set('orientation', orientation === 'square' ? 'squarish' : orientation);
    const body = (await getJson(doFetch, url.toString(), {
      Authorization: `Client-ID ${key}`,
      'Accept-Version': 'v1',
    })) as Json;
    const out: StockCandidate[] = [];
    for (const photo of (body.results ?? []) as Json[]) {
      const src = photo?.urls?.regular;
      if (!httpsHost(src, ['images.unsplash.com'])) {
        continue;
      }
      const name = clean(photo?.user?.name, 60) || 'Unsplash';
      const profile = httpsHost(photo?.user?.links?.html, ['unsplash.com'])
        ? `${photo.user.links.html}?${UNSPLASH_UTM}`
        : `https://unsplash.com/?${UNSPLASH_UTM}`;
      const preview = photo?.urls?.small ?? photo?.urls?.thumb;
      out.push({
        downloadUrl: src,
        ...(httpsHost(preview, ['images.unsplash.com']) ? { previewUrl: preview } : {}),
        burnCredit: false,
        trackUrl: httpsHost(photo?.links?.download_location, ['api.unsplash.com'])
          ? photo.links.download_location
          : undefined,
        credit: {
          text: `Photo by ${name} on Unsplash`,
          url: profile,
          source: 'unsplash',
          licence: 'Unsplash License',
        },
      });
    }
    return out;
  }
  if (provider === 'pixabay') {
    const url = new URL('https://pixabay.com/api/');
    url.searchParams.set('key', key);
    url.searchParams.set('q', query.slice(0, 100));
    url.searchParams.set('image_type', 'photo');
    url.searchParams.set('safesearch', 'true');
    url.searchParams.set('orientation', orientation === 'portrait' ? 'vertical' : 'horizontal');
    url.searchParams.set('per_page', String(Math.max(3, n)));
    const body = (await getJson(doFetch, url.toString(), {})) as Json;
    const out: StockCandidate[] = [];
    for (const hit of ((body.hits ?? []) as Json[]).slice(0, n)) {
      const src = hit?.largeImageURL;
      if (!httpsHost(src, ['pixabay.com', 'cdn.pixabay.com'])) {
        continue;
      }
      const preview = hit?.previewURL ?? hit?.webformatURL;
      out.push({
        downloadUrl: src,
        ...(httpsHost(preview, ['pixabay.com', 'cdn.pixabay.com']) ? { previewUrl: preview } : {}),
        burnCredit: false,
        credit: {
          text: `Image by ${clean(hit.user, 50) || 'Pixabay'} on Pixabay`,
          ...(httpsHost(hit.pageURL, ['pixabay.com']) ? { url: hit.pageURL } : {}),
          source: 'pixabay',
          licence: 'Pixabay Content License',
        },
      });
    }
    return out;
  }
  const url = new URL('https://api.openverse.org/v1/images/');
  url.searchParams.set('q', query);
  url.searchParams.set('license', OPENVERSE_LICENCES);
  url.searchParams.set('mature', 'false');
  url.searchParams.set('page_size', String(Math.min(20, n * 3)));
  const body = (await getJson(doFetch, url.toString(), {})) as Json;
  const out: StockCandidate[] = [];
  for (const item of (body.results ?? []) as Json[]) {
    if (out.length >= n) {
      break;
    }
    if (!['cc0', 'pdm'].includes(String(item?.license)) || !httpsHost(item?.url, OPENVERSE_HOSTS)) {
      continue;
    }
    const creator = clean(item.creator, 60);
    out.push({
      downloadUrl: item.url,
      burnCredit: false,
      credit: {
        text: `${clean(item.title, 80) || 'Image'}${creator ? ` by ${creator}` : ''} via Openverse`,
        ...(httpsHost(item.foreign_landing_url, [
          'commons.wikimedia.org',
          'www.flickr.com',
          'images.nasa.gov',
        ])
          ? { url: item.foreign_landing_url }
          : {}),
        source: 'openverse',
        licence: item.license === 'cc0' ? 'CC0 1.0' : 'Public Domain Mark',
      },
    });
  }
  return out;
}

/** Largest stock picture the render accepts */
const MAX_STOCK_PHOTO_BYTES = 15 * 1024 * 1024;

/**
 * Downloads the candidate and, for Unsplash, pings its download-tracking endpoint (its guideline
 * for a picture a user chose to use). The ping never fails the clip.
 */
export async function fetchStockPhoto(
  doFetch: MediaFetch,
  candidate: StockCandidate,
  key: string,
): Promise<StockPhoto> {
  /** A redirect could leave the host allow-list, so none is followed */
  const image = await doFetch(candidate.downloadUrl, {
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  });
  if (!image.ok) {
    throw new Error(`stock image answered ${image.status}`);
  }
  const declared = Number(image.headers.get('content-length') ?? 0);
  if (declared > MAX_STOCK_PHOTO_BYTES) {
    throw new Error('stock image is too large');
  }
  const buffer = Buffer.from(await image.arrayBuffer());
  if (buffer.length > MAX_STOCK_PHOTO_BYTES) {
    throw new Error('stock image is too large');
  }
  if (candidate.trackUrl) {
    void doFetch(candidate.trackUrl, {
      headers: { Authorization: `Client-ID ${key}`, 'Accept-Version': 'v1' },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
  }
  return {
    buffer,
    type: image.headers.get('content-type')?.split(';')[0] ?? 'image/jpeg',
    credit: candidate.credit,
    burnCredit: candidate.burnCredit,
  };
}

/** Chooses which source serves a stock picture: the asked one when usable, else the first on. */
export function pickStockProvider(
  asked: StockProvider | undefined,
  enabled: readonly StockProvider[],
): StockProvider | null {
  if (asked && enabled.includes(asked)) {
    return asked;
  }
  return enabled[0] ?? null;
}

/** Prefer Unsplash in the wizard UI when it is on, then the rest of the enabled list. */
export function preferWizardStockProvider(
  asked: StockProvider | undefined,
  enabled: readonly StockProvider[],
): StockProvider | null {
  if (asked && enabled.includes(asked)) {
    return asked;
  }
  if (enabled.includes('unsplash')) {
    return 'unsplash';
  }
  return enabled[0] ?? null;
}

/** Largest stock video clip the render accepts (kept under the default maxAssetMb). */
const MAX_STOCK_VIDEO_BYTES = 25 * 1024 * 1024;

export interface StockVideo {
  buffer: Buffer;
  type: 'video/mp4';
  credit: TMediaCredit;
  burnCredit: boolean;
}

/**
 * Searches Pexels Videos for short footage. Other providers are photo-only; returns [] when the
 * provider is not Pexels. Prefers an MP4 near the aspect ratio without exceeding size limits.
 */
export async function searchStockVideos(
  doFetch: MediaFetch,
  provider: StockProvider,
  key: string,
  query: string,
  aspectRatio: ClipAspectRatio,
  count: number,
): Promise<StockCandidate[]> {
  if (provider !== 'pexels') {
    return [];
  }
  const n = Math.max(1, Math.min(count, 15));
  const orientation = ORIENTATION[aspectRatio];
  const url = new URL('https://api.pexels.com/videos/search');
  url.searchParams.set('query', query);
  url.searchParams.set('per_page', String(n));
  url.searchParams.set('orientation', orientation);
  const body = (await getJson(doFetch, url.toString(), { Authorization: key })) as Json;
  const out: StockCandidate[] = [];
  for (const video of (body.videos ?? []) as Json[]) {
    const files = Array.isArray(video?.video_files) ? (video.video_files as Json[]) : [];
    const mp4 = pickPexelsVideoFile(files);
    if (!mp4 || !pexelsVideoHost(mp4.link)) {
      continue;
    }
    const preview = video?.image;
    out.push({
      downloadUrl: mp4.link,
      ...(httpsHost(preview, ['images.pexels.com']) ? { previewUrl: preview } : {}),
      burnCredit: true,
      credit: {
        text: `Video: ${clean(video.user?.name, 50) || 'Pexels'} / Pexels`,
        ...(httpsHost(video.url, ['www.pexels.com']) ? { url: video.url } : {}),
        source: 'pexels',
        licence: 'Pexels License',
      },
    });
  }
  return out;
}

/** Pexels serves files from its own hosts and Vimeo CDN subdomains. */
function pexelsVideoHost(url: unknown): url is string {
  if (typeof url !== 'string') {
    return false;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname;
    return (
      host === 'videos.pexels.com' ||
      host === 'www.pexels.com' ||
      host === 'player.vimeo.com' ||
      host === 'vimeocdn.com' ||
      host.endsWith('.vimeocdn.com') ||
      host.endsWith('.pexels.com')
    );
  } catch {
    return false;
  }
}

/** Prefer HD/SD MP4 under the size budget; fall back to the smallest MP4. */
function pickPexelsVideoFile(
  files: Json[],
): { link: string; width?: number; height?: number } | null {
  const mp4s = files.filter(
    (file) =>
      typeof file?.link === 'string' &&
      (file.file_type === 'video/mp4' || String(file.link).includes('.mp4')),
  );
  if (mp4s.length === 0) {
    return null;
  }
  const ranked = [...mp4s].sort((a, b) => {
    const qa = qualityRank(a.quality);
    const qb = qualityRank(b.quality);
    if (qa !== qb) {
      return qa - qb;
    }
    return (Number(a.width) || 0) - (Number(b.width) || 0);
  });
  /** Prefer sd/hd over uhd so the clip stays under asset limits */
  const preferred = ranked.find((file) => ['sd', 'hd'].includes(String(file.quality))) ?? ranked[0];
  return { link: preferred.link, width: preferred.width, height: preferred.height };
}

const qualityRank = (quality: unknown): number => {
  switch (quality) {
    case 'sd':
      return 0;
    case 'hd':
      return 1;
    case 'uhd':
      return 3;
    default:
      return 2;
  }
};

/** Downloads a stock video candidate (MP4 only). */
export async function fetchStockVideo(
  doFetch: MediaFetch,
  candidate: StockCandidate,
): Promise<StockVideo> {
  const video = await doFetch(candidate.downloadUrl, {
    signal: AbortSignal.timeout(60_000),
    redirect: 'manual',
  });
  /** Pexels and the Internet Archive redirect to a CDN; follow one hop when it stays on the allow-list */
  let response = video;
  if ([301, 302, 303, 307, 308].includes(video.status)) {
    const next = video.headers.get('location');
    if (!next) {
      throw new Error('stock video redirect missing');
    }
    const absolute = (() => {
      try {
        return new URL(next, candidate.downloadUrl).toString();
      } catch {
        return null;
      }
    })();
    /** A redirect stays within the hosts of the source that was asked, not any allowed host */
    const sameSource = pexelsVideoHost(candidate.downloadUrl)
      ? pexelsVideoHost(absolute)
      : footageFamily(absolute) !== null &&
        footageFamily(absolute) === footageFamily(candidate.downloadUrl);
    if (!absolute || !sameSource) {
      throw new Error('stock video redirect host refused');
    }
    response = await doFetch(absolute, {
      signal: AbortSignal.timeout(60_000),
      redirect: 'error',
    });
  }
  if (!response.ok) {
    throw new Error(`stock video answered ${response.status}`);
  }
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > MAX_STOCK_VIDEO_BYTES) {
    throw new Error('stock video is too large');
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length < 32 || buffer.length > MAX_STOCK_VIDEO_BYTES) {
    throw new Error('stock video is too large');
  }
  /** ISO BMFF / MP4 signature: ....ftyp */
  if (buffer.toString('ascii', 4, 8) !== 'ftyp') {
    throw new Error('stock video is not mp4');
  }
  return {
    buffer,
    type: 'video/mp4',
    credit: candidate.credit,
    burnCredit: candidate.burnCredit,
  };
}
