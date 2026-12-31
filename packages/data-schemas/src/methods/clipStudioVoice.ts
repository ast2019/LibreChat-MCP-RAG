import type { Model } from 'mongoose';
import type {
  IClipStudioVoice,
  ClipStudioRoute,
  ClipStudioSample,
  ClipStudioVoicePatch,
  ClipStudioVoiceRecord,
  ClipStudioVoiceCreateData,
  ClipStudioVoiceCreateResult,
} from '~/types';

export interface ClipStudioVoiceMethods {
  /** Creates a draft voice; `duplicate_id` when the id is taken. */
  createClipStudioVoice: (data: ClipStudioVoiceCreateData) => Promise<ClipStudioVoiceCreateResult>;
  /** Every voice, newest first, without sample bytes. */
  listClipStudioVoices: () => Promise<ClipStudioVoiceRecord[]>;
  /** The voices that are published and have a chosen route (what the wizard offers). */
  listPublishedClipStudioVoices: () => Promise<ClipStudioVoiceRecord[]>;
  countClipStudioVoices: () => Promise<number>;
  /** The voice, or null when there is none with this id. */
  findClipStudioVoice: (id: string) => Promise<ClipStudioVoiceRecord | null>;
  /** Applies the patch; null when there is no such voice. */
  updateClipStudioVoice: (
    id: string,
    patch: ClipStudioVoicePatch,
  ) => Promise<ClipStudioVoiceRecord | null>;
  /**
   * Marks a route as building unless it already is (one build per route at a time). A build
   * not touched for `staleMs` (default 10 minutes) is taken as dead and can be started again.
   * Resolves false when the voice is missing or the route is busy.
   */
  beginClipStudioVoiceRoute: (
    id: string,
    route: ClipStudioRoute,
    staleMs?: number,
  ) => Promise<boolean>;
  /** Stores (or with null removes) the listening sample of a route. */
  setClipStudioVoiceSample: (
    id: string,
    route: ClipStudioRoute,
    sample: ClipStudioSample | null,
  ) => Promise<boolean>;
  findClipStudioVoiceSample: (
    id: string,
    route: ClipStudioRoute,
  ) => Promise<ClipStudioSample | null>;
  /** Removes the voice; false when there was none. */
  deleteClipStudioVoice: (id: string) => Promise<boolean>;
  /**
   * Marks route B as building again when it failed with one of `codes` and was not already
   * queued again by this `version`; records the version so it happens once per voice per
   * version. Atomic, so two api processes never both claim it. False when nothing matched.
   */
  claimClipStudioVoiceAutoRebuild: (
    id: string,
    version: string,
    codes: readonly string[],
  ) => Promise<boolean>;
}

type Stored = Pick<
  IClipStudioVoice,
  | 'id'
  | 'label'
  | 'lang'
  | 'gender'
  | 'tone'
  | 'age'
  | 'baseVoice'
  | 'status'
  | 'published'
  | 'chosenRoute'
  | 'recording'
  | 'routeA'
  | 'routeB'
  | 'hasSample'
  | 'createdAt'
  | 'updatedAt'
>;

function toRecord(doc: Stored): ClipStudioVoiceRecord {
  return {
    id: doc.id,
    label: doc.label,
    lang: doc.lang,
    gender: doc.gender,
    ...(doc.tone ? { tone: doc.tone } : {}),
    ...(doc.age ? { age: doc.age } : {}),
    ...(doc.baseVoice ? { baseVoice: doc.baseVoice } : {}),
    status: doc.status,
    published: doc.published,
    chosenRoute: doc.chosenRoute ?? null,
    recording: { ...doc.recording },
    routeA: {
      state: doc.routeA?.state ?? 'idle',
      ...(doc.routeA?.errorCode ? { errorCode: doc.routeA.errorCode } : {}),
      ...(doc.routeA?.elevenVoiceId ? { elevenVoiceId: doc.routeA.elevenVoiceId } : {}),
    },
    routeB: {
      state: doc.routeB?.state ?? 'idle',
      ...(doc.routeB?.errorCode ? { errorCode: doc.routeB.errorCode } : {}),
      ...(doc.routeB?.autoRetryVersion ? { autoRetryVersion: doc.routeB.autoRetryVersion } : {}),
    },
    hasSample: { a: Boolean(doc.hasSample?.a), b: Boolean(doc.hasSample?.b) },
    ...(doc.createdAt ? { createdAt: doc.createdAt } : {}),
    ...(doc.updatedAt ? { updatedAt: doc.updatedAt } : {}),
  };
}

/** Sample bytes are read one at a time; lists and lookups leave them out. */
const NO_SAMPLES = { samples: 0 } as const;

