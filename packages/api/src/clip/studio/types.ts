import type { ClipStudioVoiceMethods } from '@librechat/data-schemas';
import type { ElevenLabsClient } from './elevenlabs';
import type { SelfhostedClient } from './selfhosted';
import type { StudioStore } from './store';

/** The database methods the studio voices use. */
export type StudioDb = Pick<
  ClipStudioVoiceMethods,
  | 'createClipStudioVoice'
  | 'listClipStudioVoices'
  | 'listPublishedClipStudioVoices'
  | 'countClipStudioVoices'
  | 'findClipStudioVoice'
  | 'updateClipStudioVoice'
  | 'beginClipStudioVoiceRoute'
  | 'setClipStudioVoiceSample'
  | 'findClipStudioVoiceSample'
  | 'deleteClipStudioVoice'
  | 'claimClipStudioVoiceAutoRebuild'
>;

export interface StudioClients {
  eleven: ElevenLabsClient;
  selfhosted: SelfhostedClient;
}

export interface StudioBuildDeps extends StudioClients {
  db: StudioDb;
  store: StudioStore;
}

/** What the ledger rows of a studio voice are filed under: one neutral name, never an engine. */
export const STUDIO_LEDGER_MODEL = 'clip-studio-voice';
