import type { FootageCandidate, FootageClient, FootageQuery, FootageResult } from './types';
import { allowedLicenceName } from './licence';
import { footageHost } from './http';

// Commons answers are loosely shaped; every field is checked before use.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

const PHOTO_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

const text = (value: unknown, max: number): string => {
  if (typeof value !== 'string') {
    return '';
  }
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
};

const commonsPage = (url: unknown): url is string => {
  try {
    const parsed = new URL(String(url));
    return parsed.protocol === 'https:' && parsed.hostname === 'commons.wikimedia.org';
  } catch {
    return false;
  }
};

/** Wikimedia Commons: files whose reported licence is CC0, public domain, CC BY or CC BY-SA. */
export async function searchWikimedia(
  client: FootageClient,
  input: FootageQuery,
): Promise<FootageResult> {
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  const params: Record<string, string> = {
    action: 'query',
    format: 'json',
    formatversion: '2',
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch: `${input.query.replace(/[^\p{L}\p{N}\s-]/gu, ' ').trim()} filetype:${
      input.kind === 'video' ? 'video' : 'bitmap'
    }`,
    gsrlimit: String(Math.min(50, Math.max(input.count * 4, 10))),
    prop: 'imageinfo',
    iiprop: 'url|mime|size|extmetadata',
    iiextmetadatafilter: 'LicenseShortName|Artist|ObjectName',
    iiurlwidth: '1280',
  };
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  const response = await client.getJson(url.toString());
  if (!response.ok) {
    return response;
  }
  const pages = (response.json as Json)?.query?.pages;
  if (!Array.isArray(pages)) {
    /** An empty search has no `query` at all */
    return (response.json as Json)?.query == null && (response.json as Json)?.batchcomplete != null
      ? { ok: true, candidates: [] }
      : { ok: false, error: { code: 'bad_response' } };
  }
  const sorted = [...(pages as Json[])].sort((a, b) => (a?.index ?? 0) - (b?.index ?? 0));
  const out: FootageCandidate[] = [];
  for (const page of sorted) {
    if (out.length >= input.count) {
      break;
    }
    const info = Array.isArray(page?.imageinfo) ? page.imageinfo[0] : null;
    if (!info) {
      continue;
    }
    const meta = info.extmetadata ?? {};
    const licence = allowedLicenceName(meta.LicenseShortName?.value);
    if (!licence) {
      continue;
    }
    const mime = String(info.mime ?? '');
    const kind = input.kind;
    if (kind === 'photo' ? !PHOTO_MIME.has(mime) : mime !== 'video/mp4') {
      continue;
    }
    const downloadUrl = kind === 'photo' ? (info.thumburl ?? info.url) : info.url;
    if (!footageHost(downloadUrl)) {
      continue;
    }
    const smaller =
      typeof info.thumburl === 'string' ? info.thumburl.replace(/\/\d+px-/, '/480px-') : undefined;
    const previewUrl = [smaller, info.thumburl].find((candidate) => footageHost(candidate));
    const title =
      text(meta.ObjectName?.value, 90) ||
      text(
        String(page.title ?? '')
          .replace(/^File:/, '')
          .replace(/\.[A-Za-z0-9]+$/, ''),
        90,
      ) ||
      'File';
    const artist = text(meta.Artist?.value, 80);
    const attribution = artist
      ? `${title} by ${artist}, ${licence.label} (Wikimedia Commons)`
      : `${title}, ${licence.label} (Wikimedia Commons)`;
    out.push({
      source: 'wikimedia',
      licence: licence.label,
      attribution,
      ...(commonsPage(info.descriptionurl) ? { pageUrl: info.descriptionurl } : {}),
      ...(previewUrl ? { previewUrl } : {}),
      downloadUrl,
      kind,
      ...(kind === 'video' && Number(info.duration) > 0
        ? { durationSec: Number(info.duration) }
        : {}),
      burnCredit: licence.burnCredit,
    });
  }
  return { ok: true, candidates: out };
}
