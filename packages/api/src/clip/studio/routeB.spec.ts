import { clipStudioVoicesSchema } from 'librechat-data-provider';
import type { ClipStudioVoiceRecord } from '@librechat/data-schemas';
import type { StudioFetch } from './errors';
import { convertsFromAnotherGender, resolveBaseVoice, routeBText } from './baseVoice';
import { fakeDb, fakeEleven, fakeSelfhosted, fakeStore } from './fakes.fixture';
import { rebuildFailedRouteB, rebuildRouteBAfterUpgrade } from './rebuild';
import { createSelfhostedClient } from './selfhosted';
import { collectVoicesDiagnostics } from './probe';
import { createStudioSpeaker } from './speaker';
import { buildStudioVoice } from './build';

const config = clipStudioVoicesSchema.parse({ enabled: true });

async function setup() {
  const db = fakeDb();
  const store = fakeStore();
  const eleven = fakeEleven();
  const selfhosted = fakeSelfhosted();
  const pending: Promise<unknown>[] = [];
  const recordAuditEntry = jest.fn(async () => undefined);
  const add = async (
    id: string,
    over: Partial<ClipStudioVoiceRecord> = {},
  ): Promise<ClipStudioVoiceRecord> => {
    const fileName = await store.save(Buffer.from(`rec-${id}`), 'wav');
    const created = await db.createClipStudioVoice({
      id,
      label: id,
      lang: 'fa',
      gender: 'female',
      recording: { fileName, sha256: 'a'.repeat(64), mime: 'audio/wav', durationSec: 30, bytes: 9 },
    });
    if (!created.ok) throw new Error('setup');
    const voice = { ...created.voice, ...over } as ClipStudioVoiceRecord;
    db.rows.set(id, voice);
    return voice;
  };
  const deps = {
    db,
    store,
    eleven,
    selfhosted,
    background: (work: Promise<unknown>) => pending.push(work),
    recordAuditEntry,
  };
  const settle = () => Promise.all(pending.splice(0));
  return { db, store, eleven, selfhosted, add, deps, settle, recordAuditEntry };
}

const failedB = (errorCode: string, extra: object = {}) => ({
  status: 'failed' as const,
  routeB: { state: 'failed' as const, errorCode, ...extra },
});

describe('route B after an upgrade', () => {
  it('queues the voices whose route B failed with a fixed code, once per version, and audits each', async () => {
    const s = await setup();
    await s.add('studio-bad-audio', failedB('rejected'));
    await s.add('studio-down', failedB('unavailable'));
    await s.add('studio-slow', failedB('timeout'));
    await s.add('studio-quota', failedB('quota'));
    await s.add('studio-en', { ...failedB('rejected'), lang: 'en' });
    await s.add('studio-ready', { status: 'ready', routeB: { state: 'ready' } });
    await s.add('studio-old-try', failedB('rejected', { autoRetryVersion: '0.40.74' }));

    const queued = await rebuildRouteBAfterUpgrade(s.deps, config, '0.40.74');
    expect(queued.sort()).toEqual(['studio-bad-audio', 'studio-down', 'studio-slow']);
    await s.settle();
    expect(s.db.rows.get('studio-bad-audio')?.routeB).toMatchObject({
      state: 'ready',
      autoRetryVersion: '0.40.74',
    });
    expect(s.db.rows.get('studio-quota')?.routeB.state).toBe('failed');
    expect(s.selfhosted.buildReference).toHaveBeenCalledTimes(3);
    expect(s.recordAuditEntry).toHaveBeenCalledTimes(3);
    expect(s.recordAuditEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'clip_voice.auto_rebuilt',
        actor: expect.objectContaining({ type: 'system' }),
        target: expect.objectContaining({ type: 'clip_voice', id: 'studio-bad-audio' }),
        metadata: { route: 'b', version: '0.40.74', previousCode: 'rejected' },
      }),
    );

    /** Failing again in this version is left alone; the next version tries once more */
    s.selfhosted.buildReference.mockRejectedValue(new Error('still broken'));
    s.db.rows.set('studio-bad-audio', {
      ...s.db.rows.get('studio-bad-audio')!,
      ...failedB('unavailable', { autoRetryVersion: '0.40.74' }),
    });
    expect(await rebuildRouteBAfterUpgrade(s.deps, config, '0.40.74')).toEqual([]);
    expect((await rebuildRouteBAfterUpgrade(s.deps, config, '0.40.75')).sort()).toEqual([
      'studio-bad-audio',
      'studio-old-try',
    ]);
    await s.settle();
  });

  it('never rebuilds the published route, when studio voices are off, or without a version', async () => {
    const s = await setup();
    await s.add('studio-live', { ...failedB('rejected'), published: true, chosenRoute: 'b' });
    await s.add('studio-other', failedB('rejected'));
    expect(
      await rebuildRouteBAfterUpgrade(s.deps, { ...config, enabled: false }, '0.40.74'),
    ).toEqual([]);
    expect(await rebuildRouteBAfterUpgrade(s.deps, config, '0.0.0')).toEqual([]);
    expect(await rebuildRouteBAfterUpgrade(s.deps, config, '0.40.74')).toEqual(['studio-other']);
    await s.settle();
  });

  it('the «rebuild all» button queues every failed route B but an unsupported language or a busy one', async () => {
    const s = await setup();
    await s.add('studio-quota', failedB('quota'));
    await s.add('studio-done-once', failedB('rejected', { autoRetryVersion: '0.40.74' }));
    await s.add('studio-lang', failedB('unsupported_lang'));
    await s.add('studio-busy', { status: 'building', routeB: { state: 'building' } });
    const queued = await rebuildFailedRouteB(s.deps, config);
    expect(queued.map((v) => v.id).sort()).toEqual(['studio-done-once', 'studio-quota']);
    await s.settle();
    expect(s.db.rows.get('studio-quota')?.routeB.state).toBe('ready');
    expect(s.db.rows.get('studio-lang')?.routeB.state).toBe('failed');
  });
});

