import type { FootageCandidate, FootageClient, FootageQuery, FootageResult } from './types';
import { NASA_LICENCE } from './licence';
import { footageHost } from './http';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

const https = (url: unknown): string | null => {
  if (typeof url !== 'string') {
    return null;
  }
  const upgraded = url.replace(/^http:\/\//i, 'https://');
  return footageHost(upgraded) ? upgraded : null;
};

const clean = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** Picks the smallest sensible rendition from an asset manifest (a list of URLs). */
function pickRendition(urls: string[], kind: 'photo' | 'video'): string | null {
  const order =
    kind === 'photo'
      ? [/~large\.jpe?g$/i, /~medium\.jpe?g$/i, /~small\.jpe?g$/i]
      : [/~mobile\.mp4$/i, /~medium\.mp4$/i, /~small\.mp4$/i];
  for (const pattern of order) {
    const found = urls.find((url) => pattern.test(url));
    const safe = found ? https(found) : null;
    if (safe) {
      return safe;
    }
  }
  return null;
}

/** Wording in an item that points at a rights holder other than NASA */
const THIRD_PARTY =
  /©|\bcopyright|all rights reserved|used (with|by) permission|courtesy of (?!nasa)|credit:?\s*(?!nasa)\w|getty|shutterstock|reuters|\bap photo|\bafp\b/i;

const hasThirdPartyRights = (data: Json): boolean =>
  [data.description, data.description_508, data.title, data.secondary_creator, data.photographer]
    .concat(Array.isArray(data.keywords) ? data.keywords : [])
    .some((value) => typeof value === 'string' && THIRD_PARTY.test(value));

/**
 * NASA Image and Video Library. NASA asks that the source is credited and that no endorsement is
 * implied; both go into the attribution text.
 */
export async function searchNasa(
  client: FootageClient,
  input: FootageQuery,
): Promise<FootageResult> {
  const url = new URL('https://images-api.nasa.gov/search');
  url.searchParams.set('q', input.query);
  url.searchParams.set('media_type', input.kind === 'video' ? 'video' : 'image');
  url.searchParams.set('page_size', String(Math.min(20, Math.max(input.count * 2, 6))));
  const response = await client.getJson(url.toString());
  if (!response.ok) {
    return response;
  }
  const items = (response.json as Json)?.collection?.items;
  if (!Array.isArray(items)) {
    return { ok: false, error: { code: 'bad_response' } };
  }
  const out: FootageCandidate[] = [];
  for (const item of items as Json[]) {
    if (out.length >= input.count) {
      break;
    }
    const data = Array.isArray(item?.data) ? item.data[0] : null;
    const id = clean(data?.nasa_id, 100);
    if (!data || !id || data.media_type !== (input.kind === 'video' ? 'video' : 'image')) {
      continue;
    }
    /** NASA's guidelines exempt items that carry someone else's copyright */
    if (hasThirdPartyRights(data)) {
      continue;
    }
    const manifestUrl = https(item.href);
    if (!manifestUrl) {
      continue;
    }
    const manifest = await client.getJson(manifestUrl);
    if (!manifest.ok || !Array.isArray(manifest.json)) {
      continue;
    }
    const downloadUrl = pickRendition(
      (manifest.json as unknown[]).filter((entry): entry is string => typeof entry === 'string'),
      input.kind,
    );
    if (!downloadUrl) {
      continue;
    }
    const link = Array.isArray(item.links)
      ? (item.links as Json[]).find((l) => l?.rel === 'preview')
      : null;
    const previewUrl = https(link?.href);
    const title = clean(data.title, 90) || 'NASA media';
    const who =
      clean(data.photographer, 50) || clean(data.secondary_creator, 50) || clean(data.center, 30);
    out.push({
      source: 'nasa',
      licence: NASA_LICENCE.label,
      attribution: `${title}. Source: NASA${who ? ` / ${who}` : ''}. NASA does not endorse this video.`,
      pageUrl: `https://images.nasa.gov/details/${encodeURIComponent(id)}`,
      ...(previewUrl ? { previewUrl } : {}),
      downloadUrl,
      kind: input.kind,
      burnCredit: NASA_LICENCE.burnCredit,
    });
  }
  return { ok: true, candidates: out };
}
