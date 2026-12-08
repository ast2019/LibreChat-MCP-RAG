import { logger } from '@librechat/data-schemas';
import {
  clipWizardAspectRatios,
  clipWizardStockPickRequestSchema,
  clipWizardStockSearchRequestSchema,
} from 'librechat-data-provider';
import type {
  TClipWizardStockPickResponse,
  TClipWizardStockSearchHit,
  TClipWizardStockSearchResponse,
} from 'librechat-data-provider';
import type { ClipWizardDeps, WizardErrorBody, WizardReply } from './types';
import type { ClipAspectRatio } from '../scene';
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
import { getSafeErrorMetadata } from '~/utils/errors';
import { sniffImage } from './sceneImage';
import { openWizard } from './access';
import { fail } from './types';

const MAX_THUMB_BYTES = 400_000;
const MAX_RESULTS = 6;

const isAspect = (value: unknown): value is ClipAspectRatio =>
  typeof value === 'string' && (clipWizardAspectRatios as readonly string[]).includes(value);

const RASTER = new Set(['image/png', 'image/jpeg', 'image/webp']);

/**
 * POST stock-search: look up archive photos or videos for a scene. Returns CSP-safe raster thumbs
 * so the user can pick one before the clip is rendered. Free for the user; nothing is charged.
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
  const media = body.data.media ?? 'photo';
  const env = deps.env ?? process.env;
  const enabled = enabledStockProviders(gate.config, env);
  if (enabled.length === 0) {
    return fail('unavailable');
  }
  if (media === 'video') {
    if (
      !gate.config.stockImages ||
      !gate.config.stockSources.pexels ||
      stockKey('pexels', env) == null
    ) {
      return fail('unavailable');
    }
  }
  const provider =
    media === 'video'
      ? 'pexels'
      : preferWizardStockProvider(
          isStockProvider(body.data.provider) ? body.data.provider : undefined,
          enabled,
        );
  if (!provider) {
    return fail('unavailable');
  }
  const key = stockKey(provider, env);
  if (key == null) {
    return fail('unavailable');
  }
  const aspect = isAspect(body.data.aspectRatio) ? body.data.aspectRatio : '9:16';
  try {
    const found =
      media === 'video'
        ? await searchStockVideos(fetch, provider, key, body.data.query, aspect, MAX_RESULTS)
        : await searchStock(fetch, provider, key, body.data.query, aspect, MAX_RESULTS);
    const results: TClipWizardStockSearchHit[] = [];
    for (let i = 0; i < found.length && results.length < MAX_RESULTS; i++) {
      const candidate = found[i];
      const url = candidate.previewUrl ?? candidate.downloadUrl;
      try {
        const image = await fetch(url, {
          signal: AbortSignal.timeout(15_000),
          redirect: 'error',
        });
        if (!image.ok) {
          continue;
        }
        const declared = Number(image.headers.get('content-length') ?? 0);
        if (declared > MAX_THUMB_BYTES) {
          continue;
        }
        const buffer = Buffer.from(await image.arrayBuffer());
        if (buffer.length < 32 || buffer.length > MAX_THUMB_BYTES) {
          continue;
        }
        const kind = sniffImage(buffer);
        if (!kind || !RASTER.has(kind.mime)) {
          continue;
        }
        results.push({
          id: results.length,
          provider,
          query: body.data.query,
          thumbBase64: buffer.toString('base64'),
          thumbMime: kind.mime,
          creditText: candidate.credit.text,
          media,
        });
      } catch (error) {
        logger.warn('[clip] stock thumb failed', getSafeErrorMetadata(error));
      }
    }
    return { status: 200, body: { provider, media, results } };
  } catch (error) {
    logger.warn('[clip] stock search failed', getSafeErrorMetadata(error));
    return fail('provider_failed');
  }
}

/**
 * POST stock-pick: download the Nth search hit and save it as the user's file so the clip uses
 * the exact picture or video they approved.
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
  const media = body.data.media ?? 'photo';
  const env = deps.env ?? process.env;
  const enabled = enabledStockProviders(gate.config, env);
  if (enabled.length === 0) {
    return fail('unavailable');
  }
  if (media === 'video') {
    if (
      !gate.config.stockImages ||
      !gate.config.stockSources.pexels ||
      stockKey('pexels', env) == null
    ) {
      return fail('unavailable');
    }
  }
  const provider =
    media === 'video'
      ? 'pexels'
      : preferWizardStockProvider(
          isStockProvider(body.data.provider) ? body.data.provider : undefined,
          enabled,
        );
  if (!provider) {
    return fail('unavailable');
  }
  const key = stockKey(provider, env);
  if (key == null) {
    return fail('unavailable');
  }
  const aspect = isAspect(body.data.aspectRatio) ? body.data.aspectRatio : '9:16';
  try {
    const found =
      media === 'video'
        ? await searchStockVideos(
            fetch,
            provider,
            key,
            body.data.query,
            aspect,
            Math.max(body.data.id + 1, MAX_RESULTS),
          )
        : await searchStock(
            fetch,
            provider,
            key,
            body.data.query,
            aspect,
            Math.max(body.data.id + 1, MAX_RESULTS),
          );
    const candidate = found[body.data.id];
    if (!candidate) {
      return fail('not_found');
    }
    if (media === 'video') {
      const video = await fetchStockVideo(fetch, candidate);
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
          media: 'video',
        },
      };
    }
    const photo = await fetchStockPhoto(fetch, candidate, key);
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
        media: 'photo',
      },
    };
  } catch (error) {
    logger.warn('[clip] stock pick failed', getSafeErrorMetadata(error));
    return fail('provider_failed');
  }
}
