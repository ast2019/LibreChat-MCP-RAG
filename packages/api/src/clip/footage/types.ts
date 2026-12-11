import type { MediaFetch } from '~/media/types';

/** Open-licence sources that need no API key; each is switched on in `clipTools.footage.sources`. */
export const FOOTAGE_SOURCES = ['wikimedia', 'nasa', 'archive'] as const;
export type FootageSource = (typeof FOOTAGE_SOURCES)[number];

export const isFootageSource = (value: unknown): value is FootageSource =>
  typeof value === 'string' && (FOOTAGE_SOURCES as readonly string[]).includes(value);

/** One photo or video a footage source offered, normalised across sources. */
export interface FootageCandidate {
  source: FootageSource;
  /** Licence name, e.g. `CC BY-SA 4.0`, `CC0 1.0`, `Public Domain` */
  licence: string;
  /** The credit line a clip shows or stores, in the form the licence asks for */
  attribution: string;
  /** The item's page at the source */
  pageUrl?: string;
  previewUrl?: string;
  downloadUrl: string;
  kind: 'photo' | 'video';
  durationSec?: number;
  /** The licence asks for the credit on the video itself (CC BY, CC BY-SA) */
  burnCredit: boolean;
}

export interface FootageQuery {
  query: string;
  kind: 'photo' | 'video';
  count: number;
  /** Internet Archive collection ids that may be searched */
  collections?: readonly string[];
  /** Largest Internet Archive video, in bytes */
  maxVideoBytes?: number;
}

export type FootageErrorCode = 'timeout' | 'network' | 'http' | 'bad_response';

/** A search never throws for an expected failure: the caller reads `ok`. */
export type FootageResult =
  | { ok: true; candidates: FootageCandidate[] }
  | { ok: false; error: { code: FootageErrorCode; status?: number } };

export type FootageJson =
  | { ok: true; json: unknown }
  | { ok: false; error: { code: FootageErrorCode; status?: number } };

/** Calls a footage source with a descriptive User-Agent, a timeout and a pause between calls. */
export interface FootageClient {
  getJson: (url: string) => Promise<FootageJson>;
}

export interface FootageClientOptions {
  doFetch: MediaFetch;
  /** Contact added to the User-Agent (an email or URL) */
  contact?: string;
  timeoutMs?: number;
  /** Least pause between two calls to the same host, in milliseconds */
  minIntervalMs?: number;
  /** Injected for tests */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}
