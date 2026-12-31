import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { ClipStudioVoiceMethods } from './clipStudioVoice';
import type { ClipStudioVoiceCreateData } from '~/types';
import { createClipStudioVoiceModel } from '~/models/clipStudioVoice';
import { createClipStudioVoiceMethods } from './clipStudioVoice';

let server: MongoMemoryServer;
let methods: ClipStudioVoiceMethods;

const data = (id: string, label = 'سارا'): ClipStudioVoiceCreateData => ({
  id,
  label,
  lang: 'fa',
  gender: 'female',
  tone: 'calm',
  age: 'adult',
  recording: {
    fileName: `${id}.wav`,
    sha256: 'a'.repeat(64),
    mime: 'audio/wav',
    durationSec: 42,
    bytes: 1000,
    sampleRate: 44100,
  },
});

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri());
  createClipStudioVoiceModel(mongoose);
  methods = createClipStudioVoiceMethods(mongoose);
});

afterAll(async () => {
  await mongoose.disconnect();
  await server.stop();
});

afterEach(async () => {
  await mongoose.models.ClipStudioVoice.deleteMany({});
});

describe('clip studio voices', () => {
  it('creates a draft that is not published and answers null for an unknown id', async () => {
    const created = await methods.createClipStudioVoice(data('studio-sara'));
    expect(created.ok).toBe(true);
    const found = await methods.findClipStudioVoice('studio-sara');
    expect(found).toMatchObject({
      id: 'studio-sara',
      status: 'draft',
      published: false,
      chosenRoute: null,
      routeA: { state: 'idle' },
      routeB: { state: 'idle' },
      hasSample: { a: false, b: false },
    });
    expect(await methods.findClipStudioVoice('studio-none')).toBeNull();
  });

  it('refuses a duplicate id with a typed result', async () => {
    await methods.createClipStudioVoice(data('studio-sara'));
    const again = await methods.createClipStudioVoice(data('studio-sara'));
    expect(again).toEqual({ ok: false, error: { code: 'duplicate_id' } });
    expect(await methods.countClipStudioVoices()).toBe(1);
  });

  it('updates metadata, clears optional fields and keeps untouched route fields', async () => {
    await methods.createClipStudioVoice(data('studio-sara'));
    await methods.updateClipStudioVoice('studio-sara', {
      routeA: { state: 'ready', elevenVoiceId: 'el_1' },
    });
    const updated = await methods.updateClipStudioVoice('studio-sara', {
      label: 'سارا ۲',
      tone: null,
      routeA: { errorCode: 'quota' },
    });
    expect(updated).toMatchObject({
      label: 'سارا ۲',
      routeA: { state: 'ready', elevenVoiceId: 'el_1', errorCode: 'quota' },
    });
    expect(updated?.tone).toBeUndefined();
    const cleared = await methods.updateClipStudioVoice('studio-sara', {
      routeA: { errorCode: null },
    });
    expect(cleared?.routeA.errorCode).toBeUndefined();
    expect(await methods.updateClipStudioVoice('studio-none', { label: 'x' })).toBeNull();
  });

  it('stores samples apart from the record and reports which exist', async () => {
    await methods.createClipStudioVoice(data('studio-sara'));
    expect(
      await methods.setClipStudioVoiceSample('studio-sara', 'a', {
        mime: 'audio/mpeg',
        base64: 'QQ==',
      }),
    ).toBe(true);
    const found = await methods.findClipStudioVoice('studio-sara');
    expect(found?.hasSample).toEqual({ a: true, b: false });
    expect(JSON.stringify(found)).not.toContain('QQ==');
    expect(await methods.findClipStudioVoiceSample('studio-sara', 'a')).toEqual({
      mime: 'audio/mpeg',
      base64: 'QQ==',
    });
    expect(await methods.findClipStudioVoiceSample('studio-sara', 'b')).toBeNull();
    await methods.setClipStudioVoiceSample('studio-sara', 'a', null);
    expect((await methods.findClipStudioVoice('studio-sara'))?.hasSample.a).toBe(false);
    expect(await methods.setClipStudioVoiceSample('studio-none', 'a', null)).toBe(false);
  });

  it('lists only published voices with a chosen route for the catalogue', async () => {
    await methods.createClipStudioVoice(data('studio-one'));
    await methods.createClipStudioVoice(data('studio-two'));
    await methods.createClipStudioVoice(data('studio-three'));
    await methods.updateClipStudioVoice('studio-one', { published: true, chosenRoute: 'a' });
    await methods.updateClipStudioVoice('studio-two', { published: true });
    expect((await methods.listPublishedClipStudioVoices()).map((v) => v.id)).toEqual([
      'studio-one',
    ]);
    expect(await methods.listClipStudioVoices()).toHaveLength(3);
  });

  it('claims a route build once at a time', async () => {
    await methods.createClipStudioVoice(data('studio-sara'));
    expect(await methods.beginClipStudioVoiceRoute('studio-sara', 'a')).toBe(true);
    expect(await methods.beginClipStudioVoiceRoute('studio-sara', 'a')).toBe(false);
    expect(await methods.beginClipStudioVoiceRoute('studio-sara', 'b')).toBe(true);
    await methods.updateClipStudioVoice('studio-sara', {
      routeA: { state: 'failed', errorCode: 'x' },
    });
    expect(await methods.beginClipStudioVoiceRoute('studio-sara', 'a')).toBe(true);
    expect((await methods.findClipStudioVoice('studio-sara'))?.routeA.errorCode).toBeUndefined();
    expect(await methods.beginClipStudioVoiceRoute('studio-none', 'a')).toBe(false);
  });

  it('claims an automatic route B rebuild once per version, only for the given failure codes', async () => {
    await methods.createClipStudioVoice(data('studio-sara'));
    await methods.updateClipStudioVoice('studio-sara', {
      status: 'failed',
      routeB: { state: 'failed', errorCode: 'rejected' },
    });
    const codes = ['rejected', 'unavailable', 'timeout'];
    expect(await methods.claimClipStudioVoiceAutoRebuild('studio-sara', '0.40.74', ['quota'])).toBe(
      false,
    );
    const [first, second] = await Promise.all([
      methods.claimClipStudioVoiceAutoRebuild('studio-sara', '0.40.74', codes),
      methods.claimClipStudioVoiceAutoRebuild('studio-sara', '0.40.74', codes),
    ]);
    expect([first, second].filter(Boolean)).toHaveLength(1);
    const claimed = await methods.findClipStudioVoice('studio-sara');
    expect(claimed?.status).toBe('building');
    expect(claimed?.routeB).toEqual({ state: 'building', autoRetryVersion: '0.40.74' });

    /** Failing again in the same version is not claimed again; a newer version may */
    await methods.updateClipStudioVoice('studio-sara', {
      routeB: { state: 'failed', errorCode: 'unavailable' },
    });
    expect(await methods.claimClipStudioVoiceAutoRebuild('studio-sara', '0.40.74', codes)).toBe(
      false,
    );
    expect(await methods.claimClipStudioVoiceAutoRebuild('studio-sara', '0.40.75', codes)).toBe(
      true,
    );
    expect(await methods.claimClipStudioVoiceAutoRebuild('studio-none', '0.40.75', codes)).toBe(
      false,
    );
  });

  it('keeps a base voice choice and clears it with null', async () => {
    await methods.createClipStudioVoice({ ...data('studio-sara'), baseVoice: 'ganji' });
    expect((await methods.findClipStudioVoice('studio-sara'))?.baseVoice).toBe('ganji');
    const cleared = await methods.updateClipStudioVoice('studio-sara', { baseVoice: null });
    expect(cleared?.baseVoice).toBeUndefined();
  });

  it('deletes a voice and reports whether there was one', async () => {
    await methods.createClipStudioVoice(data('studio-sara'));
    expect(await methods.deleteClipStudioVoice('studio-sara')).toBe(true);
    expect(await methods.deleteClipStudioVoice('studio-sara')).toBe(false);
  });
});
