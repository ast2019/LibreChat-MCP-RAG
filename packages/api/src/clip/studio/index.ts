import fsp from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { logger } from '@librechat/data-schemas';
import type { AppConfig, ClipStudioRoute } from '@librechat/data-schemas';
import type { TClipStudioVoicesConfig } from 'librechat-data-provider';
import type { ClipStudioVoiceSource } from '../wizard/types';
import type { RecordAuditEntry } from '~/admin/audit';
import type { StudioAdminHandlers } from './handlers';
import type { VoicesDiagnostics } from './probe';
import type { StudioSpeaker } from './speaker';
import type { StudioFetch } from './errors';
import type { StudioDb } from './types';
import type { StudioFs } from './store';
import { createSelfhostedClient, getVoicesServiceTarget } from './selfhosted';
import { createStudioStore, studioVoicesDir } from './store';
import { createStudioVoiceAdminHandlers } from './handlers';
import { createAdminAuditEmitter } from '~/admin/audit';
import { createElevenLabsClient } from './elevenlabs';
import { rebuildRouteBAfterUpgrade } from './rebuild';
import { collectVoicesDiagnostics } from './probe';
import { resolveAppVersions } from '~/app/version';
import { createStudioCatalog } from './catalog';
import { createStudioSpeaker } from './speaker';
import { getClipConfig } from '../config';

export interface StudioVoices {
  handlers: StudioAdminHandlers;
  /** What the clip wizard reads: the published list and the stored samples */
  wizardSource: ClipStudioVoiceSource;
  /** What narration speaks studio voices with */
  speaker: StudioSpeaker;
  /**
   * Run once at start-up: queues route B again for the voices whose route B failed with a code
   * this version may have fixed, once per voice per version. Never throws.
   */
  rebuildAfterUpgrade: (appConfig: AppConfig | undefined) => Promise<string[]>;
  /** The `voices` section of a debug share (unmasked; the share masks it) */
  diagnostics: (appConfig: AppConfig | undefined) => Promise<VoicesDiagnostics>;
}

export interface StudioVoicesDeps {
  db: StudioDb;
  recordAuditEntry?: RecordAuditEntry;
  env?: Record<string, string | undefined>;
  fs?: StudioFs;
  fetch?: StudioFetch;
  /** The running app version; read from VERSION when absent */
  appVersion?: string;
}

const nodeFs: StudioFs = {
  mkdir: (dir, options) => fsp.mkdir(dir, options),
  writeFile: (file, data, options) => fsp.writeFile(file, data, options),
  readFile: (file) => fsp.readFile(file),
  unlink: (file) => fsp.unlink(file),
  createReadStream: (file) => createReadStream(file),
};

/**
 * The routes the back office offers. Route A clones through the hosted provider and needs
 * `ELEVENLABS_API_KEY`; without it only route B (self-hosted) is built, chosen and published.
 */
export function studioRoutesFor(env: Record<string, string | undefined>): ClipStudioRoute[] {
  return env.ELEVENLABS_API_KEY?.trim() ? ['a', 'b'] : ['b'];
}

/** Builds the studio voices from the environment: the keys and URLs are read here, once. */
export function createStudioVoices(deps: StudioVoicesDeps): StudioVoices {
  const env = deps.env ?? process.env;
  const store = createStudioStore({ dir: studioVoicesDir(env), fs: deps.fs ?? nodeFs });
  const eleven = createElevenLabsClient({ apiKey: env.ELEVENLABS_API_KEY, fetch: deps.fetch });
  const selfhosted = createSelfhostedClient({
    target: getVoicesServiceTarget(env),
    fetch: deps.fetch,
  });
  const catalog = createStudioCatalog({ listPublished: deps.db.listPublishedClipStudioVoices });
  const audit = createAdminAuditEmitter({
    recordAuditEntry: deps.recordAuditEntry,
    logPrefix: '[adminVoices]',
  });
  const appVersion = deps.appVersion ?? resolveAppVersions().appVersion;
  const availableRoutes = studioRoutesFor(env);
  const configured = getVoicesServiceTarget(env) != null;
  const background = (work: Promise<unknown>) => {
    work.catch((error: unknown) =>
      logger.error(
        `[admin/voices] route B rebuild failed: ${(error as Error)?.message ?? 'error'}`,
      ),
    );
  };
  const rebuildDeps = {
    db: deps.db,
    store,
    eleven,
    selfhosted,
    background,
    onBuilt: () => catalog.invalidate(),
    recordAuditEntry: deps.recordAuditEntry,
  };
  /** Not without the service: the claim would spend this version's one try on `unconfigured` */
  const rebuildAfterUpgrade = async (settings: TClipStudioVoicesConfig): Promise<string[]> =>
    configured && availableRoutes.includes('b')
      ? rebuildRouteBAfterUpgrade(rebuildDeps, settings, appVersion)
      : [];
  return {
    handlers: createStudioVoiceAdminHandlers({
      db: deps.db,
      store,
      eleven,
      selfhosted,
      audit,
      catalog,
      availableRoutes,
      appVersion,
      rebuildAfterUpgrade,
    }),
    rebuildAfterUpgrade: async (appConfig) => {
      try {
        return await rebuildAfterUpgrade(getClipConfig(appConfig).studioVoices);
      } catch (error) {
        logger.error(
          `[admin/voices] route B upgrade rebuild failed: ${(error as Error)?.message ?? 'error'}`,
        );
        return [];
      }
    },
    diagnostics: (appConfig) =>
      collectVoicesDiagnostics({
        db: deps.db,
        selfhosted,
        configured,
        availableRoutes,
        appVersion,
        config: getClipConfig(appConfig).studioVoices,
        env,
      }),
    wizardSource: {
      catalog,
      sample: (id, route) => deps.db.findClipStudioVoiceSample(id, route),
    },
    speaker: createStudioSpeaker({ db: deps.db, store, eleven, selfhosted }),
  };
}
