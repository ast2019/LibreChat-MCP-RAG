import fsp from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import type { ClipStudioRoute } from '@librechat/data-schemas';
import type { ClipStudioVoiceSource } from '../wizard/types';
import type { RecordAuditEntry } from '~/admin/audit';
import type { StudioAdminHandlers } from './handlers';
import type { StudioSpeaker } from './speaker';
import type { StudioFetch } from './errors';
import type { StudioDb } from './types';
import type { StudioFs } from './store';
import { createSelfhostedClient, getVoicesServiceTarget } from './selfhosted';
import { createStudioStore, studioVoicesDir } from './store';
import { createStudioVoiceAdminHandlers } from './handlers';
import { createAdminAuditEmitter } from '~/admin/audit';
import { createElevenLabsClient } from './elevenlabs';
import { createStudioCatalog } from './catalog';
import { createStudioSpeaker } from './speaker';

export interface StudioVoices {
  handlers: StudioAdminHandlers;
  /** What the clip wizard reads: the published list and the stored samples */
  wizardSource: ClipStudioVoiceSource;
  /** What narration speaks studio voices with */
  speaker: StudioSpeaker;
}

export interface StudioVoicesDeps {
  db: StudioDb;
  recordAuditEntry?: RecordAuditEntry;
  env?: Record<string, string | undefined>;
  fs?: StudioFs;
  fetch?: StudioFetch;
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
  return {
    handlers: createStudioVoiceAdminHandlers({
      db: deps.db,
      store,
      eleven,
      selfhosted,
      audit,
      catalog,
      availableRoutes: studioRoutesFor(env),
    }),
    wizardSource: {
      catalog,
      sample: (id, route) => deps.db.findClipStudioVoiceSample(id, route),
    },
    speaker: createStudioSpeaker({ db: deps.db, store, eleven, selfhosted }),
  };
}
