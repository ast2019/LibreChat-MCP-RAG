import type { StudioFetch } from './errors';
import { StudioProviderError, providerLogMetaOf } from './errors';
import { createSelfhostedClient, getVoicesServiceTarget } from './selfhosted';
import { createElevenLabsClient } from './elevenlabs';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const audio = (type = 'audio/mpeg', status = 200) =>
  new Response(new Uint8Array([1, 2, 3]), { status, headers: { 'content-type': type } });

describe('ElevenLabs client (fake fetch)', () => {
  it('adds a voice with the key in a header and a multipart recording', async () => {
    const fetchFake = jest.fn<ReturnType<StudioFetch>, Parameters<StudioFetch>>(async () =>
      json({ voice_id: 'Voice12345' }),
    );
    const client = createElevenLabsClient({ apiKey: 'sk_secret', fetch: fetchFake });
    const id = await client.addVoice({
      name: 'studio-ab12cd34',
      audio: Buffer.from('rec'),
      mime: 'audio/wav',
    });
    expect(id).toBe('Voice12345');
    const [url, init] = fetchFake.mock.calls[0];
    expect(url).toBe('https://api.elevenlabs.io/v1/voices/add');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['xi-api-key']).toBe('sk_secret');
    const form = init?.body as FormData;
    expect(form.get('name')).toBe('studio-ab12cd34');
    expect(form.get('files')).toBeInstanceOf(Blob);
  });

  it('speaks with the model and settings and returns mp3 bytes', async () => {
    const fetchFake = jest.fn<ReturnType<StudioFetch>, Parameters<StudioFetch>>(async () =>
      audio(),
    );
    const client = createElevenLabsClient({ apiKey: 'k', fetch: fetchFake });
    const made = await client.speak({
      voiceId: 'Voice12345',
      text: 'سلام',
      model: 'eleven_v3',
      stability: 0.4,
      similarity: 0.8,
    });
    expect(made).toEqual({ audio: Buffer.from([1, 2, 3]), format: 'mp3' });
    const [url, init] = fetchFake.mock.calls[0];
    expect(url).toBe(
      'https://api.elevenlabs.io/v1/text-to-speech/Voice12345?output_format=mp3_44100_128',
    );
    expect(JSON.parse(init?.body as string)).toEqual({
      text: 'سلام',
      model_id: 'eleven_v3',
      voice_settings: { stability: 0.4, similarity_boost: 0.8 },
    });
  });

  it('deletes a voice, and treats an already deleted one as done', async () => {
    const fetchFake = jest
      .fn<ReturnType<StudioFetch>, Parameters<StudioFetch>>()
      .mockResolvedValueOnce(json({ status: 'ok' }))
      .mockResolvedValueOnce(json({ detail: 'gone' }, 404));
    const client = createElevenLabsClient({ apiKey: 'k', fetch: fetchFake });
    await client.deleteVoice('Voice12345');
    await client.deleteVoice('Voice12345');
    expect(fetchFake.mock.calls[0][1]?.method).toBe('DELETE');
  });

  it.each([
    [401, 'rejected'],
    [429, 'quota'],
    [422, 'rejected'],
    [500, 'unavailable'],
  ])('maps HTTP %i to the stable code %s without the provider text', async (status, code) => {
    const client = createElevenLabsClient({
      apiKey: 'sk_secret',
      fetch: async () => json({ detail: { message: 'secret provider text sk_secret' } }, status),
    });
    const error = await client
      .speak({ voiceId: 'Voice12345', text: 'x', model: 'm', stability: 0.5, similarity: 0.5 })
      .catch((e: Error) => e);
    expect(error).toMatchObject({ code });
    expect(String((error as Error).message)).not.toMatch(/secret|sk_/);
  });

  it('answers unconfigured without a key, bad_response for a missing voice id, timeout on abort', async () => {
    const fetchFake = jest.fn(async () => json({ voice_id: 7 }));
    await expect(
      createElevenLabsClient({ fetch: fetchFake }).addVoice({
        name: 'n',
        audio: Buffer.from('x'),
        mime: 'audio/wav',
      }),
    ).rejects.toMatchObject({ code: 'unconfigured' });
    expect(fetchFake).not.toHaveBeenCalled();
    await expect(
      createElevenLabsClient({ apiKey: 'k', fetch: fetchFake }).addVoice({
        name: 'n',
        audio: Buffer.from('x'),
        mime: 'audio/wav',
      }),
    ).rejects.toMatchObject({ code: 'bad_response' });
    const slow: StudioFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    await expect(
      createElevenLabsClient({ apiKey: 'k', fetch: slow, timeoutMs: 5 }).deleteVoice('Voice12345'),
    ).rejects.toMatchObject({ code: 'timeout' });
  });
});

