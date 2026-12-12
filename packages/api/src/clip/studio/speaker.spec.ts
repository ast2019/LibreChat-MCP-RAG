import { clipStudioVoicesSchema } from 'librechat-data-provider';
import { fakeDb, fakeEleven, fakeSelfhosted, fakeStore } from './fakes.fixture';
import { createStudioSpeaker } from './speaker';
import { StudioProviderError } from './errors';

const config = clipStudioVoicesSchema.parse({ enabled: true });

async function setup(patch: object = {}) {
  const db = fakeDb();
  const store = fakeStore();
  const fileName = await store.save(Buffer.from('recording'), 'wav');
  await db.createClipStudioVoice({
    id: 'studio-ab12cd34',
    label: 'x',
    lang: 'fa',
    gender: 'male',
    recording: {
      fileName,
      sha256: 'd'.repeat(64),
      mime: 'audio/wav',
      durationSec: 20,
      bytes: 1,
    },
  });
  await db.updateClipStudioVoice('studio-ab12cd34', {
    published: true,
    chosenRoute: 'a',
    routeA: { state: 'ready', elevenVoiceId: 'EL1' },
    routeB: { state: 'ready' },
    ...patch,
  });
  const eleven = fakeEleven();
  const selfhosted = fakeSelfhosted();
  return {
    speak: createStudioSpeaker({ db, store, eleven, selfhosted }),
    eleven,
    selfhosted,
  };
}
const input = { voice: 'studio-ab12cd34', text: 'سلام', lang: 'fa' as const };

describe('studio speaker', () => {
  it('speaks route A with the cloned voice id', async () => {
    const { speak, eleven } = await setup();
    await speak(config, { ...input, provider: 'elevenlabs' });
    expect(eleven.speak).toHaveBeenCalledWith(
      expect.objectContaining({ voiceId: 'EL1', text: 'سلام' }),
    );
  });

  it('speaks route B through the service with the recording hash', async () => {
    const { speak, selfhosted } = await setup({ chosenRoute: 'b' });
    await speak(config, { ...input, provider: 'selfhosted' });
    expect(selfhosted.speak).toHaveBeenCalledWith(
      expect.objectContaining({ sha256: 'd'.repeat(64) }),
    );
  });

  it.each([
    ['unpublished', { published: false }, 'elevenlabs'],
    ['another route chosen', { chosenRoute: 'b' }, 'elevenlabs'],
    ['route not ready', { routeA: { state: 'failed' } }, 'elevenlabs'],
  ] as const)('refuses a voice that is %s', async (_name, patch, provider) => {
    const { speak, eleven } = await setup(patch);
    await expect(speak(config, { ...input, provider })).rejects.toMatchObject({
      code: 'not_found',
    });
    expect(eleven.speak).not.toHaveBeenCalled();
  });

  it('refuses a deleted voice', async () => {
    const { speak } = await setup();
    await expect(
      speak(config, { ...input, voice: 'studio-ffffffff', provider: 'elevenlabs' }),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  it('uploads the stored recording again once when the service lost the reference, then speaks', async () => {
    const { speak, selfhosted } = await setup({ chosenRoute: 'b' });
    selfhosted.speak.mockRejectedValueOnce(new StudioProviderError('reference_missing'));
    const made = await speak(config, { ...input, provider: 'selfhosted' });
    expect(made.format).toBe('wav');
    expect(selfhosted.buildReference).toHaveBeenCalledTimes(1);
    expect(selfhosted.buildReference).toHaveBeenCalledWith(
      expect.objectContaining({ sha256: 'd'.repeat(64), mime: 'audio/wav' }),
    );
    expect(selfhosted.speak).toHaveBeenCalledTimes(2);
  });

  it('does not retry more than once, and does not re-upload for other failures', async () => {
    const twice = await setup({ chosenRoute: 'b' });
    twice.selfhosted.speak.mockRejectedValue(new StudioProviderError('reference_missing'));
    await expect(twice.speak(config, { ...input, provider: 'selfhosted' })).rejects.toMatchObject({
      code: 'reference_missing',
    });
    expect(twice.selfhosted.buildReference).toHaveBeenCalledTimes(1);
    expect(twice.selfhosted.speak).toHaveBeenCalledTimes(2);

    const other = await setup({ chosenRoute: 'b' });
    other.selfhosted.speak.mockRejectedValue(new StudioProviderError('timeout'));
    await expect(other.speak(config, { ...input, provider: 'selfhosted' })).rejects.toMatchObject({
      code: 'timeout',
    });
    expect(other.selfhosted.buildReference).not.toHaveBeenCalled();
  });
});
