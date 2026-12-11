import type { FootageClient, FootageClientOptions, FootageJson } from './types';

/** Last call time per host, so separate searches also keep the low request rate. */
const lastCall = new Map<string, number>();

/** Every footage source is HTTPS only. */
export function footageHost(url: unknown): url is string {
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
      host === 'upload.wikimedia.org' ||
      host === 'thumb.wikimedia.org' ||
      host === 'images-assets.nasa.gov' ||
      host === 'archive.org' ||
      host.endsWith('.archive.org')
    );
  } catch {
    return false;
  }
}

/** Which source's hosts a URL belongs to; a redirect may stay in its family but not cross to another. */
export function footageFamily(url: unknown): 'wikimedia' | 'nasa' | 'archive' | null {
  if (!footageHost(url)) {
    return null;
  }
  const host = new URL(url).hostname;
  if (host.endsWith('wikimedia.org')) {
    return 'wikimedia';
  }
  return host === 'images-assets.nasa.gov' ? 'nasa' : 'archive';
}

export function createFootageClient(options: FootageClientOptions): FootageClient {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const interval = options.minIntervalMs ?? 300;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const contact = options.contact?.trim();
  const userAgent = `HiveGPT/1.0 (+https://hivelink.co${contact ? `; ${contact}` : ''}) clip-footage`;

  return {
    async getJson(url: string): Promise<FootageJson> {
      let host = '';
      try {
        host = new URL(url).hostname;
      } catch {
        return { ok: false, error: { code: 'bad_response' } };
      }
      const wait = (lastCall.get(host) ?? 0) + interval - now();
      lastCall.set(host, now() + Math.max(0, wait));
      if (wait > 0) {
        await sleep(wait);
      }
      try {
        const response = await options.doFetch(url, {
          headers: { 'User-Agent': userAgent, Accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) {
          return { ok: false, error: { code: 'http', status: response.status } };
        }
        try {
          return { ok: true, json: await response.json() };
        } catch {
          return { ok: false, error: { code: 'bad_response' } };
        }
      } catch (error) {
        const name = (error as { name?: string } | null)?.name;
        const code = name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network';
        return { ok: false, error: { code } };
      }
    },
  };
}
