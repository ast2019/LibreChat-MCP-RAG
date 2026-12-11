import type { TClipToolsConfig, TMediaCredit } from 'librechat-data-provider';
import type { FootageCandidate, FootageQuery, FootageResult, FootageSource } from './types';
import type { MediaFetch } from '~/media/types';
import type { StockCandidate } from '../stock';
import { searchWikimedia } from './wikimedia';
import { createFootageClient } from './http';
import { searchArchive } from './archive';
import { searchNasa } from './nasa';

export { createFootageClient, footageHost } from './http';
export { allowedLicenceName, allowedLicenceUrl, creditLicence } from './licence';
export { FOOTAGE_SOURCES, isFootageSource } from './types';
export type { FootageCandidate, FootageResult, FootageSource, FootageQuery } from './types';

/**
 * The footage sources this deployment can use now. They need no key; the yaml switch decides, and
 * the Internet Archive also needs at least one whitelisted collection.
 */
export function enabledFootageSources(
  config: Pick<TClipToolsConfig, 'stockImages' | 'footage'>,
): FootageSource[] {
  if (!config.stockImages) {
    return [];
  }
  const out: FootageSource[] = [];
  if (config.footage.sources.wikimedia) {
    out.push('wikimedia');
  }
  if (config.footage.sources.nasa) {
    out.push('nasa');
  }
  if (config.footage.sources.archive && config.footage.archiveCollections.length > 0) {
    out.push('archive');
  }
  return out;
}

/** Which media kinds a source can serve. */
export const footageKinds = (source: FootageSource): ReadonlyArray<'photo' | 'video'> =>
  source === 'archive' ? ['video'] : ['photo', 'video'];

/** Searches one footage source; expected failures come back as `{ ok: false }`. */
export async function searchFootage(
  doFetch: MediaFetch,
  config: Pick<TClipToolsConfig, 'footage'>,
  source: FootageSource,
  input: Omit<FootageQuery, 'collections' | 'maxVideoBytes'>,
  extra: { sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<FootageResult> {
  const client = createFootageClient({
    doFetch,
    contact: config.footage.contact,
    timeoutMs: config.footage.timeoutSec * 1000,
    minIntervalMs: config.footage.minIntervalMs,
    ...extra,
  });
  const query: FootageQuery = {
    ...input,
    collections: config.footage.archiveCollections,
    maxVideoBytes: config.footage.archiveMaxMb * 1024 * 1024,
  };
  if (source === 'wikimedia') {
    return searchWikimedia(client, query);
  }
  if (source === 'nasa') {
    return searchNasa(client, query);
  }
  return searchArchive(client, query);
}

/** The shape the stock download and credit code already takes. */
export function toStockCandidate(candidate: FootageCandidate): StockCandidate {
  const credit: TMediaCredit = {
    text: candidate.attribution,
    ...(candidate.pageUrl ? { url: candidate.pageUrl } : {}),
    source: candidate.source,
    licence: candidate.licence,
  };
  return {
    downloadUrl: candidate.downloadUrl,
    ...(candidate.previewUrl ? { previewUrl: candidate.previewUrl } : {}),
    credit,
    burnCredit: candidate.burnCredit,
  };
}
export { creditFile, signCredit, verifyCredit } from './creditSig';
