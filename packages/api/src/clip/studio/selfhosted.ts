import type { TStudioVoicesServiceHealth } from 'librechat-data-provider';
import type { StudioProviderCode } from './errors';
import type { StudioFetch } from './errors';
import type { StudioStore } from './store';
import { StudioProviderError, call, providerCodeOf } from './errors';

export interface SelfhostedClient {
  /** Gives the voices service the recording; it keeps the speaker reference under its hash. */
  buildReference: (input: {
    sha256: string;
    audio: Buffer;
    mime: string;
    /** `clipTools.studioVoices.selfhosted.timeoutSec` in ms; the client default when absent */
    timeoutMs?: number;
  }) => Promise<void>;
  deleteReference: (sha256: string) => Promise<void>;
  speak: (input: {
    text: string;
    lang: 'fa' | 'en';
    sha256: string;
    piperVoice: string;
    timeoutMs?: number;
  }) => Promise<{ audio: Buffer; format: 'mp3' | 'wav' }>;
  /** `GET /health?deep=1`: versions, checkpoint and base voice service; never throws */
  health: () => Promise<TStudioVoicesServiceHealth>;
}

/** The call budget of `clipTools.studioVoices.selfhosted.timeoutSec`, in ms. */
export const selfhostedTimeoutMs = (config: { selfhosted: { timeoutSec: number } }): number =>
  config.selfhosted.timeoutSec * 1000;

const HEALTH_TIMEOUT_MS = 10_000;
const VERSION = /^[0-9A-Za-z.+_-]{1,40}$/;
const version = (value: unknown): string | null =>
  typeof value === 'string' && VERSION.test(value) ? value : null;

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
    timeoutMs: input.timeoutMs,
  });
  return deps.selfhosted.speak(input);
}

/**
 * Route B: the voices service (a Persian base voice plus a tone-colour converter, CPU only, in
 * its own containers). Same style as the render worker clients: bearer token, coded failures.
 * Each call carries its budget (`timeoutMs`, from `selfhosted.timeoutSec`) and sends it as
 * `X-Request-Timeout-Ms`, so the service cuts its queue wait to half of it and answers
 * `queue_timeout` before this side gives up.
 */
export function createSelfhostedClient(deps: {
  target: SelfhostedTarget | null;
  fetch?: StudioFetch;
  timeoutMs?: number;
}): SelfhostedClient {
  const fetchImpl: StudioFetch = deps.fetch ?? ((url, init) => fetch(url, init));
  const defaultTimeoutMs = deps.timeoutMs ?? 120_000;
  const budget = (ms?: number): number =>
    ms != null && Number.isFinite(ms) && ms > 0 ? ms : defaultTimeoutMs;
  const deadline = (ms: number): Record<string, string> => ({
    'X-Request-Timeout-Ms': String(Math.round(ms)),
  });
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
    async buildReference({ sha256, audio, mime, timeoutMs }) {
      const ms = budget(timeoutMs);
      await call(
        fetchImpl,
        `${target().url}/v1/reference/${hashed(sha256)}`,
        {
          method: 'PUT',
          headers: { ...auth(), ...deadline(ms), 'Content-Type': mime },
          body: new Uint8Array(audio),
        },
        ms,
      );
    },

    async deleteReference(sha256) {
      try {
        await call(
          fetchImpl,
          `${target().url}/v1/reference/${hashed(sha256)}`,
          { method: 'DELETE', headers: auth() },
          defaultTimeoutMs,
        );
      } catch (error) {
        if (!(error instanceof StudioProviderError && error.code === 'not_found')) {
          throw error;
        }
      }
    },

    async speak({ text, lang, sha256, piperVoice, timeoutMs }) {
      const ms = budget(timeoutMs);
      const response = await call(
        fetchImpl,
        `${target().url}/v1/speak`,
        {
          method: 'POST',
          headers: { ...auth(), ...deadline(ms), 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, lang, reference: hashed(sha256), voice: piperVoice }),
        },
        ms,
        serviceCode,
      );
      const audio = Buffer.from(await response.arrayBuffer());
      const type = response.headers.get('content-type') ?? '';
      if (audio.length === 0 || !/audio\/(wav|x-wav|wave|mpeg|mp3)/.test(type)) {
        throw new StudioProviderError('bad_response');
      }
      return { audio, format: /mpeg|mp3/.test(type) ? 'mp3' : 'wav' };
    },

    async health() {
      if (!deps.target) {
        return { configured: false, reachable: false, ok: false, errorCode: 'unconfigured' };
      }
      try {
        const response = await call(
          fetchImpl,
          `${target().url}/health?deep=1`,
          { method: 'GET', headers: auth() },
          HEALTH_TIMEOUT_MS,
        );
        const body = ((await response.json().catch(() => null)) ?? {}) as Record<string, unknown>;
        const engine = (body.engine ?? {}) as Record<string, unknown>;
        const piper = (body.piper ?? {}) as Record<string, unknown>;
        const voices = Array.isArray(piper.voices)
          ? piper.voices.filter(
              (v): v is string => typeof v === 'string' && /^[a-z_]{1,30}$/.test(v),
            )
          : undefined;
        return {
          configured: true,
          reachable: true,
          ok: body.ok === true,
          engine: {
            torch: version(engine.torch),
            numpy: version(engine.numpy),
            librosa: version(engine.librosa),
            checkpoint: engine.checkpoint === true,
          },
          piper: { reachable: piper.reachable === true, ...(voices ? { voices } : {}) },
        };
      } catch (error) {
        return { configured: true, reachable: false, ok: false, errorCode: providerCodeOf(error) };
      }
    },
  };
}
