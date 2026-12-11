import type { ClipStoryboard, ClipAspectRatio } from '../scene';
import type { RemotionServiceTarget } from '../config';
import type { ClipWorkerClient } from '../client';
import { createWorkerClient } from '../client';

/** One scene of an effects job: a vetted template, its props, its length and its narration text. */
export interface EffectsJobScene {
  template: string;
  props: Record<string, string | number>;
  durationSec: number;
  /** Shown as captions and, for a captions template left empty, as its text */
  narration?: string;
}

/** The body of `POST /jobs` on the effects worker (deploy/hyperframes/src/input.mjs). */
export interface EffectsJobRequest {
  scenes: EffectsJobScene[];
  aspectRatio: ClipAspectRatio;
  shortSide: number;
  captions: boolean;
  lang: 'fa' | 'en';
  music?: ClipStoryboard['music'];
  assets: Record<string, { kind: 'audio'; mime: string; base64: string }>;
  audio:
    | { mode: 'none' }
    | { mode: 'upload'; asset: string }
    /** Asset ids of each scene's narration parts, by scene index, played back to back */
    | { mode: 'scenes'; lines: Record<string, string[]> };
  maxDurationSec: number;
  timeoutMs: number;
}

export type EffectsServiceClient = ClipWorkerClient<EffectsJobRequest>;

/**
 * Calls the effects worker (same routes and error rules as the storyboard worker: short timeouts,
 * a 4xx keeps its status, network failures are 503, timeouts 504).
 */
export function createEffectsServiceClient(
  target: RemotionServiceTarget,
  fetchImpl: typeof fetch = fetch,
): EffectsServiceClient {
  const { call: _call, ...client } = createWorkerClient<EffectsJobRequest>(
    target,
    fetchImpl,
    'The effects worker',
  );
  return client;
}

/** Longest line the storyboard worker's free voice sample route speaks at once. */
export const EDGE_LINE_MAX = 300;

/**
 * Splits a narration line into parts of at most `max` characters, at sentence ends where it can
 * and at spaces otherwise (a half-space never splits a word).
 */
export function splitForSpeech(text: string, max: number = EDGE_LINE_MAX): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) {
    return [];
  }
  if (clean.length <= max) {
    return [clean];
  }
  const sentences = clean.match(/[^.!?؟؛]+[.!?؟؛]*\s*/g) ?? [clean];
  const parts: string[] = [];
  let current = '';
  const push = (piece: string) => {
    if ((current + piece).trim().length <= max) {
      current += piece;
      return;
    }
    if (current.trim()) {
      parts.push(current.trim());
    }
    current = '';
    if (piece.trim().length <= max) {
      current = piece;
      return;
    }
    for (const word of piece.split(' ')) {
      if ((current + ' ' + word).trim().length > max && current.trim()) {
        parts.push(current.trim());
        current = '';
      }
      current = current ? `${current} ${word}` : word;
    }
  };
  sentences.forEach(push);
  if (current.trim()) {
    parts.push(current.trim());
  }
  return parts;
}
