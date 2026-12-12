import type { Document } from 'mongoose';

export type ClipStudioRoute = 'a' | 'b';
export type ClipStudioRouteState = 'idle' | 'building' | 'ready' | 'failed';
export type ClipStudioVoiceStatus = 'draft' | 'building' | 'ready' | 'failed';

export interface ClipStudioSample {
  mime: string;
  base64: string;
}

export interface ClipStudioRecording {
  /** The random name the file has in the private store, never the uploaded name */
  fileName: string;
  sha256: string;
  mime: string;
  durationSec: number;
  bytes: number;
  sampleRate?: number;
}

export interface ClipStudioRouteInfo {
  state: ClipStudioRouteState;
  /** Stable failure code, never provider text */
  errorCode?: string;
}

/** A studio voice as the back office and the wizard catalogue read it (no sample bytes). */
export interface ClipStudioVoiceRecord {
  id: string;
  label: string;
  lang: 'fa' | 'en';
  gender: 'female' | 'male';
  tone?: string;
  age?: 'young' | 'adult' | 'senior';
  status: ClipStudioVoiceStatus;
  published: boolean;
  chosenRoute: ClipStudioRoute | null;
  recording: ClipStudioRecording;
  routeA: ClipStudioRouteInfo & { elevenVoiceId?: string };
  routeB: ClipStudioRouteInfo;
  /** Which routes have a stored sample */
  hasSample: Record<ClipStudioRoute, boolean>;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface ClipStudioVoiceCreateData {
  id: string;
  label: string;
  lang: 'fa' | 'en';
  gender: 'female' | 'male';
  tone?: string;
  age?: 'young' | 'adult' | 'senior';
  recording: ClipStudioRecording;
}

/** The fields a change may touch; route fields replace the whole route entry. */
export interface ClipStudioVoicePatch {
  label?: string;
  lang?: 'fa' | 'en';
  gender?: 'female' | 'male';
  tone?: string | null;
  age?: 'young' | 'adult' | 'senior' | null;
  status?: ClipStudioVoiceStatus;
  published?: boolean;
  chosenRoute?: ClipStudioRoute | null;
  /** A field left out stays; `null` clears `errorCode` and `elevenVoiceId` */
  routeA?: ClipStudioRoutePatch & { elevenVoiceId?: string | null };
  routeB?: ClipStudioRoutePatch;
}

export interface ClipStudioRoutePatch {
  state?: ClipStudioRouteState;
  errorCode?: string | null;
}

export type ClipStudioVoiceCreateResult =
  | { ok: true; voice: ClipStudioVoiceRecord }
  | { ok: false; error: { code: 'duplicate_id' } };

export interface IClipStudioVoice extends Document {
  id: string;
  label: string;
  lang: 'fa' | 'en';
  gender: 'female' | 'male';
  tone?: string;
  age?: 'young' | 'adult' | 'senior';
  status: ClipStudioVoiceStatus;
  published: boolean;
  chosenRoute?: ClipStudioRoute | null;
  recording: ClipStudioRecording;
  routeA: ClipStudioRouteInfo & { elevenVoiceId?: string };
  routeB: ClipStudioRouteInfo;
  hasSample?: { a?: boolean; b?: boolean };
  samples?: { a?: ClipStudioSample; b?: ClipStudioSample };
  createdAt?: Date;
  updatedAt?: Date;
}
