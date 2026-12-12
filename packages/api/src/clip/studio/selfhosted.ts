import type { StudioProviderCode } from './errors';
import type { StudioFetch } from './errors';
import type { StudioStore } from './store';
import { StudioProviderError, call } from './errors';

export interface SelfhostedClient {
  /** Gives the voices service the recording; it keeps the speaker reference under its hash. */
  buildReference: (input: { sha256: string; audio: Buffer; mime: string }) => Promise<void>;
  deleteReference: (sha256: string) => Promise<void>;
  speak: (input: {
    text: string;
    lang: 'fa' | 'en';
    sha256: string;
    piperVoice: string;
  }) => Promise<{ audio: Buffer; format: 'mp3' | 'wav' }>;
}

export interface SelfhostedTarget {
  url: string;
  token: string;
}

/** The voices service from the environment (VOICES_SERVICE_URL and VOICES_SERVICE_TOKEN). */
export function getVoicesServiceTarget(
  env: Record<string, string | undefined> = process.env,
): SelfhostedTarget | null {
  const url = env.VOICES_SERVICE_URL?.trim().replace(/\/+$/, '');
  const token = env.VOICES_SERVICE_TOKEN?.trim();
  if (!url || !/^https?:\/\//.test(url) || !token || token.length < 32) {
    return null;
  }
  return { url, token };
}

const HASH = /^[a-f0-9]{64}$/;

/** The service's own error codes that the status alone does not tell apart. */
async function serviceCode(response: Response): Promise<StudioProviderCode | undefined> {
  const body = (await response.json()) as { error?: { code?: unknown } } | null;
  const code = body?.error?.code;
  return code === 'reference_missing' || code === 'unsupported_lang' ? code : undefined;
}

/**
 * Speaks through the voices service. The service keeps speaker references in memory, so after a
 * restart it answers `reference_missing`: the stored recording is uploaded again once and the
 * line is retried once. Any other failure, or a second `reference_missing`, is passed on.
 */
export async function speakWithRecovery(
  deps: { selfhosted: SelfhostedClient; store: StudioStore },
  recording: { fileName: string; sha256: string; mime: string },
  input: Parameters<SelfhostedClient['speak']>[0],
): ReturnType<SelfhostedClient['speak']> {
  try {
    return await deps.selfhosted.speak(input);
  } catch (error) {
    if (!(error instanceof StudioProviderError && error.code === 'reference_missing')) {
      throw error;
    }
  }
  const audio = await deps.store.read(recording.fileName);
  await deps.selfhosted.buildReference({
    sha256: recording.sha256,
    audio,
    mime: recording.mime,
  });
  return deps.selfhosted.speak(input);
}

/**
 * Route B: the voices service (a Persian base voice plus a tone-colour converter, CPU only, in
 * its own containers). Same style as the render worker clients: bearer token, coded failures.
 */
export function createSelfhostedClient(deps: {
  target: SelfhostedTarget | null;
  fetch?: StudioFetch;
  timeoutMs?: number;
}): SelfhostedClient {
  const fetchImpl: StudioFetch = deps.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = deps.timeoutMs ?? 120_000;
  const target = (): SelfhostedTarget => {
    if (!deps.target) {
      throw new StudioProviderError('unconfigured');
    }
    return deps.target;
  };
  const auth = (): Record<string, string> => ({ Authorization: `Bearer ${target().token}` });
  const hashed = (sha256: string): string => {
    if (!HASH.test(sha256)) {
      throw new StudioProviderError('rejected');
    }
    return sha256;
  };
  return {
    async buildReference({ sha256, audio, mime }) {
      await call(
        fetchImpl,
        `${target().url}/v1/reference/${hashed(sha256)}`,
        {
          method: 'PUT',
          headers: { ...auth(), 'Content-Type': mime },
          body: new Uint8Array(audio),
        },
        timeoutMs,
      );
    },

    async deleteReference(sha256) {
      try {
        await call(
          fetchImpl,
          `${target().url}/v1/reference/${hashed(sha256)}`,
          { method: 'DELETE', headers: auth() },
          timeoutMs,
        );
      } catch (error) {
        if (!(error instanceof StudioProviderError && error.code === 'not_found')) {
          throw error;
        }
      }
    },

    async speak({ text, lang, sha256, piperVoice }) {
      const response = await call(
        fetchImpl,
        `${target().url}/v1/speak`,
        {
          method: 'POST',
          headers: { ...auth(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, lang, reference: hashed(sha256), voice: piperVoice }),
        },
        timeoutMs,
        serviceCode,
      );
      const audio = Buffer.from(await response.arrayBuffer());
      const type = response.headers.get('content-type') ?? '';
      if (audio.length === 0 || !/audio\/(wav|x-wav|wave|mpeg|mp3)/.test(type)) {
        throw new StudioProviderError('bad_response');
      }
      return { audio, format: /mpeg|mp3/.test(type) ? 'mp3' : 'wav' };
    },
  };
}
