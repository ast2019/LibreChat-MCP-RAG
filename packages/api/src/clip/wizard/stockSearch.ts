import { Readable } from 'node:stream';
import { logger } from '@librechat/data-schemas';
import {
  clipWizardAspectRatios,
  clipWizardStockPickRequestSchema,
  clipWizardStockSearchRequestSchema,
} from 'librechat-data-provider';
import type {
  TClipToolsConfig,
  TClipWizardStockSource,
  TClipWizardStockPickResponse,
  TClipWizardStockSearchHit,
  TClipWizardStockSearchResponse,
} from 'librechat-data-provider';
import type { ClipWizardDeps, WizardErrorBody, WizardReply } from './types';
import type { ClipAspectRatio } from '../scene';
import type { MediaFetch } from '~/media/types';
import type { StockCandidate } from '../stock';
import type { ServerRequest } from '~/types';
import {
  enabledStockProviders,
  fetchStockPhoto,
  fetchStockVideo,
  isStockProvider,
  preferWizardStockProvider,
  searchStock,
  searchStockVideos,
  stockKey,
} from '../stock';
import {
  enabledFootageSources,
  footageKinds,
  footageHost,
  isFootageSource,
  searchFootage,
  creditFile,
  signCredit,
  toStockCandidate,
} from '../footage';
import { getSafeErrorMetadata } from '~/utils/errors';
import { failedUpload } from './uploadVideo';
import { sniffImage } from './sceneImage';
import { openWizard } from './access';
import { fail } from './types';

const isAspect = (value: unknown): value is ClipAspectRatio =>
  typeof value === 'string' && (clipWizardAspectRatios as readonly string[]).includes(value);

const RASTER = new Set(['image/png', 'image/jpeg', 'image/webp']);

type Media = 'photo' | 'video';

/** The sources a scene search asks: keyed stock providers and the switched-on footage sources. */
function activeSources(
  config: TClipToolsConfig,
  env: Record<string, string | undefined>,
  media: Media,
): TClipWizardStockSource[] {
  const keyed = enabledStockProviders(config, env).filter(
    (id) => media === 'photo' || id === 'pexels',
  );
  const footage = enabledFootageSources(config).filter((id) => footageKinds(id).includes(media));
  return [...keyed, ...footage];
}

/** The asked source when it is active; with none asked, the wizard's usual preference. */
function pickProvider(
  asked: TClipWizardStockSource | undefined,
  active: TClipWizardStockSource[],
  config: TClipToolsConfig,
  env: Record<string, string | undefined>,
): TClipWizardStockSource | null {
  if (asked) {
    return active.includes(asked) ? asked : null;
  }
  return (
    preferWizardStockProvider(undefined, enabledStockProviders(config, env)) ?? active[0] ?? null
  );
}

/** Searches one source; `null` when the source failed (so the others can still answer). */
async function searchSource(
  doFetch: MediaFetch,
  config: TClipToolsConfig,
  env: Record<string, string | undefined>,
  source: TClipWizardStockSource,
  query: string,
  aspect: ClipAspectRatio,
  media: Media,
  count: number,
): Promise<StockCandidate[] | null> {
  try {
    if (isFootageSource(source)) {
      const found = await searchFootage(doFetch, config, source, { query, kind: media, count });
      if (!found.ok) {
        logger.warn(`[clip] footage ${source} failed failure=${found.error.code}`);
        return null;
      }
      return found.candidates.map(toStockCandidate);
    }
    if (!isStockProvider(source)) {
      return null;
    }
    const key = stockKey(source, env);
    if (key == null) {
      return null;
    }
    return media === 'video'
      ? await searchStockVideos(doFetch, source, key, query, aspect, count)
      : await searchStock(doFetch, source, key, query, aspect, count);
  } catch (error) {
    logger.warn('[clip] stock search failed', getSafeErrorMetadata(error));
    return null;
  }
}

/** Takes one from each source in turn so the first results come from several sources. */
function interleave<T extends { candidate: StockCandidate }>(lists: T[][]): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  const longest = Math.max(0, ...lists.map((list) => list.length));
  for (let i = 0; i < longest; i++) {
    for (const list of lists) {
      const item = list[i];
      if (item && !seen.has(item.candidate.downloadUrl)) {
        seen.add(item.candidate.downloadUrl);
        out.push(item);
      }
    }
  }
  return out;
}

