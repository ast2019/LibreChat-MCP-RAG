import { logger } from '@librechat/data-schemas';
import { clipWizardRenderRequestSchema } from 'librechat-data-provider';
import type { TClipWizardRenderResponse } from 'librechat-data-provider';
import type { ClipWizardDeps, WizardReply, WizardErrorBody } from './types';
import type { ServerRequest } from '~/types';
import { effectsCheckScenes, parseEffects } from '../effects/validate';
import { resolveImages, imageRefusalCode } from './effect';
import { openWizard, renderAvailable } from './access';
import { RemotionServiceError } from '../client';
import { effectsAvailable } from '../config';
import { projectLimits } from './projects';
import { applyOwnVoice } from './ownVoice';
import { parseClipInput } from '../scene';
import { startClipJob } from '../start';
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
  const effectsMode = settings.mode === 'effects';
  if (effectsMode && !effectsAvailable(gate.config, env)) {
    return fail('unavailable');
  }
  const userId = String((req.user as { id?: string } | undefined)?.id ?? '');
  /** A part of a project is checked before anything is held or charged; other users' projects are 404 */
  if (project) {
    const owned = deps.projects
      ? await deps.projects.findClipProjectForUser(project.id, userId)
      : null;
    const ownedPart = owned?.parts.find((part) => part.index === project.part);
    if (!ownedPart) {
      return fail('not_found');
    }
    if (ownedPart.status === 'rendering') {
      return fail('busy');
    }
  }
  /** An effects clip shows no scene pictures, so none is made, fetched or charged */
  const resolved = resolveImages(req, gate.config, deps, effectsMode ? undefined : settings.images);
  if (!resolved.ok) {
    return resolved.reply;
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
    return fail(own.code);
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
    return fail('invalid_storyboard', checked.errors.map(toIssue));
  }
  let parsed = checked;
  if (effectsMode) {
    const effects = parseEffects(storyboard.scenes, config);
    if (!effects.ok) {
      return fail('invalid_storyboard', effects.errors.map(toIssue));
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
      return { status: 200, body: { jobId: started.job.id } };
    }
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
    logger.error('[clip] wizard render start failed', error);
    return fail(error instanceof RemotionServiceError ? 'provider_failed' : 'server_error');
  }
}
