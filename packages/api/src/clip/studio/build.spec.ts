import { logger, redactMessage } from '@librechat/data-schemas';
import { clipStudioVoicesSchema } from 'librechat-data-provider';
import { fakeDb, fakeEleven, fakeSelfhosted, fakeStore } from './fakes.fixture';
import { StudioProviderError } from './errors';
import { buildStudioVoice } from './build';

const config = clipStudioVoicesSchema.parse({ enabled: true });

async function setup() {
  const db = fakeDb();
  const store = fakeStore();
  const name = await store.save(Buffer.from('recording'), 'wav');
  const created = await db.createClipStudioVoice({
    id: 'studio-ab12cd34',
    label: 'سارا',
    lang: 'fa',
    gender: 'female',
    recording: {
      fileName: name,
      sha256: 'a'.repeat(64),
      mime: 'audio/wav',
      durationSec: 30,
      bytes: 9,
    },
  });
  if (!created.ok) throw new Error('setup');
  const eleven = fakeEleven();
  const selfhosted = fakeSelfhosted();
  return {
    db,
    store,
    eleven,
    selfhosted,
    voice: created.voice,
    deps: { db, store, eleven, selfhosted },
  };
}

describe('buildStudioVoice', () => {
  it('builds both routes, stores both samples and marks the voice ready', async () => {
    const { deps, voice, eleven, selfhosted, db } = await setup();
    const done = await buildStudioVoice(deps, config, voice);
    expect(done).toMatchObject({
      status: 'ready',
      routeA: { state: 'ready', elevenVoiceId: 'ElevenVoice1' },
      routeB: { state: 'ready' },
      hasSample: { a: true, b: true },
    });
    expect(eleven.speak).toHaveBeenCalledWith(
      expect.objectContaining({
        voiceId: 'ElevenVoice1',
        model: 'eleven_v3',
        text: config.sampleTextFa,
      }),
    );
    expect(selfhosted.speak).toHaveBeenCalledWith(
      expect.objectContaining({ sha256: 'a'.repeat(64), piperVoice: 'amir', lang: 'fa' }),
    );
    expect(await db.findClipStudioVoiceSample(voice.id, 'a')).toEqual({
      mime: 'audio/mpeg',
      base64: Buffer.from('mp3-a').toString('base64'),
    });
    expect((await db.findClipStudioVoiceSample(voice.id, 'b'))?.mime).toBe('audio/wav');
  });

  it('keeps route B usable when route A fails, recording a stable code only', async () => {
    const { deps, voice, eleven } = await setup();
    eleven.addVoice.mockRejectedValue(new StudioProviderError('quota'));
    const done = await buildStudioVoice(deps, config, voice);
    expect(done).toMatchObject({
      status: 'ready',
      routeA: { state: 'failed', errorCode: 'quota' },
      routeB: { state: 'ready' },
      hasSample: { a: false, b: true },
    });
  });

  it('logs the failure code in a form the log redaction keeps', async () => {
    const { deps, voice, selfhosted } = await setup();
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
    selfhosted.buildReference.mockRejectedValue(new StudioProviderError('unconfigured'));
    await buildStudioVoice(deps, config, voice, ['b']);
    const line = String(warn.mock.calls.find((c) => String(c[0]).includes('build failed'))?.[0]);
    warn.mockRestore();
    expect(redactMessage(line)).toContain('route=b failure=unconfigured');
  });

  it('logs the status and the service code of a rejection', async () => {
    const { deps, voice, selfhosted } = await setup();
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
    selfhosted.buildReference.mockRejectedValue(
      new StudioProviderError('rejected', { status: 400, detail: 'bad_audio' }),
    );
    await buildStudioVoice(deps, config, voice, ['b']);
    const line = String(warn.mock.calls.find((c) => String(c[0]).includes('build failed'))?.[0]);
    warn.mockRestore();
    expect(redactMessage(line)).toContain('route=b failure=rejected status=400 detail=bad_audio');
  });

  it('keeps route A usable when route B fails, and an unknown error becomes unavailable', async () => {
    const { deps, voice, selfhosted } = await setup();
    selfhosted.buildReference.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5'));
    const done = await buildStudioVoice(deps, config, voice);
    expect(done).toMatchObject({
      status: 'ready',
      routeA: { state: 'ready' },
      routeB: { state: 'failed', errorCode: 'unavailable' },
    });
    expect(JSON.stringify(done)).not.toContain('10.0.0.5');
  });

  it('marks the voice failed when both routes fail, and a retry rebuilds only what was asked', async () => {
    const { deps, voice, eleven, selfhosted } = await setup();
    eleven.addVoice.mockRejectedValueOnce(new StudioProviderError('rejected'));
    selfhosted.speak.mockRejectedValueOnce(new StudioProviderError('timeout'));
    expect(await buildStudioVoice(deps, config, voice)).toMatchObject({ status: 'failed' });
    selfhosted.buildReference.mockClear();
    const retried = await buildStudioVoice(deps, config, voice, ['b']);
    expect(retried).toMatchObject({
      status: 'ready',
      routeA: { state: 'failed' },
      routeB: { state: 'ready' },
    });
    expect(eleven.addVoice).toHaveBeenCalledTimes(1);
    expect(retried?.routeB.errorCode).toBeUndefined();
  });

  it('does not clone twice when only the sample failed on the first try', async () => {
    const { deps, voice, eleven } = await setup();
    eleven.speak.mockRejectedValueOnce(new StudioProviderError('unavailable'));
    await buildStudioVoice(deps, config, voice, ['a']);
    const again = await buildStudioVoice(deps, config, voice, ['a']);
    expect(eleven.addVoice).toHaveBeenCalledTimes(1);
    expect(again?.routeA).toMatchObject({ state: 'ready', elevenVoiceId: 'ElevenVoice1' });
  });

  it('deletes the clone it just made when the voice was removed during the build', async () => {
    const { deps, voice, db, eleven } = await setup();
    eleven.addVoice.mockImplementationOnce(async () => {
      db.rows.delete(voice.id);
      return 'ElevenVoice1';
    });
    await buildStudioVoice(deps, config, voice, ['a']);
    expect(eleven.deleteVoice).toHaveBeenCalledWith('ElevenVoice1');
  });

  it('deletes the clone when its id cannot be stored, so a retry does not clone twice', async () => {
    const { deps, voice, db, eleven } = await setup();
    const update = db.updateClipStudioVoice.bind(db);
    let first = true;
    db.updateClipStudioVoice = async (id, patch) => {
      if (first && patch.routeA?.elevenVoiceId) {
        first = false;
        throw new Error('db down');
      }
      return update(id, patch);
    };
    const done = await buildStudioVoice(deps, config, voice, ['a']);
    expect(eleven.deleteVoice).toHaveBeenCalledWith('ElevenVoice1');
    expect(done?.routeA.state).toBe('failed');
  });

  it('skips a route that is already building', async () => {
    const { deps, voice, db, eleven } = await setup();
    await db.beginClipStudioVoiceRoute(voice.id, 'a');
    await buildStudioVoice(deps, config, voice, ['a']);
    expect(eleven.addVoice).not.toHaveBeenCalled();
  });

  it('uses the English sample text for an English voice', async () => {
    const { deps, voice, db, selfhosted } = await setup();
    await db.updateClipStudioVoice(voice.id, { lang: 'en' });
    await buildStudioVoice(deps, config, { ...voice, lang: 'en' }, ['b']);
    expect(selfhosted.speak).toHaveBeenCalledWith(
      expect.objectContaining({ text: config.sampleTextEn, lang: 'en' }),
    );
  });

  it('re-uploads the recording once and retries when the service lost the reference during a sample', async () => {
    const { deps, voice, selfhosted } = await setup();
    selfhosted.speak.mockRejectedValueOnce(new StudioProviderError('reference_missing'));
    const done = await buildStudioVoice(deps, config, voice, ['b']);
    expect(done).toMatchObject({ routeB: { state: 'ready' } });
    expect(selfhosted.buildReference).toHaveBeenCalledTimes(2);
    expect(selfhosted.speak).toHaveBeenCalledTimes(2);
  });

  it('marks route B failed with the stable code unsupported_lang for a language the service lacks', async () => {
    const { deps, voice, selfhosted } = await setup();
    selfhosted.speak.mockRejectedValue(new StudioProviderError('unsupported_lang'));
    const done = await buildStudioVoice(deps, config, { ...voice, lang: 'en' });
    expect(done).toMatchObject({
      status: 'ready',
      routeA: { state: 'ready' },
      routeB: { state: 'failed', errorCode: 'unsupported_lang' },
    });
    expect(selfhosted.buildReference).toHaveBeenCalledTimes(1);
  });
});
