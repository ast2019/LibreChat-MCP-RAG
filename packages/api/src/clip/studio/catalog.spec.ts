import { clipToolsSchema } from 'librechat-data-provider';
import type { ClipStudioVoiceRecord } from '@librechat/data-schemas';
import { createStudioCatalog, mergeStudioVoices } from './catalog';
import { resolveClipVoice, voiceEntryProblem } from '../voices';
import { wizardConfigBody } from '../wizard/config';

const record = (over: Partial<ClipStudioVoiceRecord> = {}): ClipStudioVoiceRecord => ({
  id: 'studio-ab12cd34',
  label: 'سارا',
  lang: 'fa',
  gender: 'female',
  tone: 'calm',
  age: 'adult',
  status: 'ready',
  published: true,
  chosenRoute: 'a',
  recording: {
    fileName: 'x.wav',
    sha256: 'a'.repeat(64),
    mime: 'audio/wav',
    durationSec: 30,
    bytes: 10,
  },
  routeA: { state: 'ready', elevenVoiceId: 'el123456' },
  routeB: { state: 'ready' },
  hasSample: { a: true, b: true },
  ...over,
});
const last = (config: { voices: Array<{ revision?: string }> }) =>
  config.voices[config.voices.length - 1];
const on = (extra: object = {}) =>
  clipToolsSchema.parse({ studioVoices: { enabled: true }, ...extra });

describe('mergeStudioVoices', () => {
  it('appends published voices after the yaml voices with the provider of the chosen route', () => {
    const merged = mergeStudioVoices(on(), [
      record(),
      record({ id: 'studio-bbbb1111', chosenRoute: 'b' }),
    ]);
    const ids = merged.voices.map((v) => v.id);
    expect(ids.slice(-2)).toEqual(['studio-ab12cd34', 'studio-bbbb1111']);
    expect(merged.voices.find((v) => v.id === 'studio-ab12cd34')).toMatchObject({
      provider: 'elevenlabs',
      gender: 'female',
      tone: 'calm',
      age: 'adult',
    });
    expect(merged.voices.find((v) => v.id === 'studio-bbbb1111')?.provider).toBe('selfhosted');
  });

  it('never replaces a yaml id', () => {
    const yaml = on({
      voices: [
        {
          id: 'studio-ab12cd34',
          label: 'yaml',
          lang: 'fa',
          provider: 'edge',
          voice: 'fa-IR-DilaraNeural',
        },
      ],
    });
    const merged = mergeStudioVoices(yaml, [record()]);
    expect(merged.voices).toHaveLength(1);
    expect(merged.voices[0].provider).toBe('edge');
  });

  it('hides unpublished voices, voices without a chosen route and routes that are not ready', () => {
    const merged = mergeStudioVoices(on(), [
      record({ published: false }),
      record({ id: 'studio-cccc2222', chosenRoute: null }),
      record({ id: 'studio-dddd3333', routeA: { state: 'failed' } }),
    ]);
    expect(merged.voices).toEqual(on().voices);
  });

  it('returns the config untouched when the lever is off', () => {
    const off = clipToolsSchema.parse({});
    expect(mergeStudioVoices(off, [record()])).toBe(off);
  });

  it('gives a new revision to a new recording or route, and resolves to a studio choice', () => {
    const a = last(mergeStudioVoices(on(), [record()]));
    const b = last(
      mergeStudioVoices(on(), [
        record({ recording: { ...record().recording, sha256: 'b'.repeat(64) } }),
      ]),
    );
    expect(a?.revision).not.toBe(b?.revision);
    const resolved = resolveClipVoice(mergeStudioVoices(on(), [record()]), 'studio-ab12cd34', 'fa');
    expect(resolved).toMatchObject({
      ok: true,
      choice: { provider: 'elevenlabs', voice: 'studio-ab12cd34', lang: 'fa' },
    });
  });

  it('refuses a studio provider on a non-studio id', () => {
    expect(
      voiceEntryProblem({
        id: 'my-voice',
        label: 'x',
        lang: 'fa',
        provider: 'elevenlabs',
        voice: 'my-voice',
      }),
    ).toMatch(/studio/);
  });

  it('shows the wizard no provider name', () => {
    const merged = mergeStudioVoices(on(), [
      record(),
      record({ id: 'studio-bbbb1111', chosenRoute: 'b' }),
    ]);
    const body = wizardConfigBody(
      merged,
      {},
      {
        models: [],
        imageModels: [],
        speech: true,
        higgsfield: false,
      },
    );
    const voices = body.voices.filter((v) => v.id.startsWith('studio-'));
    expect(voices).toHaveLength(2);
    for (const voice of voices) {
      expect(voice).toMatchObject({ provider: 'studio', priceHint: 'paid', hasSample: true });
      expect(voice.model).toBeUndefined();
    }
    expect(JSON.stringify(body)).not.toMatch(/elevenlabs|selfhosted|openvoice|piper/i);
  });

  it('hides studio voices when speech billing is not set up, as paid voices are', () => {
    const merged = mergeStudioVoices(on(), [record()]);
    const body = wizardConfigBody(
      merged,
      {},
      { models: [], imageModels: [], speech: false, higgsfield: false },
    );
    expect(body.voices.some((v) => v.id.startsWith('studio-'))).toBe(false);
  });

  it('leaves the wizard output of a deployment without studio voices as it was', () => {
    const base = clipToolsSchema.parse({});
    const caps = { models: [], imageModels: [], speech: true, higgsfield: false };
    expect(wizardConfigBody(mergeStudioVoices(base, []), {}, caps)).toEqual(
      wizardConfigBody(base, {}, caps),
    );
  });
});

describe('createStudioCatalog', () => {
  it('caches the list, refreshes after invalidate, and keeps the last list when the database fails', async () => {
    let now = 0;
    const listPublished = jest.fn(async () => [record()]);
    const catalog = createStudioCatalog({ listPublished, ttlMs: 1000, now: () => now });
    await catalog.list();
    await catalog.list();
    expect(listPublished).toHaveBeenCalledTimes(1);
    catalog.invalidate();
    await catalog.list();
    expect(listPublished).toHaveBeenCalledTimes(2);
    now = 5000;
    listPublished.mockRejectedValueOnce(new Error('db down'));
    expect(await catalog.list()).toHaveLength(1);
  });
});
