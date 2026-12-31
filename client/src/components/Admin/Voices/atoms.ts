import { atom } from 'jotai';
import type { TStudioVoiceMeta } from 'librechat-data-provider';

/** The upload form's fields, kept while the admin moves between tabs. The file itself is not stored. */
export type VoiceDraft = {
  label: string;
  lang: TStudioVoiceMeta['lang'];
  gender: TStudioVoiceMeta['gender'];
  tone: string;
  age: string;
  /** Route B's base voice; empty = by gender */
  baseVoice: string;
};

export const EMPTY_VOICE_DRAFT: VoiceDraft = {
  label: '',
  lang: 'fa',
  gender: 'female',
  tone: '',
  age: '',
  baseVoice: '',
};

export const voiceDraftAtom = atom<VoiceDraft>(EMPTY_VOICE_DRAFT);

/** The voice whose card is open for editing metadata, or null. */
export const editingVoiceIdAtom = atom<string | null>(null);
