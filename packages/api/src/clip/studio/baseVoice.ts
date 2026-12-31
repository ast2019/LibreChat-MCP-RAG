import { STUDIO_BASE_VOICES, STUDIO_FEMALE_BASE_VOICES } from 'librechat-data-provider';
import type { TClipStudioVoicesConfig, TStudioBaseVoice } from 'librechat-data-provider';
import type { ClipStudioVoiceRecord } from '@librechat/data-schemas';
import { prepareNarrationText } from '../tts/optimize';

const isBaseVoice = (value: unknown): value is TStudioBaseVoice =>
  typeof value === 'string' && (STUDIO_BASE_VOICES as readonly string[]).includes(value);

/**
 * The Persian base voice route B converts for a studio voice: the voice's own choice, else the
 * one configured for its gender (`selfhosted.baseVoiceByGender`), else `selfhosted.piperVoice`.
 */
export function resolveBaseVoice(
  config: TClipStudioVoicesConfig,
  voice: Pick<ClipStudioVoiceRecord, 'gender' | 'baseVoice'>,
): TStudioBaseVoice {
  if (isBaseVoice(voice.baseVoice)) {
    return voice.baseVoice;
  }
  const byGender = config.selfhosted.baseVoiceByGender?.[voice.gender];
  return isBaseVoice(byGender) ? byGender : config.selfhosted.piperVoice;
}

/** A female recording converted from a male base voice (no licence-clear female one exists). */
export const convertsFromAnotherGender = (
  voice: Pick<ClipStudioVoiceRecord, 'gender'>,
  base: TStudioBaseVoice,
): boolean => voice.gender === 'female' && !STUDIO_FEMALE_BASE_VOICES.includes(base);

/**
 * The text route B speaks. The base voice reads through espeak's Persian rules, which spell
 * digits and dates badly, so the same preparation as the other Persian voices runs first
 * (numbers, dates, times and tracking codes in words, half-spaces). Other languages pass as is.
 */
export const routeBText = (text: string, lang: 'fa' | 'en'): string =>
  lang === 'fa' ? prepareNarrationText(text, 'optimized') : text;
