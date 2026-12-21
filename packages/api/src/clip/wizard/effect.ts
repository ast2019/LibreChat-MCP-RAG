import type {
  TClipToolsConfig,
  TClipWizardImages,
  TClipWizardErrorCode,
} from 'librechat-data-provider';
import type { ClipWizardDeps, WizardErrorBody, WizardReply } from './types';
import type { ClipImagePick, ClipImageRefusal } from '../images';
import type { ServerRequest } from '~/types';
import { enabledStockProviders } from '../stock';
import { fail } from './types';

/** Whether the deployment lets the wizard render AI images at all. */
export const wizardImagesOn = (config: TClipToolsConfig): boolean =>
  config.aiImages || config.wizard.images.enabled;

/** The wizard's refusal code for an image service refusal. */
export function imageRefusalCode(refusal: ClipImageRefusal | undefined): TClipWizardErrorCode {
  switch (refusal) {
    case 'insufficient_credit':
      return 'insufficient_credit';
    case 'cap_exceeded':
      return 'cap_exceeded';
    case 'unknown_model':
      return 'model_unavailable';
    case 'not_allowed':
      return 'not_allowed';
    default:
      return 'unavailable';
  }
}

export interface ResolvedImages {
  /** The config storyboards are validated and rendered with: `aiImages` follows the user's pick */
  config: TClipToolsConfig;
  pick?: ClipImagePick;
  /** The cap that applies, in credits (the stricter of the user's and the deployment's) */
  capCredits?: number;
  /** Estimated credits per AI image of the pick; 0 without AI images */
  perImage: number;
  /** AI images the cap and the deployment allow in one clip */
  allowed: number;
  /** Stock photos the deployment allows in one clip (0 when the user did not pick stock) */
  stockAllowed: number;
}

/**
 * The effective settings for one request. `builtin` turns AI and stock off; `stock` allows
 * archive photos only; another source needs the deployment's lever (`aiImages` or
 * `wizard.images.enabled`) and a model this deployment offers (Higgsfield only while its keys
 * resolve). No pick keeps the deployment's own rule.
 */
export function resolveImages(
  req: ServerRequest,
  config: TClipToolsConfig,
  deps: Pick<ClipWizardDeps, 'images'>,
  images: TClipWizardImages | undefined,
): { ok: true; value: ResolvedImages } | { ok: false; reply: WizardReply<WizardErrorBody> } {
  const stricter = (a: number, b: number): number | undefined => {
    const caps = [a, b].filter((cap) => cap > 0);
    return caps.length ? Math.min(...caps) : undefined;
  };
  const capCredits = stricter(images?.maxCredits ?? 0, config.wizard.images.maxCreditsPerClip);
  if (!images) {
    return {
      ok: true,
      value: {
        config,
        capCredits,
        perImage: 0,
        allowed: config.aiImages ? config.maxAiImages : 0,
        stockAllowed: config.stockImages ? config.maxStockImages : 0,
      },
    };
  }
  if (images.source === 'builtin') {
    return {
      ok: true,
      value: {
        config: { ...config, aiImages: false },
        capCredits,
        perImage: 0,
        allowed: 0,
        stockAllowed: 0,
      },
    };
  }
  if (images.source === 'stock') {
    if (!config.stockImages) {
      return { ok: false, reply: fail('unavailable') };
    }
    return {
      ok: true,
      value: {
        config: { ...config, aiImages: false },
        capCredits,
        perImage: 0,
        allowed: 0,
        stockAllowed: config.maxStockImages,
      },
    };
  }
  if (!wizardImagesOn(config) || !deps.images) {
    return { ok: false, reply: fail('unavailable') };
  }
  const pick: ClipImagePick = {
    source: images.source,
    ...(images.modelId ? { modelId: images.modelId } : {}),
  };
  const estimate = deps.images.estimate?.(req, 1, pick);
  if (!estimate?.ok) {
    return { ok: false, reply: fail(imageRefusalCode(estimate?.code)) };
  }
  const byCap =
    capCredits && estimate.perImage > 0 ? Math.floor(capCredits / estimate.perImage) : Infinity;
  return {
    ok: true,
    value: {
      config: { ...config, aiImages: true },
      pick,
      capCredits,
      perImage: estimate.perImage,
      allowed: Math.max(0, Math.min(config.maxAiImages, byCap)),
      stockAllowed: 0,
    },
  };
}

/** Drawn (SVG) pictures a draft may ask for when the clip has no photo source. */
export const MAX_DRAFT_SVG_SCENES = 3;

export interface DraftImages extends ResolvedImages {
  /** SVG scenes the prompt may ask for (0 when photos or AI pictures cover it, or SVG is off) */
  svgAllowed: number;
}

/**
 * The picture rules for writing a draft, from what this deployment can really do now.
 * - `effects`: no pictures at all; the animations carry the clip.
 * - `stock` with at least one stock source enabled (a key set or keyless Openverse): the model
 *   asks for photo search queries, up to `maxStockImages`; they are fetched when the clip renders.
 * - `stock` with no source enabled, or `builtin` on a site without any: the model draws a few
 *   SVG scenes instead, when the deployment allows SVG pictures.
 * - `builtin` on a site that has stock stays picture-free: the user chose it.
 * - AI picks and a missing pick follow `resolveImages`.
 */
export function resolveDraftImages(
  req: ServerRequest,
  config: TClipToolsConfig,
  deps: Pick<ClipWizardDeps, 'images'>,
  images: TClipWizardImages | undefined,
  buildMode: 'storyboard' | 'effects' | 'quick' | undefined,
  env: Record<string, string | undefined>,
): { ok: true; value: DraftImages } | { ok: false; reply: WizardReply<WizardErrorBody> } {
  if (buildMode === 'effects') {
    const none = resolveImages(req, config, deps, { source: 'builtin' });
    return none.ok ? { ok: true, value: { ...none.value, svgAllowed: 0 } } : none;
  }
  const stockOn = enabledStockProviders(config, env).length > 0;
  const noPhotos = images?.source === 'stock' ? !stockOn : images?.source === 'builtin' && !stockOn;
  if (noPhotos) {
    const none = resolveImages(req, config, deps, { source: 'builtin' });
    return none.ok
      ? {
          ok: true,
          value: {
            ...none.value,
            svgAllowed: config.wizard.sceneImages.svg ? MAX_DRAFT_SVG_SCENES : 0,
          },
        }
      : none;
  }
  const resolved = resolveImages(req, config, deps, images);
  return resolved.ok ? { ok: true, value: { ...resolved.value, svgAllowed: 0 } } : resolved;
}