describe('self-hosted voices client (fake fetch)', () => {
  const target = { url: 'http://voices:8080', token: 't'.repeat(32) };
  const sha = 'c'.repeat(64);

  it('reads the service from the environment, and needs a long enough token', () => {
    expect(
      getVoicesServiceTarget({
        VOICES_SERVICE_URL: 'http://v:1/',
        VOICES_SERVICE_TOKEN: 't'.repeat(32),
      }),
    ).toEqual({
      url: 'http://v:1',
      token: 't'.repeat(32),
    });
    expect(
      getVoicesServiceTarget({ VOICES_SERVICE_URL: 'http://v:1', VOICES_SERVICE_TOKEN: 'short' }),
    ).toBeNull();
    expect(getVoicesServiceTarget({})).toBeNull();
  });

  it('sends the recording under its hash and speaks with the reference', async () => {
    const fetchFake = jest
      .fn<ReturnType<StudioFetch>, Parameters<StudioFetch>>()
      .mockResolvedValueOnce(json({ ok: true }))
      .mockResolvedValueOnce(audio('audio/wav'));
    const client = createSelfhostedClient({ target, fetch: fetchFake });
    await client.buildReference({ sha256: sha, audio: Buffer.from('rec'), mime: 'audio/wav' });
    const made = await client.speak({ text: 'سلام', lang: 'fa', sha256: sha, piperVoice: 'amir' });
    expect(made.format).toBe('wav');
    expect(fetchFake.mock.calls[0][0]).toBe(`http://voices:8080/v1/reference/${sha}`);
    expect(fetchFake.mock.calls[0][1]?.method).toBe('PUT');
    expect((fetchFake.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${target.token}`,
    );
    expect(JSON.parse(fetchFake.mock.calls[1][1]?.body as string)).toEqual({
      text: 'سلام',
      lang: 'fa',
      reference: sha,
      voice: 'amir',
    });
  });

  it('refuses a bad hash, a missing service and a non-audio answer', async () => {
    const fetchFake = jest.fn(async () => json({ nope: true }));
    const client = createSelfhostedClient({ target, fetch: fetchFake });
    await expect(client.deleteReference('../etc')).rejects.toMatchObject({ code: 'rejected' });
    expect(fetchFake).not.toHaveBeenCalled();
    await expect(
      client.speak({ text: 'x', lang: 'en', sha256: sha, piperVoice: 'amir' }),
    ).rejects.toMatchObject({
      code: 'bad_response',
    });
    await expect(
      createSelfhostedClient({ target: null, fetch: fetchFake }).speak({
        text: 'x',
        lang: 'en',
        sha256: sha,
        piperVoice: 'amir',
      }),
    ).rejects.toMatchObject({ code: 'unconfigured' });
  });

  it('names the service failures by their body code', async () => {
    const speakInput = { text: 'x', lang: 'fa' as const, sha256: sha, piperVoice: 'amir' };
    const missing = createSelfhostedClient({
      target,
      fetch: async () => json({ error: { code: 'reference_missing' } }, 404),
    });
    await expect(missing.speak(speakInput)).rejects.toMatchObject({ code: 'reference_missing' });
    const lang = createSelfhostedClient({
      target,
      fetch: async () => json({ error: { code: 'unsupported_lang' } }, 422),
    });
    await expect(lang.speak({ ...speakInput, lang: 'en' })).rejects.toMatchObject({
      code: 'unsupported_lang',
    });
    const plain = createSelfhostedClient({ target, fetch: async () => json({}, 404) });
    await expect(plain.speak(speakInput)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('keeps the status and the service code of a rejection for the log, never the body text', async () => {
    const rejecting = (body: unknown, status: number) =>
      createSelfhostedClient({ target, fetch: async () => json(body, status) });
    await expect(
      rejecting({ error: { code: 'bad_audio' } }, 400).buildReference({
        sha256: sha,
        audio: Buffer.from('x'),
        mime: 'audio/mpeg',
      }),
    ).rejects.toMatchObject({ code: 'rejected', status: 400, detail: 'bad_audio' });
    const odd = rejecting({ error: { code: 'Secret text here 123' } }, 401);
    const failure = await odd
      .buildReference({ sha256: sha, audio: Buffer.from('x'), mime: 'audio/mpeg' })
      .catch((e: unknown) => e);
    expect(failure).toMatchObject({ code: 'rejected', status: 401, detail: undefined });
    expect(providerLogMetaOf(failure)).toBe(' status=401');
    expect(
      providerLogMetaOf(new StudioProviderError('rejected', { status: 400, detail: 'bad_audio' })),
    ).toBe(' status=400 detail=bad_audio');
  });
});