/** Downloads a small preview. Archive previews redirect once, within the footage hosts. */
async function fetchThumb(doFetch: MediaFetch, url: string): Promise<Response> {
  const first = await doFetch(url, { signal: AbortSignal.timeout(15_000), redirect: 'manual' });
  if (![301, 302, 303, 307, 308].includes(first.status)) {
    return first;
  }
  const next = first.headers.get('location');
  const absolute = next ? new URL(next, url).toString() : '';
  if (!footageHost(absolute)) {
    throw new Error('stock preview redirect refused');
  }
  return doFetch(absolute, { signal: AbortSignal.timeout(15_000), redirect: 'error' });
}

/**
 * POST stock-search: one call asks every active source for a scene (keyed stock providers and the
 * open-licence footage sources), merges the answers (up to `footage.maxCandidates`, from several
 * sources when they have matches) and returns CSP-safe raster thumbs. A candidate is never listed
 * unless its source reported an allowed licence. Free for the user; nothing is charged.
 */
export async function searchWizardStock(
  req: ServerRequest,
  deps: ClipWizardDeps,
): Promise<WizardReply<TClipWizardStockSearchResponse | WizardErrorBody>> {
  const gate = await openWizard(req, deps);
  if (!gate.ok) {
    return gate.reply;
  }
  const body = clipWizardStockSearchRequestSchema.safeParse(req.body);
  if (!body.success) {
    return fail('invalid_request');
  }
  const media: Media = body.data.media ?? 'photo';
  const env = deps.env ?? process.env;
  const doFetch: MediaFetch = deps.fetch ?? fetch;
  const active = activeSources(gate.config, env, media);
  if (active.length === 0) {
    return fail('unavailable');
  }
  /** The asked source goes first, else Unsplash (the wizard's preference), then the rest */
  const asked = body.data.provider;
  const first = [asked, 'unsplash' as const].find((id) => id && active.includes(id)) ?? active[0];
  const sources = [first, ...active.filter((id) => id !== first)];
  const cap = gate.config.footage.maxCandidates;
  const thumbMax = gate.config.footage.thumbMaxKb * 1000;
  const aspect = isAspect(body.data.aspectRatio) ? body.data.aspectRatio : '9:16';
  const answers = await Promise.all(
    sources.map((source) =>
      searchSource(doFetch, gate.config, env, source, body.data.query, aspect, media, cap),
    ),
  );
  if (answers.every((answer) => answer === null)) {
    return fail('provider_failed');
  }
  const lists = sources.map((source, s) =>
    (answers[s] ?? []).map((candidate, sourceIndex) => ({ source, sourceIndex, candidate })),
  );
  const results: TClipWizardStockSearchHit[] = [];
  for (const item of interleave(lists)) {
    if (results.length >= cap) {
      break;
    }
    const { candidate } = item;
    try {
      const image = await fetchThumb(doFetch, candidate.previewUrl ?? candidate.downloadUrl);
      if (!image.ok) {
        continue;
      }
      const declared = Number(image.headers.get('content-length') ?? 0);
      if (declared > thumbMax) {
        continue;
      }
      const buffer = Buffer.from(await image.arrayBuffer());
      if (buffer.length < 32 || buffer.length > thumbMax) {
        continue;
      }
      const kind = sniffImage(buffer);
      if (!kind || !RASTER.has(kind.mime)) {
        continue;
      }
      results.push({
        id: results.length,
        provider: item.source,
        query: body.data.query,
        thumbBase64: buffer.toString('base64'),
        thumbMime: kind.mime,
        creditText: candidate.credit.text,
        licence: candidate.credit.licence,
        sourceIndex: item.sourceIndex,
        media,
      });
    } catch (error) {
      logger.warn('[clip] stock thumb failed', getSafeErrorMetadata(error));
    }
  }
  return { status: 200, body: { provider: results[0]?.provider ?? first, media, results } };
}

