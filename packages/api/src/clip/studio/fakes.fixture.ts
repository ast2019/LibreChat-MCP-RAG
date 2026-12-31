import type {
  ClipStudioRoute,
  ClipStudioSample,
  ClipStudioVoicePatch,
  ClipStudioVoiceRecord,
} from '@librechat/data-schemas';
import type { Readable } from 'node:stream';
import type { ElevenLabsClient } from './elevenlabs';
import type { SelfhostedClient } from './selfhosted';
import type { StudioStore } from './store';
import type { StudioDb } from './types';

/** An in-memory StudioDb with the semantics of the Mongo methods (tests only). */
export function fakeDb(): StudioDb & { rows: Map<string, ClipStudioVoiceRecord> } {
  const rows = new Map<string, ClipStudioVoiceRecord>();
  const samples = new Map<string, ClipStudioSample>();
  const apply = (
    voice: ClipStudioVoiceRecord,
    patch: ClipStudioVoicePatch,
  ): ClipStudioVoiceRecord => {
    const { routeA, routeB, tone, age, baseVoice, ...rest } = patch;
    const next = { ...voice, ...rest } as ClipStudioVoiceRecord;
    if (baseVoice === null) delete next.baseVoice;
    else if (baseVoice) next.baseVoice = baseVoice;
    if (tone === null) delete next.tone;
    else if (tone) next.tone = tone;
    if (age === null) delete next.age;
    else if (age) next.age = age;
    const route = <T extends object>(current: T, change: object): T => {
      const out: Record<string, unknown> = { ...(current as Record<string, unknown>) };
      for (const [k, v] of Object.entries(change)) {
        if (v === null) delete out[k];
        else if (v !== undefined) out[k] = v;
      }
      return out as T;
    };
    if (routeA) next.routeA = route(voice.routeA, routeA);
    if (routeB) next.routeB = route(voice.routeB, routeB);
    return next;
  };
  return {
    rows,
    async createClipStudioVoice(data) {
      if (rows.has(data.id)) return { ok: false, error: { code: 'duplicate_id' } };
      const voice: ClipStudioVoiceRecord = {
        ...data,
        status: 'draft',
        published: false,
        chosenRoute: null,
        routeA: { state: 'idle' },
        routeB: { state: 'idle' },
        hasSample: { a: false, b: false },
      };
      rows.set(data.id, voice);
      return { ok: true, voice };
    },
    async listClipStudioVoices() {
      return [...rows.values()];
    },
    async listPublishedClipStudioVoices() {
      return [...rows.values()].filter((v) => v.published && v.chosenRoute);
    },
    async countClipStudioVoices() {
      return rows.size;
    },
    async findClipStudioVoice(id) {
      return rows.get(id) ?? null;
    },
    async updateClipStudioVoice(id, patch) {
      const found = rows.get(id);
      if (!found) return null;
      const next = apply(found, patch);
      rows.set(id, next);
      return next;
    },
    async beginClipStudioVoiceRoute(id, route) {
      const found = rows.get(id);
      const key = route === 'a' ? 'routeA' : 'routeB';
      if (!found || found[key].state === 'building') return false;
      rows.set(id, {
        ...found,
        status: 'building',
        [key]: { ...found[key], state: 'building', errorCode: undefined } as never,
      });
      return true;
    },
    async setClipStudioVoiceSample(id, route: ClipStudioRoute, sample) {
      const found = rows.get(id);
      if (!found) return false;
      if (sample) samples.set(`${id}|${route}`, sample);
      else samples.delete(`${id}|${route}`);
      rows.set(id, { ...found, hasSample: { ...found.hasSample, [route]: Boolean(sample) } });
      return true;
    },
    async findClipStudioVoiceSample(id, route) {
      return samples.get(`${id}|${route}`) ?? null;
    },
    async deleteClipStudioVoice(id) {
      return rows.delete(id);
    },
    async claimClipStudioVoiceAutoRebuild(id, version, codes) {
      const found = rows.get(id);
      if (
        !found ||
        found.routeB.state !== 'failed' ||
        !codes.includes(found.routeB.errorCode ?? '') ||
        found.routeB.autoRetryVersion === version
      ) {
        return false;
      }
      rows.set(id, {
        ...found,
        status: 'building',
        routeB: { state: 'building', autoRetryVersion: version },
      });
      return true;
    },
  };
}

export const fakeEleven = (): jest.Mocked<ElevenLabsClient> => ({
  addVoice: jest.fn<
    ReturnType<ElevenLabsClient['addVoice']>,
    Parameters<ElevenLabsClient['addVoice']>
  >(async () => 'ElevenVoice1'),
  deleteVoice: jest.fn<
    ReturnType<ElevenLabsClient['deleteVoice']>,
    Parameters<ElevenLabsClient['deleteVoice']>
  >(async () => undefined),
  speak: jest.fn<ReturnType<ElevenLabsClient['speak']>, Parameters<ElevenLabsClient['speak']>>(
    async () => ({ audio: Buffer.from('mp3-a'), format: 'mp3' as const }),
  ),
});

export const fakeSelfhosted = (): jest.Mocked<SelfhostedClient> => ({
  buildReference: jest.fn<
    ReturnType<SelfhostedClient['buildReference']>,
    Parameters<SelfhostedClient['buildReference']>
  >(async () => undefined),
  deleteReference: jest.fn<
    ReturnType<SelfhostedClient['deleteReference']>,
    Parameters<SelfhostedClient['deleteReference']>
  >(async () => undefined),
  speak: jest.fn<ReturnType<SelfhostedClient['speak']>, Parameters<SelfhostedClient['speak']>>(
    async () => ({ audio: Buffer.from('wav-b'), format: 'wav' as const }),
  ),
  health: jest.fn<ReturnType<SelfhostedClient['health']>, Parameters<SelfhostedClient['health']>>(
    async () => ({
      configured: true,
      reachable: true,
      ok: true,
      engine: { torch: '2.6.0+cpu', numpy: '2.4.6', librosa: '0.11.0', checkpoint: true },
      piper: { reachable: true, voices: ['amir', 'ganji'] },
    }),
  ),
});

export function fakeStore(): jest.Mocked<StudioStore> & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  let n = 0;
  return {
    files,
    save: jest.fn(async (data, ext) => {
      n += 1;
      const name = `${String(n).padStart(32, '0')}.${ext}`;
      files.set(name, data);
      return name;
    }),
    read: jest.fn(async (name) => {
      const f = files.get(name);
      if (!f) throw new Error('missing');
      return f;
    }),
    stream: jest.fn<Readable, [string]>(() => {
      throw new Error('not used');
    }),
    remove: jest.fn(async (name) => {
      files.delete(name);
    }),
  };
}
