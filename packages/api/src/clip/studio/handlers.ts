import { randomBytes } from 'node:crypto';
import { logger } from '@librechat/data-schemas';
import {
  studioVoiceMetaSchema,
  studioVoiceBuildSchema,
  studioVoiceChooseSchema,
  studioVoiceUpdateSchema,
  STUDIO_AUDIO_KINDS,
  STUDIO_VOICE_ID,
} from 'librechat-data-provider';
import type {
  TClipToolsConfig,
  TClipStudioVoicesConfig,
  TStudioVoice,
  TStudioVoiceListResponse,
  TStudioVoiceErrorCode,
  TStudioVoiceRebuildResponse,
} from 'librechat-data-provider';
import type { ClipStudioRoute, ClipStudioVoiceRecord } from '@librechat/data-schemas';
import type { IncomingMessage } from 'node:http';
import type { Response } from 'express';
import type { AdminAuditEmitter } from '~/admin/audit';
import type { ReceivedUpload } from './multipart';
import type { StudioBuildDeps } from './types';
import type { StudioCatalog } from './catalog';
import type { ServerRequest } from '~/types';
import { getSafeErrorMetadata } from '~/utils/errors';
import { isStudioProviderError } from './errors';
import { rebuildFailedRouteB } from './rebuild';
import { resolveBaseVoice } from './baseVoice';
import { inspectRecording } from './upload';
import { receiveUpload } from './multipart';
import { buildStudioVoice } from './build';
import { getClipConfig } from '../config';
import { findClipTone } from '../tones';

/** A build claim older than this is treated as abandoned (matches `beginClipStudioVoiceRoute`) */
const BUILD_STALE_MS = 10 * 60 * 1000;

const STATUS: Record<TStudioVoiceErrorCode, number> = {
  disabled: 403,
  invalid_request: 400,
  not_found: 404,
  invalid_audio: 422,
  audio_too_short: 422,
  audio_too_long: 422,
  upload_too_large: 413,
  limit_reached: 409,
  not_ready: 409,
  route_not_ready: 409,
  busy: 409,
  route_published: 409,
  route_unavailable: 409,
  provider_failed: 502,
  unsupported_lang: 422,
  storage_failed: 500,
  server_error: 500,
};

export interface StudioAdminDeps extends StudioBuildDeps {
  audit: AdminAuditEmitter;
  /**
   * The routes this server can build, choose and publish; both when absent. The caller decides
   * (route A needs the hosted clone's key), so these handlers never read the environment.
   */
  availableRoutes?: readonly ClipStudioRoute[];
  catalog?: StudioCatalog;
  /** Reads the multipart upload; the streaming parser when absent (tests pass a fake) */
  readUpload?: (req: IncomingMessage, maxBytes: number) => Promise<ReceivedUpload>;
  /** Runs a build after the request is answered; failures are logged, never thrown */
  background?: (work: Promise<unknown>) => void;
  newId?: () => string;
  /** The running app version, shown with the voices (route B is rebuilt once per version) */
  appVersion?: string;
  /**
   * Queues route B again after an upgrade (see `rebuildRouteBAfterUpgrade`). The list runs it
   * once per process, in the background, in case the start-up run had no config yet.
   */
  rebuildAfterUpgrade?: (config: TClipStudioVoicesConfig) => Promise<unknown>;
}

type Handler = (req: ServerRequest, res: Response) => Promise<unknown>;

export interface StudioAdminHandlers {
  list: Handler;
  create: Handler;
  get: Handler;
  update: Handler;
  build: Handler;
  choose: Handler;
  publish: Handler;
  unpublish: Handler;
  remove: Handler;
  audio: Handler;
  /** `POST /rebuild-failed`: route B again for every failed voice */
  rebuildFailed: Handler;
  /** `GET /service`: the route B services' deep health */
  service: Handler;
}

const iso = (value?: Date): string | undefined => (value ? value.toISOString() : undefined);

