import type { TClipStudioVoicesConfig } from 'librechat-data-provider';
import type { StudioClients, StudioDb } from './types';
import type { StudioStore } from './store';
import { speakWithRecovery, selfhostedTimeoutMs } from './selfhosted';
import { resolveBaseVoice } from './baseVoice';
import { StudioProviderError } from './errors';

export interface StudioSpeakInput {
  /** The catalogue id of the studio voice */
  voice: string;
  provider: 'elevenlabs' | 'selfhosted';
  text: string;
  lang: 'fa' | 'en';
}

export type StudioSpeaker = (
  config: TClipStudioVoicesConfig,
  input: StudioSpeakInput,
) => Promise<{ audio: Buffer; format: 'mp3' | 'wav' }>;

/**
 * Speaks a line in a published studio voice. The voice is looked up again at call time: it must
 * still be published, on the same route the catalogue entry named, and ready. A recording that
 * was unpublished or deleted stops speaking even in a job that started earlier.
 */
export function createStudioSpeaker(
  deps: StudioClients & { db: StudioDb; store: StudioStore },
): StudioSpeaker {
  return async (config, input) => {
    const voice = await deps.db.findClipStudioVoice(input.voice);
    const route = input.provider === 'elevenlabs' ? 'a' : 'b';
    if (!voice || !voice.published || voice.chosenRoute !== route) {
      throw new StudioProviderError('not_found');
    }
    if (route === 'a') {
      if (!voice.routeA.elevenVoiceId || voice.routeA.state !== 'ready') {
        throw new StudioProviderError('not_found');
      }
      return deps.eleven.speak({
        voiceId: voice.routeA.elevenVoiceId,
        text: input.text,
        model: config.elevenlabs.model,
        stability: config.elevenlabs.stability,
        similarity: config.elevenlabs.similarity,
      });
    }
    if (voice.routeB.state !== 'ready') {
      throw new StudioProviderError('not_found');
    }
    /** The text arrives prepared (numbers in words) from narration; see `routeBText` */
    return speakWithRecovery(deps, voice.recording, {
      text: input.text,
      lang: input.lang,
      sha256: voice.recording.sha256,
      piperVoice: resolveBaseVoice(config, voice),
      timeoutMs: selfhostedTimeoutMs(config),
    });
  };
}