describe('route B base voice and text', () => {
  it('picks the voice own choice, else the one for its gender, else piperVoice', () => {
    const byGender = clipStudioVoicesSchema.parse({
      selfhosted: { piperVoice: 'amir', baseVoiceByGender: { male: 'ganji' } },
    });
    expect(resolveBaseVoice(byGender, { gender: 'male' })).toBe('ganji');
    expect(resolveBaseVoice(byGender, { gender: 'female' })).toBe('amir');
    expect(resolveBaseVoice(byGender, { gender: 'male', baseVoice: 'amir' })).toBe('amir');
    expect(resolveBaseVoice(byGender, { gender: 'female', baseVoice: 'nope' })).toBe('amir');
    expect(resolveBaseVoice(config, { gender: 'female' })).toBe('amir');
  });

  it('marks a female recording converted from a male base voice (none female is bundled)', () => {
    expect(convertsFromAnotherGender({ gender: 'female' }, 'amir')).toBe(true);
    expect(convertsFromAnotherGender({ gender: 'male' }, 'amir')).toBe(false);
  });

  it('prepares Persian text like the other Persian voices: digits and dates in words', () => {
    const text = routeBText('سال ۱۴۰۳ و 25 درصد', 'fa');
    expect(text).not.toMatch(/[0-9۰-۹]/);
    expect(text).toContain('بیست و پنج');
    expect(routeBText('In 2024', 'en')).toBe('In 2024');
  });

  it('builds the sample with the base voice, the prepared text and the configured timeout', async () => {
    const s = await setup();
    const voice = await s.add('studio-male', { gender: 'male', baseVoice: 'ganji' });
    const custom = clipStudioVoicesSchema.parse({
      enabled: true,
      sampleTextFa: 'سلام، امروز ۱۲ خبر داریم و همه خوب است.',
      selfhosted: { timeoutSec: 300 },
    });
    await buildStudioVoice(s.deps, custom, voice, ['b']);
    expect(s.selfhosted.buildReference).toHaveBeenCalledWith(
      expect.objectContaining({ timeoutMs: 300_000 }),
    );
    const spoken = s.selfhosted.speak.mock.calls[0][0];
    expect(spoken).toMatchObject({ piperVoice: 'ganji', timeoutMs: 300_000 });
    expect(spoken.text).toContain('دوازده');
    expect(spoken.text).not.toMatch(/[0-9۰-۹]/);
  });

  it('narration speaks a published route B voice with its base voice and the configured timeout', async () => {
    const s = await setup();
    await s.add('studio-pub', {
      published: true,
      chosenRoute: 'b',
      status: 'ready',
      routeB: { state: 'ready' },
    });
    const speaker = createStudioSpeaker({
      db: s.db,
      store: s.store,
      eleven: s.eleven,
      selfhosted: s.selfhosted,
    });
    const tuned = clipStudioVoicesSchema.parse({
      selfhosted: { timeoutSec: 200, baseVoiceByGender: { female: 'ganji' } },
    });
    await speaker(tuned, { voice: 'studio-pub', provider: 'selfhosted', text: 'سلام', lang: 'fa' });
    expect(s.selfhosted.speak).toHaveBeenCalledWith(
      expect.objectContaining({ piperVoice: 'ganji', timeoutMs: 200_000 }),
    );
  });
});

