import { logger } from '@librechat/data-schemas';
import { clipWizardRenderRequestSchema } from 'librechat-data-provider';
import type { TClipWizardRenderResponse } from 'librechat-data-provider';
import type { ClipWizardDeps, WizardReply, WizardErrorBody } from './types';
import type { ServerRequest } from '~/types';
import { effectsCheckScenes, parseEffects } from '../effects/validate';
import { resolveImages, imageRefusalCode } from './images';
import { openWizard, renderAvailable } from './access';
import { getSafeErrorMetadata } from '~/utils/errors';
import { RemotionServiceError } from '../client';
import { buildModeOf, resolveBuildEngine } from '../engines';
import { projectLimits } from './projects';
import { applyOwnVoice } from './ownVoice';
import { parseClipInput } from '../scene';
import { startClipJob } from '../start';
import { logWizardStep } from './log';
import { toIssue } from './validate';
import { fail } from './types';

/** TTS with the picked voice and tone, or no narration. */
const voiceAudio = (settings: { voiceId?: string; toneId?: string }) =>
  settings.voiceId
    ? {
        mode: 'tts',
        voice: settings.voiceId,
        ...(settings.toneId ? { tone: settings.toneId } : {}),
      }
    : { mode: 'none' };

/** POST render: reserve credit, record the clip job, answer with the job the MediaJob card polls. */
export async function startWizardRender(
  req: ServerRequest,
  deps: ClipWizardDeps,
): Promise<WizardReply<TClipWizardRenderResponse | WizardErrorBody>> {
  const gate = await openWizard(req, deps);
  if (!gate.ok) {
    return gate.reply;
  }
  const env = deps.env ?? process.env;
  if (!renderAvailable(env)) {
    return fail('unavailable');
  }
  const body = clipWizardRenderRequestSchema.safeParse(req.body);
  if (!body.success) {
    return fail('invalid_request');
  }
  const { storyboard, settings, project } = body.data;
  /** «افکت‌دار»: templates instead of pictures; the job goes to the effects worker */
  const engine = resolveBuildEngine(settings.mode, gate.config, env);
  const effectsMode = engine.ok
    ? engine.mode === 'effects'
    : buildModeOf(settings.mode) === 'effects';
  if (!engine.ok) {
    logWizardStep(
      'render',
      'failed',
      { mode: 'effects', code: 'unavailable' },
      undefined,
      'effects.render',
    );
    return fail('unavailable');
  }
  const buildMode = engine.mode;
  const fields = {
    mode: buildMode,
    scenes: Array.isArray(storyboard.scenes) ? storyboard.scenes.length : 0,
    project: project?.id,
  };
  /** Logs a refusal with its stable code only, then answers with it */
  const refuse = <T extends WizardReply<WizardErrorBody>>(reply: T, code: string): T => {
    logWizardStep(
      'render',
      'failed',
      { ...fields, code },
      undefined,
      effectsMode ? 'effects.render' : undefined,
    );
    return reply;
  };
  logWizardStep('render', 'start', fields);
  const userId = String((req.user as { id?: string } | undefined)?.id ?? '');
  /** A part of a project is checked before anything is held or charged; other users' projects are 404 */
  if (project) {
    const owned = deps.projects
      ? await deps.projects.findClipProjectForUser(project.id, userId)
      : null;
    const ownedPart = owned?.parts.find((part) => part.index === project.part);
    if (!ownedPart) {
      return refuse(fail('not_found'), 'not_found');
    }
    if (ownedPart.status === 'rendering') {
      return refuse(fail('busy'), 'busy');
    }
  }
  /** An effects clip shows no scene pictures, so none is made, fetched or charged */
  const resolved = resolveImages(req, gate.config, deps, effectsMode ? undefined : settings.images);
  if (!resolved.ok) {
    return refuse(resolved.reply, resolved.reply.body.error.code);
  }
  const { config, pick, capCredits } = resolved.value;
  /** The user's own voice replaces TTS entirely: the file sets the scene lengths, nothing is spoken or charged */
  const own = settings.ownVoice
    ? await applyOwnVoice(
        req,
        deps,
        config,
        settings.ownVoice.fileId,
        storyboard.scenes,
        settings.ownVoice.markers,
      )
    : undefined;
  if (own && !own.ok) {
    return refuse(fail(own.code), own.code);
  }
  const ownScenes = own ? { scenes: own.scenes } : {};
  const audio = own ? { mode: 'upload', file_id: own.fileId } : voiceAudio(settings);
  const input = {
    ...storyboard,
    ...(effectsMode
      ? { scenes: effectsCheckScenes(own ? own.scenes : storyboard.scenes) }
      : ownScenes),
    ...(settings.aspectRatio ? { aspect_ratio: settings.aspectRatio } : {}),
    ...(settings.music ? { music: settings.music } : {}),
    ...(settings.music && settings.musicVolume != null
      ? { music_volume: settings.musicVolume }
      : {}),
    ...(settings.music && settings.musicDuck != null ? { music_duck: settings.musicDuck } : {}),
    audio,
    preview: false,
  };
  const checked = parseClipInput(input, config);
  if ('errors' in checked) {
    return refuse(fail('invalid_storyboard', checked.errors.map(toIssue)), 'invalid_storyboard');
  }
  let parsed = checked;
  if (effectsMode) {
    const effects = parseEffects(storyboard.scenes, config);
    if (!effects.ok) {
      return refuse(fail('invalid_storyboard', effects.errors.map(toIssue)), 'invalid_storyboard');
    }
    parsed = { ...checked, engine: 'hyperframes', effects: effects.effects, images: [] };
  }
  try {
    const started = await startClipJob(req, config, parsed, deps, env, undefined, {
      pick,
      capCredits,
    });
    if (started.ok) {
      if (project && deps.projects) {
        try {
          await deps.projects.updateClipProjectPart(
            project.id,
            userId,
            project.part,
            {
              status: 'rendering',
              jobId: started.job.id,
            },
            undefined,
            undefined,
            projectLimits(config),
          );
        } catch (error) {
          logger.error('[clip] recording the render on the project failed', error);
        }
      }
      logWizardStep(
        'render',
        'ok',
        { ...fields, job: started.job.id },
        undefined,
        effectsMode ? 'effects.render' : undefined,
      );
      return { status: 200, body: { jobId: started.job.id } };
    }
    logWizardStep(
      'render',
      'failed',
      { ...fields, code: started.code },
      undefined,
      effectsMode ? 'effects.render' : undefined,
    );
    switch (started.code) {
      case 'busy_parallel':
      case 'busy_per_user':
        return fail('busy');
      case 'file_missing':
        return fail('invalid_request');
      case 'ai_images_refused':
        return fail(imageRefusalCode(started.imageRefusal));
      case 'narration_refused':
        return fail(started.insufficient ? 'insufficient_credit' : 'not_allowed');
      default:
        return fail('unavailable');
    }
  } catch (error) {
    logger.error('[clip] wizard render start failed', getSafeErrorMetadata(error));
    logWizardStep(
      'render',
      'failed',
      { ...fields, code: error instanceof RemotionServiceError ? error.code : 'exception' },
      error,
      effectsMode ? 'effects.render' : undefined,
    );
    return fail(error instanceof RemotionServiceError ? 'provider_failed' : 'server_error');
  }
}
