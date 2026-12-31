import { logger } from '@librechat/data-schemas';
import type { ClipStudioRoute, ClipStudioVoiceRecord } from '@librechat/data-schemas';
import type { TClipStudioVoicesConfig } from 'librechat-data-provider';
import type { StudioBuildDeps } from './types';
import { providerCodeOf, providerLogMetaOf, StudioProviderError } from './errors';
import { speakWithRecovery, selfhostedTimeoutMs } from './selfhosted';
import { resolveBaseVoice, routeBText } from './baseVoice';

export const sampleText = (config: TClipStudioVoicesConfig, lang: 'fa' | 'en'): string =>
  lang === 'fa' ? config.sampleTextFa : config.sampleTextEn;

const mimeOf = (format: 'mp3' | 'wav'): string => (format === 'wav' ? 'audio/wav' : 'audio/mpeg');

type RouteRun = (
  deps: StudioBuildDeps,
  config: TClipStudioVoicesConfig,
  voice: ClipStudioVoiceRecord,
) => Promise<{ audio: Buffer; format: 'mp3' | 'wav' }>;

/** Route A: clone the recording once (kept across retries), then speak the sample. */
const routeA: RouteRun = async (deps, config, voice) => {
  let voiceId = voice.routeA.elevenVoiceId;
  if (!voiceId) {
    const audio = await deps.store.read(voice.recording.fileName);
    voiceId = await deps.eleven.addVoice({
      name: voice.id,
      audio,
      mime: voice.recording.mime,
    });
    /** The clone must never be left without a record: undo it when the id cannot be stored */
    const stored = await deps.db
      .updateClipStudioVoice(voice.id, { routeA: { elevenVoiceId: voiceId } })
      .catch(() => null);
    if (!stored) {
      await deps.eleven.deleteVoice(voiceId).catch(() => undefined);
      throw new StudioProviderError('unavailable');
    }
  }
  return deps.eleven.speak({
    voiceId,
    text: sampleText(config, voice.lang),
    model: config.elevenlabs.model,
    stability: config.elevenlabs.stability,
    similarity: config.elevenlabs.similarity,
  });
};

/**
 * Route B: give the voices service the recording, then speak the sample with the voice's base
 * voice (its own choice, else by gender) from the same prepared text narration uses.
 */
const routeB: RouteRun = async (deps, config, voice) => {
  const audio = await deps.store.read(voice.recording.fileName);
  const timeoutMs = selfhostedTimeoutMs(config);
  await deps.selfhosted.buildReference({
    sha256: voice.recording.sha256,
    audio,
    mime: voice.recording.mime,
    timeoutMs,
  });
  return speakWithRecovery(deps, voice.recording, {
    text: routeBText(sampleText(config, voice.lang), voice.lang),
    lang: voice.lang,
    sha256: voice.recording.sha256,
    piperVoice: resolveBaseVoice(config, voice),
    timeoutMs,
  });
};

/**
 * Builds the routes of one voice and stores each route's listening sample. The routes are
 * independent: one failing leaves the other usable, and a failure is recorded as a stable code.
 * The samples are made at the platform's cost; no user is charged. Never throws for a provider
 * failure; resolves the voice as it is after the run (null when it was deleted meanwhile).
 */
export async function buildStudioVoice(
  deps: StudioBuildDeps,
  config: TClipStudioVoicesConfig,
  voice: ClipStudioVoiceRecord,
  routes: readonly ClipStudioRoute[] = ['a', 'b'],
  /** `claimed`: the caller already marked these routes as building */
  options: { claimed?: boolean } = {},
): Promise<ClipStudioVoiceRecord | null> {
  const runOne = async (route: ClipStudioRoute): Promise<void> => {
    if (!options.claimed && !(await deps.db.beginClipStudioVoiceRoute(voice.id, route))) {
      return;
    }
    const key = route === 'a' ? 'routeA' : 'routeB';
    try {
      /** A clone made by an earlier try is kept, so a retry does not clone twice */
      const current = (await deps.db.findClipStudioVoice(voice.id)) ?? voice;
      const made = await (route === 'a' ? routeA : routeB)(deps, config, current);
      await deps.db.setClipStudioVoiceSample(voice.id, route, {
        mime: mimeOf(made.format),
        base64: made.audio.toString('base64'),
      });
      await deps.db.updateClipStudioVoice(voice.id, {
        [key]: { state: 'ready', errorCode: null },
      });
    } catch (error) {
      const code = providerCodeOf(error);
      logger.warn(
        `[clip] studio voice build failed id=${voice.id} route=${route} failure=${code}${providerLogMetaOf(error)}`,
      );
      await deps.db.updateClipStudioVoice(voice.id, {
        [key]: { state: 'failed', errorCode: code },
      });
    }
  };
  await Promise.all(routes.map(runOne));
  const fresh = await deps.db.findClipStudioVoice(voice.id);
  if (!fresh) {
    return null;
  }
  const anyBuilding = fresh.routeA.state === 'building' || fresh.routeB.state === 'building';
  const anyReady = fresh.routeA.state === 'ready' || fresh.routeB.state === 'ready';
  const readyOrFailed = anyReady ? 'ready' : 'failed';
  const status = anyBuilding ? 'building' : readyOrFailed;
  return (await deps.db.updateClipStudioVoice(voice.id, { status })) ?? fresh;
}