/** The credit a picked item carries on its scene. */
const stockCredit = (
  candidate: StockCandidate,
  source: TClipWizardStockSource,
  env: Record<string, string | undefined>,
  file: string,
) => {
  const credit = {
    text: candidate.credit.text,
    ...(candidate.credit.url ? { url: candidate.credit.url } : {}),
    source,
    licence: candidate.credit.licence,
  };
  const sig = signCredit(env, credit, file);
  return { ...credit, ...(sig ? { sig } : {}) };
};

/**
 * POST stock-pick: download the exact search hit (its source and position in that source's list)
 * and save it as the user's file so the clip uses the picture or video they approved.
 */
export async function pickWizardStock(
  req: ServerRequest,
  deps: ClipWizardDeps,
): Promise<WizardReply<TClipWizardStockPickResponse | WizardErrorBody>> {
  const gate = await openWizard(req, deps);
  if (!gate.ok) {
    return gate.reply;
  }
  if (!deps.saveUpload) {
    return fail('unavailable');
  }
  const body = clipWizardStockPickRequestSchema.safeParse(req.body);
  if (!body.success) {
    return fail('invalid_request');
  }
  const media: Media = body.data.media ?? 'photo';
  const env = deps.env ?? process.env;
  const doFetch: MediaFetch = deps.fetch ?? fetch;
  const active = activeSources(gate.config, env, media);
  if (active.length === 0) {
    return fail('unavailable');
  }
  const asked = body.data.provider;
  const provider = pickProvider(asked, active, gate.config, env);
  if (!provider) {
    return fail('unavailable');
  }
  const key = isStockProvider(provider) ? stockKey(provider, env) : '';
  if (key == null) {
    return fail('unavailable');
  }
  const aspect = isAspect(body.data.aspectRatio) ? body.data.aspectRatio : '9:16';
  const index = body.data.sourceIndex ?? body.data.id;
  try {
    const found = await searchSource(
      doFetch,
      gate.config,
      env,
      provider,
      body.data.query,
      aspect,
      media,
      Math.max(index + 1, gate.config.footage.maxCandidates),
    );
    if (found === null) {
      return fail('provider_failed');
    }
    const candidate = found[index];
    if (!candidate) {
      return fail('not_found');
    }
    if (media === 'video') {
      const video = await fetchStockVideo(doFetch, candidate);
      const uploadSettings = gate.config.uploads;
      if (uploadSettings.enabled && deps.uploads) {
        /** The same ffprobe check and 720p proxy as an own upload; the original is not kept */
        const userId = String((req.user as { id?: string } | undefined)?.id ?? '');
        const stored = await deps.uploads.ingest(
          uploadSettings,
          userId,
          Readable.from([video.buffer]),
        );
        if (!stored.ok) {
          return failedUpload(stored);
        }
        return {
          status: 200,
          body: {
            fileId: '',
            assetId: stored.assetId,
            mime: 'video/mp4',
            base64: '',
            creditText: video.credit.text,
            credit: stockCredit(candidate, provider, env, creditFile.asset(stored.assetId)),
            media: 'video',
          },
        };
      }
      const saved = await deps.saveUpload(req, {
        buffer: video.buffer,
        type: video.type,
        filename: 'clip-scene-stock.mp4',
      });
      return {
        status: 200,
        body: {
          fileId: saved.file_id,
          mime: video.type,
          base64: '',
          creditText: video.credit.text,
          credit: stockCredit(candidate, provider, env, creditFile.file(saved.file_id)),
          media: 'video',
        },
      };
    }
    const photo = await fetchStockPhoto(doFetch, candidate, key);
    const kind = sniffImage(photo.buffer);
    if (!kind || !RASTER.has(kind.mime)) {
      return fail('invalid_image');
    }
    const saved = await deps.saveUpload(req, {
      buffer: photo.buffer,
      type: kind.mime,
      filename: `clip-scene-stock.${kind.ext}`,
    });
    return {
      status: 200,
      body: {
        fileId: saved.file_id,
        mime: kind.mime,
        base64: photo.buffer.toString('base64'),
        creditText: photo.credit.text,
        credit: stockCredit(candidate, provider, env, creditFile.file(saved.file_id)),
        media: 'photo',
      },
    };
  } catch (error) {
    logger.warn('[clip] stock pick failed', getSafeErrorMetadata(error));
    return fail('provider_failed');
  }
}
