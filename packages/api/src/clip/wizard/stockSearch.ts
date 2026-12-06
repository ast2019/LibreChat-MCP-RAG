import { logger } from '@librechat/data-schemas';
import {
  clipWizardStockSearchRequestSchema,
  clipWizardAspectRatios,
} from 'librechat-data-provider';
import type {
  TClipWizardStockSearchHit,
  TClipWizardStockSearchResponse,
} from 'librechat-data-provider';
import type { ClipWizardDeps, WizardReply, WizardErrorBody } from './types';
import type { ClipAspectRatio } from '../scene';
import type { ServerRequest } from '~/types';
import {
  enabledStockProviders,
  isStockProvider,
  pickStockProvider,
  searchStock,
  stockKey,
} from '../stock';
import { getSafeErrorMetadata } from '~/utils/errors';
import { openWizard } from './access';
import { fail } from './types';

const MAX_THUMB_BYTES = 400_000;
const MAX_RESULTS = 6;

const isAspect = (value: unknown): value is ClipAspectRatio =>
  typeof value === 'string' && (clipWizardAspectRatios as readonly string[]).includes(value);

/**
 * POST stock-search: look up archive photos for a scene. Returns CSP-safe base64 thumbs so the
 * user can pick one before the clip is rendered. Free for the user; nothing is charged.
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
  const env = deps.env ?? process.env;
  const enabled = enabledStockProviders(gate.config, env);
  if (enabled.length === 0) {
    return fail('unavailable');
  }
  const provider = pickStockProvider(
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
    const found = await searchStock(fetch, provider, key, body.data.query, aspect, MAX_RESULTS);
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
        const mime = image.headers.get('content-type')?.split(';')[0] ?? 'image/jpeg';
        if (!mime.startsWith('image/')) {
          continue;
        }
        results.push({
          id: results.length,
          provider,
          query: body.data.query,
          thumbBase64: buffer.toString('base64'),
          thumbMime: mime,
          creditText: candidate.credit.text,
        });
      } catch (error) {
        logger.warn('[clip] stock thumb failed', getSafeErrorMetadata(error));
      }
    }
    return { status: 200, body: { provider, results } };
  } catch (error) {
    logger.warn('[clip] stock search failed', getSafeErrorMetadata(error));
    return fail('provider_failed');
  }
}
