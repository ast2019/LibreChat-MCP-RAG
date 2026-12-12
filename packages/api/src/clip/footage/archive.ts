import type { FootageCandidate, FootageClient, FootageQuery, FootageResult } from './types';
import { allowedLicenceUrl } from './licence';
import { footageHost } from './http';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,100}$/;
const COLLECTION = /^[A-Za-z0-9_.-]{1,80}$/;
const DEFAULT_MAX_VIDEO_BYTES = 25 * 1024 * 1024;

const clean = (value: unknown, max: number): string => {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === 'string' ? one.replace(/\s+/g, ' ').trim().slice(0, max) : '';
};

const asList = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string');

/**
 * Internet Archive video, only from the whitelisted collections (an empty list means off). An item
 * is used when its own licence URL is CC0, public domain, CC BY or CC BY-SA and its metadata shows a
 * whitelisted collection and a small MP4.
 */
export async function searchArchive(
  client: FootageClient,
  input: FootageQuery,
): Promise<FootageResult> {
  const collections = (input.collections ?? []).filter((id) => COLLECTION.test(id));
  if (collections.length === 0 || input.kind !== 'video') {
    return { ok: true, candidates: [] };
  }
  const words = input.query
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!words) {
    return { ok: true, candidates: [] };
  }
  const q = `collection:(${collections.join(' OR ')}) AND mediatype:movies AND (${words})`;
  const url = new URL('https://archive.org/advancedsearch.php');
  url.searchParams.set('q', q);
  for (const field of ['identifier', 'title', 'creator', 'licenseurl']) {
    url.searchParams.append('fl[]', field);
  }
  url.searchParams.set('rows', String(Math.min(30, Math.max(input.count * 3, 6))));
  url.searchParams.set('output', 'json');
  const response = await client.getJson(url.toString());
  if (!response.ok) {
    return response;
  }
  const docs = (response.json as Json)?.response?.docs;
  if (!Array.isArray(docs)) {
    return { ok: false, error: { code: 'bad_response' } };
  }
  const out: FootageCandidate[] = [];
  for (const doc of docs as Json[]) {
    if (out.length >= input.count) {
      break;
    }
    const id = clean(doc?.identifier, 120);
    const licence = allowedLicenceUrl(clean(doc?.licenseurl, 300));
    if (!ID.test(id) || !licence) {
      continue;
    }
    const meta = await client.getJson(`https://archive.org/metadata/${encodeURIComponent(id)}`);
    if (!meta.ok) {
      continue;
    }
    const body = meta.json as Json;
    const itemCollections = asList(body?.metadata?.collection);
    const itemLicence = allowedLicenceUrl(clean(body?.metadata?.licenseurl, 300));
    if (!itemLicence || !itemCollections.some((c) => collections.includes(c))) {
      continue;
    }
    const files = Array.isArray(body?.files) ? (body.files as Json[]) : [];
    const mp4 = files
      .filter(
        (file) =>
          typeof file?.name === 'string' &&
          /\.mp4$/i.test(file.name) &&
          !file.name.includes('/') &&
          Number(file.size) > 0 &&
          Number(file.size) <= (input.maxVideoBytes ?? DEFAULT_MAX_VIDEO_BYTES),
      )
      .sort((a, b) => Number(b.size) - Number(a.size))[0];
    if (!mp4) {
      continue;
    }
    const downloadUrl = `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(mp4.name)}`;
    const previewUrl = `https://archive.org/services/img/${encodeURIComponent(id)}`;
    const title = clean(doc?.title, 90) || id;
    const creator = clean(doc?.creator, 60);
    const length = Number(mp4.length);
    out.push({
      source: 'archive',
      licence: itemLicence.label,
      attribution: `${title}${creator ? ` by ${creator}` : ''}, ${itemLicence.label} (Internet Archive)`,
      pageUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
      ...(footageHost(previewUrl) ? { previewUrl } : {}),
      downloadUrl,
      kind: 'video',
      ...(length > 0 ? { durationSec: Math.round(length) } : {}),
      burnCredit: itemLicence.burnCredit,
    });
  }
  return { ok: true, candidates: out };
}