export function toStudioVoice(
  voice: ClipStudioVoiceRecord,
  config?: TClipStudioVoicesConfig,
): TStudioVoice {
  return {
    id: voice.id,
    label: voice.label,
    lang: voice.lang,
    gender: voice.gender,
    ...(voice.tone ? { tone: voice.tone } : {}),
    ...(voice.age ? { age: voice.age } : {}),
    ...(voice.baseVoice ? { baseVoice: voice.baseVoice as TStudioVoice['baseVoice'] } : {}),
    status: voice.status,
    published: voice.published,
    chosenRoute: voice.chosenRoute,
    recording: {
      durationSec: voice.recording.durationSec,
      bytes: voice.recording.bytes,
      sha256: voice.recording.sha256,
      ...(voice.recording.sampleRate ? { sampleRate: voice.recording.sampleRate } : {}),
    },
    routes: {
      a: {
        state: voice.routeA.state,
        ...(voice.routeA.errorCode ? { errorCode: voice.routeA.errorCode } : {}),
        hasSample: voice.hasSample.a,
      },
      b: {
        state: voice.routeB.state,
        ...(voice.routeB.errorCode ? { errorCode: voice.routeB.errorCode } : {}),
        hasSample: voice.hasSample.b,
        ...(config ? { baseVoice: resolveBaseVoice(config, voice) } : {}),
        ...(voice.routeB.autoRetryVersion ? { autoRebuiltFor: voice.routeB.autoRetryVersion } : {}),
      },
    },
    ...(voice.createdAt ? { createdAt: iso(voice.createdAt) } : {}),
    ...(voice.updatedAt ? { updatedAt: iso(voice.updatedAt) } : {}),
  };
}

const voiceId = (req: ServerRequest): string | null => {
  const id = (req.params as Record<string, string | undefined> | undefined)?.id;
  return id && STUDIO_VOICE_ID.test(id) ? id : null;
};

/**
 * Admin «صداها»: upload a studio recording, build the two routes, listen to both samples, choose
 * one and publish it. Every write is audited. The route layer checks the admin capabilities
 * (reads need READ_CONFIGS, writes MANAGE_CONFIGS); users never reach these handlers.
 */