describe('self-hosted client deadline and deep health', () => {
  const target = { url: 'http://voices:3400', token: 't'.repeat(32) };
  const sha = 'c'.repeat(64);
  const reply = (body: unknown, status = 200, type = 'application/json') =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': type },
    });

  it('sends its budget as X-Request-Timeout-Ms so the service queue answers first', async () => {
    const fetchFake = jest
      .fn<ReturnType<StudioFetch>, Parameters<StudioFetch>>()
      .mockResolvedValueOnce(reply({ ok: true }))
      .mockResolvedValueOnce(reply('RIFF', 200, 'audio/wav'));
    const client = createSelfhostedClient({ target, fetch: fetchFake });
    await client.buildReference({
      sha256: sha,
      audio: Buffer.from('x'),
      mime: 'audio/wav',
      timeoutMs: 240_000,
    });
    await client.speak({ text: 'سلام', lang: 'fa', sha256: sha, piperVoice: 'amir' });
    const headers = (i: number) => fetchFake.mock.calls[i][1]?.headers as Record<string, string>;
    expect(headers(0)['X-Request-Timeout-Ms']).toBe('240000');
    expect(headers(1)['X-Request-Timeout-Ms']).toBe('120000');
  });

  it('gives up at the configured timeout, not a fixed one', async () => {
    jest.useFakeTimers();
    try {
      const fetchFake = jest.fn<ReturnType<StudioFetch>, Parameters<StudioFetch>>(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      );
      const client = createSelfhostedClient({ target, fetch: fetchFake });
      const pending = client.speak({
        text: 'x',
        lang: 'fa',
        sha256: sha,
        piperVoice: 'amir',
        timeoutMs: 5_000,
      });
      const caught = pending.catch((error: unknown) => error);
      await jest.advanceTimersByTimeAsync(5_001);
      expect(await caught).toMatchObject({ code: 'timeout' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('reads the deep health with the token and keeps versions only', async () => {
    const fetchFake = jest.fn<ReturnType<StudioFetch>, Parameters<StudioFetch>>(async () =>
      reply({
        ok: true,
        engine: { torch: '2.6.0+cpu', numpy: '2.4.6', librosa: '0.11.0', checkpoint: true },
        piper: { reachable: true, voices: ['amir', 'ganji', '../etc'] },
      }),
    );
    const client = createSelfhostedClient({ target, fetch: fetchFake });
    expect(await client.health()).toEqual({
      configured: true,
      reachable: true,
      ok: true,
      engine: { torch: '2.6.0+cpu', numpy: '2.4.6', librosa: '0.11.0', checkpoint: true },
      piper: { reachable: true, voices: ['amir', 'ganji'] },
    });
    expect(fetchFake.mock.calls[0][0]).toBe('http://voices:3400/health?deep=1');
    expect((fetchFake.mock.calls[0][1]?.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${target.token}`,
    );
  });

  it('reports an unconfigured, refused or old service without throwing', async () => {
    expect(await createSelfhostedClient({ target: null }).health()).toMatchObject({
      configured: false,
      ok: false,
      errorCode: 'unconfigured',
    });
    const refused = createSelfhostedClient({
      target,
      fetch: async () => reply({ error: { code: 'unauthorized' } }, 401),
    });
    expect(await refused.health()).toMatchObject({ reachable: false, errorCode: 'rejected' });
    const old = createSelfhostedClient({
      target,
      fetch: async () => reply({ error: { code: 'not_found' } }, 404),
    });
    expect(await old.health()).toMatchObject({ reachable: false, errorCode: 'not_found' });
  });
});

describe('voices debug section', () => {
  it('counts route B by state and code and gives hints', async () => {
    const s = await setup();
    await s.add('studio-1', failedB('rejected'));
    await s.add('studio-2', {
      status: 'ready',
      routeB: { state: 'ready', autoRetryVersion: '0.40.74' },
    });
    const out = await collectVoicesDiagnostics({
      db: s.db,
      selfhosted: s.selfhosted,
      configured: true,
      availableRoutes: ['b'],
      appVersion: '0.40.74',
      config,
      env: { VOICES_SERVICE_URL: 'http://voices:3400' },
    });
    expect(out).toMatchObject({
      configured: true,
      urlHost: 'voices',
      routeB: {
        total: 2,
        states: { failed: 1, ready: 1 },
        failures: { rejected: 1 },
        rebuiltThisVersion: 1,
      },
      health: { ok: true },
    });
    expect(out.hints.join(' ')).toContain('ساخت دوبارهٔ همه');
  });

  it('names a missing service, a refused token and a broken image', async () => {
    const s = await setup();
    const base = {
      db: s.db,
      availableRoutes: ['b' as const],
      appVersion: '0.40.74',
      config,
      env: {},
    };
    const none = await collectVoicesDiagnostics({
      ...base,
      selfhosted: s.selfhosted,
      configured: false,
    });
    expect(none.hints.join(' ')).toMatch(/VOICES_SERVICE_URL/);
    s.selfhosted.health.mockResolvedValueOnce({
      configured: true,
      reachable: false,
      ok: false,
      errorCode: 'rejected',
    });
    const refused = await collectVoicesDiagnostics({
      ...base,
      selfhosted: s.selfhosted,
      configured: true,
    });
    expect(refused.hints.join(' ')).toMatch(/refused the token/);
    s.selfhosted.health.mockResolvedValueOnce({
      configured: true,
      reachable: true,
      ok: false,
      engine: { checkpoint: false },
      piper: { reachable: false },
    });
    const broken = await collectVoicesDiagnostics({
      ...base,
      selfhosted: s.selfhosted,
      configured: true,
    });
    expect(broken.hints.join(' ')).toMatch(/converter did not load/);
    expect(broken.hints.join(' ')).toMatch(/cannot reach the piper service/);
  });
});