export function createClipStudioVoiceMethods(
  mongoose: typeof import('mongoose'),
): ClipStudioVoiceMethods {
  const model = () => mongoose.models.ClipStudioVoice as Model<IClipStudioVoice>;

  async function readMany(filter: Record<string, unknown>): Promise<ClipStudioVoiceRecord[]> {
    const rows = await model().find(filter, NO_SAMPLES).sort({ createdAt: -1 }).lean();
    return rows.map((row) => toRecord(row as unknown as Stored));
  }

  async function createClipStudioVoice(
    data: ClipStudioVoiceCreateData,
  ): Promise<ClipStudioVoiceCreateResult> {
    try {
      const created = await model().create({
        ...data,
        status: 'draft',
        published: false,
        chosenRoute: null,
        routeA: { state: 'idle' },
        routeB: { state: 'idle' },
      });
      return { ok: true, voice: toRecord(created.toObject() as unknown as Stored) };
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        return { ok: false, error: { code: 'duplicate_id' } };
      }
      throw error;
    }
  }

  const listClipStudioVoices = () => readMany({});

  const listPublishedClipStudioVoices = () =>
    readMany({ published: true, chosenRoute: { $in: ['a', 'b'] } });

  const countClipStudioVoices = () => model().countDocuments({});

  async function findClipStudioVoice(id: string): Promise<ClipStudioVoiceRecord | null> {
    const found = await model().findOne({ id }, NO_SAMPLES).lean();
    return found ? toRecord(found as unknown as Stored) : null;
  }

  async function updateClipStudioVoice(
    id: string,
    patch: ClipStudioVoicePatch,
  ): Promise<ClipStudioVoiceRecord | null> {
    const $set: Record<string, unknown> = {};
    const $unset: Record<string, ''> = {};
    for (const key of ['label', 'lang', 'gender', 'status', 'published', 'chosenRoute'] as const) {
      if (patch[key] !== undefined) {
        $set[key] = patch[key];
      }
    }
    for (const key of ['tone', 'age', 'baseVoice'] as const) {
      if (patch[key] === null) {
        $unset[key] = '';
      } else if (patch[key] !== undefined) {
        $set[key] = patch[key];
      }
    }
    const routeFields = (prefix: string, route: { [field: string]: string | null | undefined }) => {
      for (const [field, value] of Object.entries(route)) {
        if (value === null) {
          $unset[`${prefix}.${field}`] = '';
        } else if (value !== undefined) {
          $set[`${prefix}.${field}`] = value;
        }
      }
    };
    if (patch.routeA) {
      routeFields('routeA', { ...patch.routeA });
    }
    if (patch.routeB) {
      routeFields('routeB', { ...patch.routeB });
    }
    const update: Record<string, unknown> = {};
    if (Object.keys($set).length) {
      update.$set = $set;
    }
    if (Object.keys($unset).length) {
      update.$unset = $unset;
    }
    if (!Object.keys(update).length) {
      return findClipStudioVoice(id);
    }
    const found = await model()
      .findOneAndUpdate({ id }, update, { new: true, projection: NO_SAMPLES })
      .lean();
    return found ? toRecord(found as unknown as Stored) : null;
  }

  async function beginClipStudioVoiceRoute(
    id: string,
    route: ClipStudioRoute,
    staleMs = 10 * 60 * 1000,
  ): Promise<boolean> {
    const field = route === 'a' ? 'routeA' : 'routeB';
    const claimed = await model()
      .findOneAndUpdate(
        {
          id,
          $or: [
            { [`${field}.state`]: { $ne: 'building' } },
            { updatedAt: { $lt: new Date(Date.now() - staleMs) } },
          ],
        },
        {
          $set: { [`${field}.state`]: 'building', status: 'building' },
          $unset: { [`${field}.errorCode`]: '' },
        },
        { new: true, projection: { id: 1 } },
      )
      .lean();
    return claimed != null;
  }

  async function setClipStudioVoiceSample(
    id: string,
    route: ClipStudioRoute,
    sample: ClipStudioSample | null,
  ): Promise<boolean> {
    const path = `samples.${route}`;
    const result = await model().updateOne(
      { id },
      sample
        ? { $set: { [path]: sample, [`hasSample.${route}`]: true } }
        : { $unset: { [path]: '' }, $set: { [`hasSample.${route}`]: false } },
    );
    return result.matchedCount > 0;
  }

  async function findClipStudioVoiceSample(
    id: string,
    route: ClipStudioRoute,
  ): Promise<ClipStudioSample | null> {
    const found = await model()
      .findOne({ id }, { [`samples.${route}`]: 1 })
      .lean();
    const sample = found?.samples?.[route];
    return sample?.base64 ? { mime: sample.mime, base64: sample.base64 } : null;
  }

  async function claimClipStudioVoiceAutoRebuild(
    id: string,
    version: string,
    codes: readonly string[],
  ): Promise<boolean> {
    const claimed = await model()
      .findOneAndUpdate(
        {
          id,
          'routeB.state': 'failed',
          'routeB.errorCode': { $in: [...codes] },
          'routeB.autoRetryVersion': { $ne: version },
        },
        {
          $set: {
            'routeB.state': 'building',
            'routeB.autoRetryVersion': version,
            status: 'building',
          },
          $unset: { 'routeB.errorCode': '' },
        },
        { new: true, projection: { id: 1 } },
      )
      .lean();
    return claimed != null;
  }

  async function deleteClipStudioVoice(id: string): Promise<boolean> {
    const result = await model().deleteOne({ id });
    return result.deletedCount > 0;
  }

  return {
    createClipStudioVoice,
    listClipStudioVoices,
    listPublishedClipStudioVoices,
    countClipStudioVoices,
    findClipStudioVoice,
    updateClipStudioVoice,
    beginClipStudioVoiceRoute,
    setClipStudioVoiceSample,
    findClipStudioVoiceSample,
    deleteClipStudioVoice,
    claimClipStudioVoiceAutoRebuild,
  };
}
