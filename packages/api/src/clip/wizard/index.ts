import type {
  TClipProjectDraftResponse,
  TClipProjectListResponse,
  TClipProjectResponse,
  TClipProjectSeriesResponse,
  TClipWizardChatResponse,
  TClipWizardConfigResponse,
  TClipWizardDraftResponse,
  TClipWizardEditResponse,
  TClipWizardEffectsPlanResponse,
  TClipWizardEstimateResponse,
  TClipWizardPreviewResponse,
  TClipWizardSceneAiResponse,
  TClipWizardScenePromptResponse,
  TClipWizardSceneSvgResponse,
  TClipWizardSceneUploadResponse,
  TClipWizardUploadResponse,
  TClipWizardStockPickResponse,
  TClipWizardStockSearchResponse,
  TClipWizardVoiceUploadResponse,
  TClipWizardStyleSampleResponse,
  TClipWizardRenderResponse,
  TClipWizardValidateResponse,
  TClipWizardVoiceSampleResponse,
  TClipWizardTextPreviewResponse,
} from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';
import type { ClipWizardDeps, WizardReply, WizardErrorBody } from './types';
import type { UploadService } from './upload';
import type { ServerRequest } from '~/types';
import {
  createProject,
  createSeries,
  deleteProject,
  draftProjectPart,
  listProjects,
  readProject,
  saveProject,
} from './projects';
import {
  generateSceneAi,
  generateSceneSvg,
  generateScenePrompt,
  uploadSceneImage,
} from './sceneImage';
import { createFfmpegRunners, ffmpegPathsFromEnv } from './uploadRunners';
import { pickWizardStock, searchWizardStock } from './stockSearch';
import { draftStoryboard, chatStoryboard } from './draft';
import { validateWizardStoryboard } from './validate';
import { previewWizardStoryboard } from './preview';
import { createStyleSampler } from './styleSample';
import { createModelSampler } from './modelSample';
import { uploadWizardVideo } from './uploadVideo';
import { estimateStoryboard } from './estimate';
import { createUploadService } from './upload';
import { createVoiceSampler } from './sample';
import { startWizardRender } from './render';
import { uploadOwnVoice } from './ownVoice';
import { previewTtsText } from './ttsText';
import { getWizardConfig } from './config';
import { getClipConfig } from '../config';
import { editStoryboard } from './edit';
import { planEffects } from './planner';

export type { ClipWizardDeps, ClipProjectStore, WizardReply, WizardErrorBody } from './types';
export { createWizardLlm } from './llm';
export type { UploadService, UploadSettings, UploadRunners, VideoProbe } from './upload';
export { createUploadService } from './upload';
export { createFfmpegRunners, ffmpegPathsFromEnv } from './uploadRunners';
export { sendWizardReply } from './uploadVideo';
export type { WizardLlm, WizardLlmDeps } from './llm';

/** The clip wizard's endpoint handlers, bound to the host's storage, jobs and billing. */
export interface ClipWizard {
  config: (req: ServerRequest) => Promise<WizardReply<TClipWizardConfigResponse | WizardErrorBody>>;
  validate: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardValidateResponse | WizardErrorBody>>;
  voiceSample: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardVoiceSampleResponse | WizardErrorBody>>;
  styleSample: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardStyleSampleResponse | WizardErrorBody>>;
  textPreview: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardTextPreviewResponse | WizardErrorBody>>;
  preview: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardPreviewResponse | WizardErrorBody>>;
  render: (req: ServerRequest) => Promise<WizardReply<TClipWizardRenderResponse | WizardErrorBody>>;
  draft: (req: ServerRequest) => Promise<WizardReply<TClipWizardDraftResponse | WizardErrorBody>>;
  chat: (req: ServerRequest) => Promise<WizardReply<TClipWizardChatResponse | WizardErrorBody>>;
  edit: (req: ServerRequest) => Promise<WizardReply<TClipWizardEditResponse | WizardErrorBody>>;
  /** Effects mode: a template and props for every scene, written by the model */
  effects: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardEffectsPlanResponse | WizardErrorBody>>;
  estimate: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardEstimateResponse | WizardErrorBody>>;
  scenePrompt: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardScenePromptResponse | WizardErrorBody>>;
  sceneSvg: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardSceneSvgResponse | WizardErrorBody>>;
  sceneAi: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardSceneAiResponse | WizardErrorBody>>;
  sceneUpload: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardSceneUploadResponse | WizardErrorBody>>;
  stockSearch: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardStockSearchResponse | WizardErrorBody>>;
  stockPick: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardStockPickResponse | WizardErrorBody>>;
  voiceUpload: (
    req: ServerRequest,
  ) => Promise<WizardReply<TClipWizardVoiceUploadResponse | WizardErrorBody>>;
  /** Streamed multipart video upload; also the store the jobs and cleanup use */
  upload: (req: ServerRequest) => Promise<WizardReply<TClipWizardUploadResponse | WizardErrorBody>>;
  uploads: UploadService;
  /** Removes expired uploads (run it periodically); a no-op while uploads are off */
  sweepUploads: (appConfig: AppConfig | null | undefined) => Promise<{ removed: number }>;
  projects: {
    list: (req: ServerRequest) => Promise<WizardReply<TClipProjectListResponse | WizardErrorBody>>;
    create: (req: ServerRequest) => Promise<WizardReply<TClipProjectResponse | WizardErrorBody>>;
    series: (
      req: ServerRequest,
    ) => Promise<WizardReply<TClipProjectSeriesResponse | WizardErrorBody>>;
    read: (req: ServerRequest) => Promise<WizardReply<TClipProjectResponse | WizardErrorBody>>;
    save: (req: ServerRequest) => Promise<WizardReply<TClipProjectResponse | WizardErrorBody>>;
    draft: (
      req: ServerRequest,
    ) => Promise<WizardReply<TClipProjectDraftResponse | WizardErrorBody>>;
    remove: (req: ServerRequest) => Promise<WizardReply<{ ok: true } | WizardErrorBody>>;
  };
}

