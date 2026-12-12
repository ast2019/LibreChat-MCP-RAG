import { logger } from '@librechat/data-schemas';
import type { TClipToolsConfig, TClipVoice } from 'librechat-data-provider';
import type { ClipStudioVoiceRecord } from '@librechat/data-schemas';

/**
 * The published studio voices as catalogue entries, merged AFTER the yaml voices. A yaml id is
 * never replaced. With the lever off, or nothing published, the config comes back unchanged.
 */
export function mergeStudioVoices(
  config: TClipToolsConfig,
  published: readonly ClipStudioVoiceRecord[],
): TClipToolsConfig {
  if (!config.studioVoices.enabled || published.length === 0) {
    return config;
  }
  const taken = new Set(config.voices.map((entry) => entry.id));
  const added: TClipVoice[] = [];
  for (const voice of published) {
    if (!voice.published || !voice.chosenRoute || taken.has(voice.id)) {
      continue;
    }
    const route = voice.chosenRoute;
    if ((route === 'a' ? voice.routeA.state : voice.routeB.state) !== 'ready') {
      continue;
    }
    taken.add(voice.id);
    added.push({
      id: voice.id,
      label: voice.label,
      lang: voice.lang,
      provider: route === 'a' ? 'elevenlabs' : 'selfhosted',
      voice: voice.id,
      gender: voice.gender,
      ...(voice.tone ? { tone: voice.tone } : {}),
      ...(voice.age ? { age: voice.age } : {}),
      revision: `${route}${voice.recording.sha256.slice(0, 16)}`,
      estimateUsdPerKChar: (route === 'a'
        ? config.studioVoices.elevenlabs
        : config.studioVoices.selfhosted
      ).estimateUsdPerKChar,
    });
  }
  return added.length ? { ...config, voices: [...config.voices, ...added] } : config;
}

export interface StudioCatalog {
  /** The published voices; the last good list (or none) when the database fails */
  list: () => Promise<readonly ClipStudioVoiceRecord[]>;
  /** Drops the cache, after a publish, unpublish, choice, rebuild or delete in this process */
  invalidate: () => void;
}

/** A short cache so a wizard request does not read the database for every call. */
export function createStudioCatalog(deps: {
  listPublished: () => Promise<ClipStudioVoiceRecord[]>;
  ttlMs?: number;
  now?: () => number;
}): StudioCatalog {
  const ttl = deps.ttlMs ?? 15_000;
  const now = deps.now ?? (() => Date.now());
  let cached: { at: number; voices: readonly ClipStudioVoiceRecord[] } | null = null;
  return {
    async list() {
      if (cached && now() - cached.at < ttl) {
        return cached.voices;
      }
      try {
        const voices = await deps.listPublished();
        cached = { at: now(), voices };
        return voices;
      } catch {
        logger.error('[clip] studio voice catalogue read failed');
        return cached?.voices ?? [];
      }
    },
    invalidate() {
      cached = null;
    },
  };
}