export function createStudioVoiceAdminHandlers(deps: StudioAdminDeps): StudioAdminHandlers {
  const readUpload = deps.readUpload ?? receiveUpload;
  const background =
    deps.background ??
    ((work: Promise<unknown>) => {
      work.catch((error: unknown) =>
        logger.error('[admin/voices] background build failed', getSafeErrorMetadata(error)),
      );
    });
  const newId = deps.newId ?? (() => `studio-${randomBytes(4).toString('hex')}`);
  const availableRoutes: ClipStudioRoute[] = [...(deps.availableRoutes ?? ['a', 'b'])];
  const isAvailable = (route: ClipStudioRoute): boolean => availableRoutes.includes(route);

  const send = (res: Response, status: number, body: unknown) => res.status(status).json(body);
  const fail = (res: Response, code: TStudioVoiceErrorCode) =>
    send(res, STATUS[code], { error: { code } });

  const audited = (
    req: ServerRequest,
    action: Parameters<AdminAuditEmitter>[1]['action'],
    voice: Pick<ClipStudioVoiceRecord, 'id' | 'label'>,
    metadata?: Record<string, string | number | boolean | null>,
  ) =>
    deps.audit(req, {
      action,
      outcome: 'success',
      target: { type: 'clip_voice', id: voice.id, name: voice.label },
      tenantId: undefined,
      ...(metadata ? { metadata } : {}),
    });

  /** Runs a handler body with a uniform 500 that never carries error text. */
  const guarded =
    (
      name: string,
      run: (req: ServerRequest, res: Response, config: TClipToolsConfig) => Promise<unknown>,
    ): Handler =>
    async (req, res) => {
      try {
        return await run(req, res, getClipConfig(req.config));
      } catch (error) {
        logger.error(`[admin/voices] ${name} failed`, getSafeErrorMetadata(error));
        return fail(res, 'server_error');
      }
    };

  /** Loads the voice named by the route, or answers for the caller. */
  async function load(req: ServerRequest, res: Response): Promise<ClipStudioVoiceRecord | null> {
    const id = voiceId(req);
    if (!id) {
      fail(res, 'invalid_request');
      return null;
    }
    const voice = await deps.db.findClipStudioVoice(id);
    if (!voice) {
      fail(res, 'not_found');
      return null;
    }
    return voice;
  }

  const routeInfo = (voice: ClipStudioVoiceRecord, route: ClipStudioRoute) =>
    route === 'a' ? voice.routeA : voice.routeB;
  const routeReady = (voice: ClipStudioVoiceRecord, route: ClipStudioRoute): boolean =>
    routeInfo(voice, route).state === 'ready' && voice.hasSample[route];

  /** The list starts the upgrade rebuild once per process; the claim keeps it once per version */
  let upgradeChecked = false;
  const view = (voice: ClipStudioVoiceRecord, config: TClipToolsConfig): TStudioVoice =>
    toStudioVoice(voice, config.studioVoices);

  return {
    list: guarded('list', async (_req, res, config) => {
      const settings = config.studioVoices;
      if (!upgradeChecked && settings.enabled && deps.rebuildAfterUpgrade && isAvailable('b')) {
        upgradeChecked = true;
        background(deps.rebuildAfterUpgrade(settings));
      }
      const body: TStudioVoiceListResponse = {
        enabled: settings.enabled,
        availableRoutes,
        ...(deps.appVersion ? { appVersion: deps.appVersion } : {}),
        voices: (await deps.db.listClipStudioVoices()).map((voice) => view(voice, config)),
        limits: {
          maxUploadMb: settings.maxUploadMb,
          minSeconds: settings.minSeconds,
          maxSeconds: settings.maxSeconds,
          maxVoices: settings.maxVoices,
        },
      };
      return send(res, 200, body);
    }),

    create: guarded('create', async (req, res, config) => {
      const settings = config.studioVoices;
      if (!settings.enabled) {
        return fail(res, 'disabled');
      }
      if ((await deps.db.countClipStudioVoices()) >= settings.maxVoices) {
        return fail(res, 'limit_reached');
      }
      const received = await readUpload(req, settings.maxUploadMb * 1024 * 1024);
      if (!received.ok) {
        return fail(res, received.code);
      }
      const meta = studioVoiceMetaSchema.safeParse({
        label: received.fields.label,
        lang: received.fields.lang,
        gender: received.fields.gender,
        ...(received.fields.tone ? { tone: received.fields.tone } : {}),
        ...(received.fields.age ? { age: received.fields.age } : {}),
        ...(received.fields.baseVoice ? { baseVoice: received.fields.baseVoice } : {}),
      });
      if (!meta.success || (meta.data.tone && !findClipTone(config, meta.data.tone))) {
        return fail(res, 'invalid_request');
      }
      const checked = inspectRecording(received.file, settings);
      if (!checked.ok) {
        return fail(res, checked.error.code);
      }
      const { info } = checked;
      let fileName: string;
      try {
        fileName = await deps.store.save(received.file, info.ext);
      } catch (error) {
        logger.error('[admin/voices] storing the recording failed', getSafeErrorMetadata(error));
        return fail(res, 'storage_failed');
      }
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const created = await deps.db
          .createClipStudioVoice({
            id: newId(),
            ...meta.data,
            recording: {
              fileName,
              sha256: info.sha256,
              mime: info.mime,
              durationSec: info.durationSec,
              bytes: info.bytes,
              ...(info.sampleRate ? { sampleRate: info.sampleRate } : {}),
            },
          })
          .catch(async (error: unknown) => {
            await deps.store.remove(fileName).catch(() => undefined);
            throw error;
          });
        if (created.ok) {
          await audited(req, 'clip_voice.uploaded', created.voice, {
            bytes: info.bytes,
            durationSec: info.durationSec,
          });
          return send(res, 201, view(created.voice, config));
        }
      }
      await deps.store.remove(fileName).catch(() => undefined);
      return fail(res, 'server_error');
    }),

    get: guarded('get', async (req, res, config) => {
      const voice = await load(req, res);
      return voice ? send(res, 200, view(voice, config)) : undefined;
    }),

    update: guarded('update', async (req, res, config) => {
      const voice = await load(req, res);
      if (!voice) {
        return undefined;
      }
      const patch = studioVoiceUpdateSchema.safeParse(req.body);
      if (!patch.success || (patch.data.tone && !findClipTone(config, patch.data.tone))) {
        return fail(res, 'invalid_request');
      }
      const updated = await deps.db.updateClipStudioVoice(voice.id, patch.data);
      if (!updated) {
        return fail(res, 'not_found');
      }
      deps.catalog?.invalidate();
      await audited(req, 'clip_voice.updated', updated, {
        fields: Object.keys(patch.data).join(','),
      });
      return send(res, 200, view(updated, config));
    }),

    build: guarded('build', async (req, res, config) => {
      if (!config.studioVoices.enabled) {
        return fail(res, 'disabled');
      }
      const voice = await load(req, res);
      if (!voice) {
        return undefined;
      }
      const body = studioVoiceBuildSchema.safeParse(req.body ?? {});
      if (!body.success) {
        return fail(res, 'invalid_request');
      }
      const wanted: ClipStudioRoute[] = body.data.routes ?? availableRoutes;
      if (wanted.length === 0 || !wanted.every(isAvailable)) {
        return fail(res, 'route_unavailable');
      }
      /** A rebuild would hide a live voice and fail the jobs already queued on it */
      if (voice.published && voice.chosenRoute && wanted.includes(voice.chosenRoute)) {
        return fail(res, 'route_published');
      }
      const claimed: ClipStudioRoute[] = [];
      for (const route of Array.from(new Set(wanted))) {
        if (await deps.db.beginClipStudioVoiceRoute(voice.id, route)) {
          claimed.push(route);
        }
      }
      if (claimed.length === 0) {
        return fail(res, 'busy');
      }
      background(
        buildStudioVoice(deps, config.studioVoices, voice, claimed, { claimed: true }).then(() =>
          deps.catalog?.invalidate(),
        ),
      );
      await audited(req, 'clip_voice.built', voice, { routes: claimed.join(',') });
      const fresh = (await deps.db.findClipStudioVoice(voice.id)) ?? voice;
      return send(res, 202, view(fresh, config));
    }),

    choose: guarded('choose', async (req, res, config) => {
      const voice = await load(req, res);
      const body = studioVoiceChooseSchema.safeParse(req.body);
      if (!voice) {
        return undefined;
      }
      if (!body.success) {
        return fail(res, 'invalid_request');
      }
      if (!isAvailable(body.data.route)) {
        return fail(res, 'route_unavailable');
      }
      if (!routeReady(voice, body.data.route)) {
        return fail(res, 'route_not_ready');
      }
      const updated = await deps.db.updateClipStudioVoice(voice.id, {
        chosenRoute: body.data.route,
      });
      if (!updated) {
        return fail(res, 'not_found');
      }
      deps.catalog?.invalidate();
      await audited(req, 'clip_voice.route_chosen', updated, { route: body.data.route });
      return send(res, 200, view(updated, config));
    }),

    publish: guarded('publish', async (req, res, config) => {
      if (!config.studioVoices.enabled) {
        return fail(res, 'disabled');
      }
      const voice = await load(req, res);
      if (!voice) {
        return undefined;
      }
      if (!voice.chosenRoute || !routeReady(voice, voice.chosenRoute)) {
        return fail(res, 'not_ready');
      }
      /** A voice chosen on route A before its key was removed could not speak */
      if (!isAvailable(voice.chosenRoute)) {
        return fail(res, 'route_unavailable');
      }
      const updated = await deps.db.updateClipStudioVoice(voice.id, { published: true });
      if (!updated) {
        return fail(res, 'not_found');
      }
      deps.catalog?.invalidate();
      await audited(req, 'clip_voice.published', updated, { route: voice.chosenRoute });
      return send(res, 200, view(updated, config));
    }),

    unpublish: guarded('unpublish', async (req, res, config) => {
      const voice = await load(req, res);
      if (!voice) {
        return undefined;
      }
      const updated = await deps.db.updateClipStudioVoice(voice.id, { published: false });
      if (!updated) {
        return fail(res, 'not_found');
      }
      deps.catalog?.invalidate();
      await audited(req, 'clip_voice.unpublished', updated);
      return send(res, 200, view(updated, config));
    }),

    remove: guarded('remove', async (req, res) => {
      const voice = await load(req, res);
      if (!voice) {
        return undefined;
      }
      /** A running build may be cloning the recording right now; a delete would orphan the clone */
      const touched = voice.updatedAt?.getTime();
      const fresh = touched == null || Date.now() - touched < BUILD_STALE_MS;
      if ((voice.routeA.state === 'building' || voice.routeB.state === 'building') && fresh) {
        return fail(res, 'busy');
      }
      /** The provider copies go first: a failure keeps the record, so the delete can be retried */
      try {
        if (voice.routeA.elevenVoiceId) {
          await deps.eleven.deleteVoice(voice.routeA.elevenVoiceId);
        }
        if (voice.routeB.state !== 'idle') {
          const shared = (await deps.db.listClipStudioVoices()).some(
            (other) => other.id !== voice.id && other.recording.sha256 === voice.recording.sha256,
          );
          if (!shared) {
            await deps.selfhosted.deleteReference(voice.recording.sha256);
          }
        }
      } catch (error) {
        logger.warn(
          `[admin/voices] provider cleanup failed id=${voice.id} failure=${isStudioProviderError(error) ? error.code : 'error'}`,
        );
        return fail(res, 'provider_failed');
      }
      await deps.store.remove(voice.recording.fileName);
      await deps.db.deleteClipStudioVoice(voice.id);
      deps.catalog?.invalidate();
      await audited(req, 'clip_voice.deleted', voice);
      return send(res, 200, { deleted: true });
    }),

    audio: guarded('audio', async (req, res) => {
      const voice = await load(req, res);
      if (!voice) {
        return undefined;
      }
      const kind = (req.params as Record<string, string | undefined>).kind;
      if (!kind || !(STUDIO_AUDIO_KINDS as readonly string[]).includes(kind)) {
        return fail(res, 'invalid_request');
      }
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (kind === 'original') {
        res.setHeader('Content-Type', voice.recording.mime);
        const stream = deps.store.stream(voice.recording.fileName);
        stream.on('error', () => {
          if (!res.headersSent) {
            fail(res, 'storage_failed');
          } else {
            res.destroy();
          }
        });
        stream.pipe(res);
        return undefined;
      }
      const sample = await deps.db.findClipStudioVoiceSample(voice.id, kind as ClipStudioRoute);
      if (!sample) {
        return fail(res, 'not_found');
      }
      res.setHeader('Content-Type', sample.mime);
      return res.status(200).send(Buffer.from(sample.base64, 'base64'));
    }),

    rebuildFailed: guarded('rebuildFailed', async (req, res, config) => {
      if (!config.studioVoices.enabled) {
        return fail(res, 'disabled');
      }
      if (!isAvailable('b')) {
        return fail(res, 'route_unavailable');
      }
      const queued = await rebuildFailedRouteB(
        { ...deps, background, onBuilt: () => deps.catalog?.invalidate() },
        config.studioVoices,
      );
      for (const voice of queued) {
        await audited(req, 'clip_voice.built', voice, { routes: 'b', bulk: true });
      }
      const body: TStudioVoiceRebuildResponse = { queued: queued.map((voice) => voice.id) };
      return send(res, 202, body);
    }),

    service: guarded('service', async (_req, res) =>
      send(res, 200, await deps.selfhosted.health()),
    ),
  };
}