export function createClipWizard(base: ClipWizardDeps): ClipWizard {
  const uploads =
    base.uploads ??
    createUploadService({
      runners: createFfmpegRunners(ffmpegPathsFromEnv(base.env ?? process.env)),
      projectExists: async (userId, projectId) =>
        base.projects ? !!(await base.projects.findClipProjectForUser(projectId, userId)) : false,
      assetInUse: base.hasPendingClipJobWithAsset,
    });
  const deps: ClipWizardDeps & { uploads: UploadService } = { ...base, uploads };
  const sampler = createVoiceSampler();
  const models = createModelSampler();
  const styles = createStyleSampler(models);
  return {
    config: async (req: ServerRequest) => {
      const reply = await getWizardConfig(req, deps);
      if (reply.status === 200) {
        /** Not awaited: the samples are made in the background and never fail the request. */
        void sampler.warm(req, deps);
        void styles.warm(req, deps);
        void models.warm(req, deps);
        const body = reply.body as TClipWizardConfigResponse;
        if (body.imageModels.length > 0) {
          /** Only stored samples are marked ready; none is ever made here. */
          const have = await models
            .status(
              req,
              deps,
              body.imageModels.map((model) => model.id),
            )
            .catch(() => new Map<string, 'ready' | 'pending'>());
          body.imageModels = body.imageModels.map((model) => {
            const state = have.get(model.id);
            if (state === 'ready') {
              return { ...model, hasSample: true };
            }
            if (state === 'pending') {
              return { ...model, samplePending: true };
            }
            return model;
          });
        }
      }
      return reply;
    },
    validate: (req: ServerRequest) => validateWizardStoryboard(req, deps),
    voiceSample: (req: ServerRequest) => sampler.sample(req, deps),
    styleSample: (req: ServerRequest) => styles.sample(req, deps),
    textPreview: (req: ServerRequest) => previewTtsText(req, deps),
    preview: (req: ServerRequest) => previewWizardStoryboard(req, deps),
    render: (req: ServerRequest) => startWizardRender(req, deps),
    draft: (req: ServerRequest) => draftStoryboard(req, deps),
    chat: (req: ServerRequest) => chatStoryboard(req, deps),
    edit: (req: ServerRequest) => editStoryboard(req, deps),
    effects: (req: ServerRequest) => planEffects(req, deps),
    estimate: (req: ServerRequest) => estimateStoryboard(req, deps),
    scenePrompt: (req: ServerRequest) => generateScenePrompt(req, deps),
    sceneSvg: (req: ServerRequest) => generateSceneSvg(req, deps),
    sceneAi: (req: ServerRequest) => generateSceneAi(req, deps),
    sceneUpload: (req: ServerRequest) => uploadSceneImage(req, deps),
    stockSearch: (req: ServerRequest) => searchWizardStock(req, deps),
    stockPick: (req: ServerRequest) => pickWizardStock(req, deps),
    voiceUpload: (req: ServerRequest) => uploadOwnVoice(req, deps),
    upload: (req: ServerRequest) => uploadWizardVideo(req, deps),
    uploads,
    sweepUploads: async (appConfig) => {
      const settings = getClipConfig(appConfig).uploads;
      return settings.enabled ? uploads.cleanup(settings) : { removed: 0 };
    },
    projects: {
      list: (req: ServerRequest) => listProjects(req, deps),
      create: (req: ServerRequest) => createProject(req, deps),
      series: (req: ServerRequest) => createSeries(req, deps),
      read: (req: ServerRequest) => readProject(req, deps),
      save: (req: ServerRequest) => saveProject(req, deps),
      draft: (req: ServerRequest) => draftProjectPart(req, deps),
      remove: (req: ServerRequest) => deleteProject(req, deps),
    },
  };
}
