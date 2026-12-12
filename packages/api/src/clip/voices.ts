import { STUDIO_VOICE_ID } from 'librechat-data-provider';
import type { TClipToolsConfig, TClipVoice } from 'librechat-data-provider';
import { getTtsModel, resolveTtsSelection, usesPersianTts } from './tts/registry';
import { STUDIO_LEDGER_MODEL } from './studio/types';
import { findClipTone, toneChoice } from './tones';
import { isTtsError } from './tts/errors';

/** The voice the worker picks itself for a language (deploy/remotion/src/tts.mjs). */
const WORKER_DEFAULTS: Record<'fa' | 'en', string> = {
  fa: 'fa-IR-DilaraNeural',
  en: 'en-US-JennyNeural',
};

/** A raw Edge voice name, accepted without a catalogue entry as before. */
const EDGE_NAME = /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z]+Neural$/;

/** A narration voice made by a billed provider in the API, one file per scene. */
export interface ClipOpenRouterVoice {
  provider: 'openrouter';
  voice: string;
  model: string;
  /** `media.speech.format` when unset; `wav` only for the Persian TTS models */
  format?: 'mp3' | 'wav' | 'pcm';
  /** Persian TTS models: reading role, performance preset and text mode of the catalogue entry */
  personaId?: string;
  stylePreset?: string;
  textMode?: 'original' | 'optimized';
  /** The narration tone chosen apart from the voice: its id, Gemini instruction and ElevenLabs tag */
  toneId?: string;
  toneInstruction?: string;
  toneTag?: string;
  /** USD per 1000 characters, `media.speech.estimateUsd` per call when unset */
  estimateUsdPerKChar?: number;
}

/**
 * A studio voice (the owner's recording, built in the back office). `voice` is its catalogue id;
 * the speaker looks the voice up again when it speaks. `model` is the neutral ledger name.
 */
export interface ClipStudioVoice {
  provider: 'elevenlabs' | 'selfhosted';
  voice: string;
  model: typeof STUDIO_LEDGER_MODEL;
  lang: 'fa' | 'en';
  /** Route and recording hash: a changed recording or route makes a new sample */
  revision?: string;
  estimateUsdPerKChar?: number;
}

/** A narration voice made by a billed provider, one file per scene. */
export type ClipPaidVoice = ClipOpenRouterVoice | ClipStudioVoice;

export type ClipVoiceChoice = { provider: 'edge'; voice?: string } | ClipPaidVoice;

/**
 * A clear reason when a catalogue entry asks for something its model does not support, else
 * undefined. Persian TTS models are checked as a whole (voice, persona, preset, format); other
 * models cannot take the Persian TTS options, and nothing is dropped silently.
 */
export function voiceEntryProblem(entry: TClipVoice): string | undefined {
  if (entry.provider === 'elevenlabs' || entry.provider === 'selfhosted') {
    return STUDIO_VOICE_ID.test(entry.id) && entry.voice === entry.id
      ? undefined
      : `voice ${entry.id}: studio providers are for studio voices only`;
  }
  if (entry.provider !== 'openrouter') {
    return undefined;
  }
  if (!getTtsModel(entry.model)) {
    return entry.personaId || entry.stylePreset || entry.textMode || entry.format === 'wav'
      ? `voice ${entry.id}: persona, style, text mode and wav apply only to the Persian TTS models`
      : undefined;
  }
  if (!usesPersianTts(entry)) {
    return undefined;
  }
  try {
    resolveTtsSelection({
      modelId: entry.model ?? '',
      voiceId: entry.voice,
      personaId: entry.personaId,
      stylePreset: entry.stylePreset,
      format: entry.format,
    });
    return undefined;
  } catch (error) {
    return `voice ${entry.id}: ${isTtsError(error) ? error.message : 'unsupported selection'}`;
  }
}

export const clipVoiceIds = (config: Pick<TClipToolsConfig, 'voices'>): string[] =>
  config.voices.map((entry) => entry.id);

