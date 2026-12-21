import type {
  TClipToolsConfig,
  TClipWizardModel,
  TClipWizardImageModel,
  TClipWizardConfigResponse,
} from 'librechat-data-provider';
import type { ClipWizardDeps, WizardReply, WizardErrorBody } from './types';
import type { ServerRequest } from '~/types';
import { CLIP_ASPECT_RATIOS, CLIP_MUSIC_CATEGORIES, CLIP_MUSIC_TRACKS } from '../scene';
import { isTextToImageModel, listWizardModels, publicModels } from './models';
import { allowedEffectTemplates } from '../effects/validate';
import { CLIP_THEMES, CLIP_THEME_LABELS } from '../themes';
import { enabledStockProviders, stockKey } from '../stock';
import { enabledFootageSources } from '../footage';
import { getMediaConfig } from '~/media/config';
import { effectsAvailable } from '../config';
import { wizardImagesOn } from './effect';
import { openWizard } from './access';
import { clipTones } from '../tones';

/** What the deployment can make, beyond the clip settings: models, image models, paid speech. */
export interface WizardCapabilities {
  models: TClipWizardModel[];
  imageModels: TClipWizardImageModel[];
  /** `media.speech` is configured, so paid voices can speak */
  speech: boolean;
  /** The Higgsfield keys resolve on the server */
  higgsfield: boolean;
}

const NONE: WizardCapabilities = { models: [], imageModels: [], speech: true, higgsfield: false };

const imageAvailability = (imagesOn: boolean, modelCount: number): 'off' | 'no_models' | 'on' => {
  if (!imagesOn) {
    return 'off';
  }
  return modelCount === 0 ? 'no_models' : 'on';
};

