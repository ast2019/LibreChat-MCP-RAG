import type { StudioFetch } from './errors';
import { StudioProviderError, call } from './errors';

const BASE = 'https://api.elevenlabs.io';

export interface ElevenLabsClient {
  /** Clones the recording into a voice and returns the provider's voice id. */
  addVoice: (input: { name: string; audio: Buffer; mime: string }) => Promise<string>;
  deleteVoice: (voiceId: string) => Promise<void>;
  speak: (input: {
    voiceId: string;
    text: string;
    model: string;
    stability: number;
    similarity: number;
  }) => Promise<{ audio: Buffer; format: 'mp3' }>;
}

export interface ElevenLabsDeps {
  /** `ELEVENLABS_API_KEY`; the client answers `unconfigured` without it */
  apiKey?: string;
  fetch?: StudioFetch;
  timeoutMs?: number;
  baseUrl?: string;
}

/**
 * Route A. The key is sent in a header and never logged or returned; failures carry a stable
 * code, never the provider's text.
 */
export function createElevenLabsClient(deps: ElevenLabsDeps): ElevenLabsClient {
  const fetchImpl: StudioFetch = deps.fetch ?? ((url, init) => fetch(url, init));
  const base = (deps.baseUrl ?? BASE).replace(/\/+$/, '');
  const timeoutMs = deps.timeoutMs ?? 120_000;
  const key = (): string => {
    const apiKey = deps.apiKey?.trim();
    if (!apiKey) {
      throw new StudioProviderError('unconfigured');
    }
    return apiKey;
  };
  return {
    async addVoice({ name, audio, mime }) {
      const form = new FormData();
      form.append('name', name);
      form.append('files', new Blob([new Uint8Array(audio)], { type: mime }), 'recording');
      const response = await call(
        fetchImpl,
        `${base}/v1/voices/add`,
        { method: 'POST', headers: { 'xi-api-key': key() }, body: form },
        timeoutMs,
      );
      const body = (await response.json().catch(() => null)) as { voice_id?: unknown } | null;
      if (typeof body?.voice_id !== 'string' || !/^[A-Za-z0-9]{6,64}$/.test(body.voice_id)) {
        throw new StudioProviderError('bad_response');
      }
      return body.voice_id;
    },

    async deleteVoice(voiceId) {
      try {
        await call(
          fetchImpl,
          `${base}/v1/voices/${encodeURIComponent(voiceId)}`,
          { method: 'DELETE', headers: { 'xi-api-key': key() } },
          timeoutMs,
        );
      } catch (error) {
        /** A voice that is already gone is deleted */
        if (error instanceof StudioProviderError && error.code === 'not_found') {
          return;
        }
        throw error;
      }
    },

    async speak({ voiceId, text, model, stability, similarity }) {
      const response = await call(
        fetchImpl,
        `${base}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
        {
          method: 'POST',
          headers: {
            'xi-api-key': key(),
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg',
          },
          body: JSON.stringify({
            text,
            model_id: model,
            voice_settings: { stability, similarity_boost: similarity },
          }),
        },
        timeoutMs,
      );
      const audio = Buffer.from(await response.arrayBuffer());
      if (audio.length === 0) {
        throw new StudioProviderError('bad_response');
      }
      return { audio, format: 'mp3' };
    },
  };
}