function choiceOf(entry: TClipVoice, explicit: boolean): ClipVoiceChoice {
  if (entry.provider === 'openrouter') {
    return {
      provider: 'openrouter',
      voice: entry.voice,
      model: entry.model ?? '',
      ...(entry.format ? { format: entry.format } : {}),
      ...(entry.estimateUsdPerKChar != null
        ? { estimateUsdPerKChar: entry.estimateUsdPerKChar }
        : {}),
      ...(entry.personaId ? { personaId: entry.personaId } : {}),
      ...(entry.stylePreset ? { stylePreset: entry.stylePreset } : {}),
      ...(entry.textMode ? { textMode: entry.textMode } : {}),
    };
  }
  if (entry.provider === 'elevenlabs' || entry.provider === 'selfhosted') {
    return {
      provider: entry.provider,
      voice: entry.voice,
      model: STUDIO_LEDGER_MODEL,
      lang: entry.lang,
      ...(entry.revision ? { revision: entry.revision } : {}),
      ...(entry.estimateUsdPerKChar != null
        ? { estimateUsdPerKChar: entry.estimateUsdPerKChar }
        : {}),
    };
  }
  /** The worker's own default is not sent, so a deployment without `voices` sends what it always did. */
  return !explicit && entry.voice === WORKER_DEFAULTS[entry.lang]
    ? { provider: 'edge' }
    : { provider: 'edge', voice: entry.voice };
}

/**
 * Resolves `audio.voice` against the catalogue. An id picks its entry; no id picks the first
 * entry of the clip's language; a bare Edge voice name still works. Returns an error text
 * naming the valid ids otherwise.
 */
export function resolveClipVoice(
  config: Pick<TClipToolsConfig, 'voices'> & Partial<Pick<TClipToolsConfig, 'tones'>>,
  voice: string | undefined,
  lang: 'fa' | 'en',
  toneId?: string,
): { ok: true; choice: ClipVoiceChoice } | { ok: false; error: string } {
  const base = resolveVoiceOnly(config, voice, lang);
  if (!toneId || !base.ok) {
    return base;
  }
  const tone = findClipTone(config, toneId);
  if (!tone) {
    return {
      ok: false,
      error: `tone must be one of: ${(config.tones ?? []).map((item) => item.id).join(', ')}`,
    };
  }
  /** A free Edge voice has no style control: the tone only changes the length estimate there */
  return base.choice.provider === 'openrouter'
    ? { ok: true, choice: { ...base.choice, ...toneChoice(tone) } }
    : base;
}

function resolveVoiceOnly(
  config: Pick<TClipToolsConfig, 'voices'>,
  voice: string | undefined,
  lang: 'fa' | 'en',
): { ok: true; choice: ClipVoiceChoice } | { ok: false; error: string } {
  if (!voice) {
    const first = config.voices.find((entry) => entry.lang === lang);
    const problem = first ? voiceEntryProblem(first) : undefined;
    if (problem) {
      return { ok: false, error: problem };
    }
    return { ok: true, choice: first ? choiceOf(first, false) : { provider: 'edge' } };
  }
  const entry = config.voices.find((item) => item.id === voice);
  if (entry) {
    const problem = voiceEntryProblem(entry);
    return problem ? { ok: false, error: problem } : { ok: true, choice: choiceOf(entry, true) };
  }
  if (EDGE_NAME.test(voice)) {
    return { ok: true, choice: { provider: 'edge', voice } };
  }
  return { ok: false, error: `must be one of the voice ids: ${clipVoiceIds(config).join(', ')}` };
}

/** One line per voice for the tool context: id, label, language, provider. */
export function describeClipVoices(config: Pick<TClipToolsConfig, 'voices'>): string {
  return config.voices
    .map(
      (entry) =>
        `${entry.id} (${entry.label}, ${entry.lang}${entry.provider !== 'edge' ? ', charged' : ''})`,
    )
    .join('; ');
}