export function wizardConfigBody(
  config: TClipToolsConfig,
  env: Record<string, string | undefined>,
  capabilities: WizardCapabilities = NONE,
): TClipWizardConfigResponse {
  const imagesOn = wizardImagesOn(config);
  /** A tone suggests only voices the user is offered (paid voices hide when speech is not set up) */
  const voiceIds = new Set(
    config.voices
      .filter((entry) => entry.provider === 'edge' || capabilities.speech)
      .map((entry) => entry.id),
  );
  const imageModels = imagesOn
    ? capabilities.imageModels.filter(
        (model) => model.source !== 'higgsfield' || capabilities.higgsfield,
      )
    : [];
  return {
    enabled: true,
    voices: config.voices
      .filter((entry) => entry.provider === 'edge' || capabilities.speech)
      .map((entry) => ({
        id: entry.id,
        label: entry.label,
        lang: entry.lang,
        /** A studio voice is just «studio» here: the route that made it is never named */
        provider:
          entry.provider === 'edge' || entry.provider === 'openrouter'
            ? entry.provider
            : ('studio' as const),
        ...(entry.gender ? { gender: entry.gender } : {}),
        ...(entry.tone ? { tone: entry.tone } : {}),
        ...(entry.age ? { age: entry.age } : {}),
        ...(entry.model ? { model: entry.model } : {}),
        priceHint: entry.provider === 'edge' ? ('free' as const) : ('paid' as const),
        ...(entry.provider === 'openrouter' && entry.estimateUsdPerKChar != null
          ? { estimateUsdPerKChar: entry.estimateUsdPerKChar }
          : {}),
        hasSample: true,
        ...(entry.personaId ? { personaId: entry.personaId } : {}),
        ...(entry.stylePreset ? { stylePreset: entry.stylePreset } : {}),
        ...(entry.textMode ? { textMode: entry.textMode } : {}),
      })),
    models: capabilities.models,
    defaultModelId: capabilities.models[0]?.id ?? null,
    imageModels,
    imageCapCredits: config.wizard.images.maxCreditsPerClip,
    limits: {
      maxDurationSec: config.maxDurationSec,
      maxScenes: config.maxScenes,
      maxAssetMb: config.maxAssetMb,
      maxAiImages: config.maxAiImages,
      maxChatChars: config.wizard.llm.maxChatChars,
      maxScriptChars: config.wizard.llm.maxScriptChars,
    },
    duration: { auto: config.wizard.duration.auto },
    tones: clipTones(config).map((tone) => ({
      id: tone.id,
      label: tone.label,
      voices: tone.voices.filter((id) => voiceIds.has(id)),
      speed: tone.speed,
    })),
    projects: {
      maxPerUser: config.wizard.projects.maxPerUser,
      retentionDays: config.wizard.projects.retentionDays,
    },
    aspectRatios: [...CLIP_ASPECT_RATIOS],
    sceneImages: {
      svg: config.wizard.sceneImages.svg,
      upload: config.wizard.sceneImages.upload,
      maxUploadMb: config.wizard.sceneImages.maxUploadMb,
    },
    ownVoice: {
      enabled: config.wizard.ownVoice.enabled,
      maxUploadMb: config.wizard.ownVoice.maxUploadMb,
      maxSeconds: Math.min(config.wizard.ownVoice.maxSeconds, config.maxDurationSec),
    },
    uploads: {
      enabled: config.uploads.enabled,
      maxUploadMb: config.uploads.maxUploadMb,
      maxSeconds: config.uploads.maxSeconds,
    },
    preview: config.preview,
    /** No engine name here: the client only learns that the effects mode exists and what it offers */
    effects: {
      enabled: effectsAvailable(config, env),
      templates: effectsAvailable(config, env)
        ? allowedEffectTemplates(config, true).map((t) => ({
            id: t.id,
            family: t.family,
            label: t.label,
            description: t.description,
            needsFootage: t.needsFootage,
          }))
        : [],
    },
    music: config.music ? [...CLIP_MUSIC_TRACKS] : [],
    ...(config.music ? { musicCategories: { ...CLIP_MUSIC_CATEGORIES } } : {}),
    themes: CLIP_THEMES.map((id) => ({ id, label: CLIP_THEME_LABELS[id] })),
    availability: {
      images: imageAvailability(imagesOn, imageModels.length),
      modelSamples: config.wizard.images.modelSamples,
      paidVoicesHidden:
        !capabilities.speech && config.voices.some((entry) => entry.provider !== 'edge'),
    },
    imageSources: {
      builtin: true,
      stock:
        enabledStockProviders(config, env).length > 0 || enabledFootageSources(config).length > 0,
      stockProviders: enabledStockProviders(config, env),
      footageSources: enabledFootageSources(config),
      /** Same Pexels key as photos; Coverr-like footage via the Pexels Videos API */
      stockVideos:
        config.stockImages && config.stockSources.pexels && stockKey('pexels', env) != null,
      ai: imageModels.some((model) => model.source === 'openrouter'),
      higgsfield: imageModels.some((model) => model.source === 'higgsfield'),
    },
  };
}

/** GET config: what the wizard may offer this user, or a stable refusal. */
export async function getWizardConfig(
  req: ServerRequest,
  deps: Pick<ClipWizardDeps, 'findBalanceByUser' | 'env' | 'images' | 'llm' | 'studioVoices'>,
): Promise<WizardReply<TClipWizardConfigResponse | WizardErrorBody>> {
  const gate = await openWizard(req, deps);
  if (!gate.ok) {
    return gate.reply;
  }
  const media = getMediaConfig(req.config);
  const capabilities: WizardCapabilities = {
    models: deps.llm ? publicModels(listWizardModels(req, gate.config)) : [],
    imageModels: (deps.images?.models?.(req) ?? []).filter(isTextToImageModel),
    speech: media?.speech != null,
    higgsfield: media?.higgsfield != null,
  };
  return {
    status: 200,
    body: wizardConfigBody(gate.config, deps.env ?? process.env, capabilities),
  };
}
