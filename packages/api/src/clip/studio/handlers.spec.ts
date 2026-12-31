import { Readable } from 'node:stream';
import type { Response } from 'express';
import type { ReceivedUpload } from './multipart';
import type { ServerRequest } from '~/types';
import { fakeDb, fakeEleven, fakeSelfhosted, fakeStore } from './fakes.fixture';
import { createStudioVoices, studioRoutesFor } from './index';
import { createStudioVoiceAdminHandlers } from './handlers';
import { StudioProviderError } from './errors';
import { wav } from '../audio.fixture';

const settings = { enabled: true, minSeconds: 10, maxSeconds: 60, maxVoices: 2, maxUploadMb: 1 };
const reqOf = (over: Record<string, unknown> = {}, studioVoices: object = settings) =>
  ({
    user: { id: 'admin1', name: 'Admin' },
    config: { config: { clipTools: { studioVoices } } },
    params: {},
    body: {},
    ...over,
  }) as unknown as ServerRequest;

function resOf() {
  const out: { status?: number; body?: unknown; headers: Record<string, string>; sent?: Buffer } = {
    headers: {},
  };
  const res = {
    status(code: number) {
      out.status = code;
      return res;
    },
    json(body: unknown) {
      out.body = body;
      return res;
    },
    send(data: Buffer) {
      out.sent = data;
      return res;
    },
    setHeader(name: string, value: string) {
      out.headers[name] = value;
    },
    headersSent: false,
  };
  return { res: res as unknown as Response, out };
}

const upload = (fields: Record<string, string> = {}, file: Buffer = wav(20)): ReceivedUpload => ({
  ok: true,
  fields: { label: 'سارا', lang: 'fa', gender: 'female', ...fields },
  file,
});

function setup(
  readUpload?: () => Promise<ReceivedUpload>,
  availableRoutes?: readonly ('a' | 'b')[],
  extra: Partial<Parameters<typeof createStudioVoiceAdminHandlers>[0]> = {},
) {
  const db = fakeDb();
  const store = fakeStore();
  const eleven = fakeEleven();
  const selfhosted = fakeSelfhosted();
  const audit = jest.fn(async (_req: ServerRequest, _event: object) => undefined);
  const catalog = { list: jest.fn(), invalidate: jest.fn() };
  const pending: Promise<unknown>[] = [];
  let n = 0;
  const handlers = createStudioVoiceAdminHandlers({
    db,
    store,
    eleven,
    selfhosted,
    audit,
    catalog,
    readUpload: readUpload ?? (async () => upload()),
    background: (work) => pending.push(work),
    newId: () => `studio-${String(++n).padStart(8, '0')}`,
    ...(availableRoutes ? { availableRoutes } : {}),
    ...extra,
  });
  const call = async (name: keyof typeof handlers, req: ServerRequest) => {
    const { res, out } = resOf();
    await handlers[name](req, res);
    return out;
  };
  return { handlers, db, store, eleven, selfhosted, audit, catalog, call, pending };
}

const withId = (id: string, body: unknown = {}, params: object = {}) =>
  reqOf({ params: { id, ...params }, body });

async function uploaded(s: ReturnType<typeof setup>) {
  const out = await s.call('create', reqOf());
  return (out.body as { id: string }).id;
}

describe('studio voice admin handlers', () => {
  it('creates a voice from a valid recording, stores it privately and audits the upload', async () => {
    const s = setup();
    const out = await s.call('create', reqOf());
    expect(out.status).toBe(201);
    expect(out.body).toMatchObject({
      id: 'studio-00000001',
      label: 'سارا',
      status: 'draft',
      published: false,
      recording: { durationSec: 20 },
    });
    expect(JSON.stringify(out.body)).not.toMatch(/fileName|\.wav/);
    expect(s.store.save).toHaveBeenCalledWith(expect.any(Buffer), 'wav');
    expect(s.audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'clip_voice.uploaded',
        target: expect.objectContaining({ id: 'studio-00000001' }),
      }),
    );
  });

  it.each([
    ['not audio', upload({}, Buffer.from('hello'.repeat(500))), 422, 'invalid_audio'],
    ['too short', upload({}, wav(3)), 422, 'audio_too_short'],
    ['too long', upload({}, wav(100)), 422, 'audio_too_long'],
    ['bad gender', upload({ gender: 'robot' }), 400, 'invalid_request'],
    ['unknown tone', upload({ tone: 'nonsense' }), 400, 'invalid_request'],
    [
      'oversize',
      { ok: false, code: 'upload_too_large' } as ReceivedUpload,
      413,
      'upload_too_large',
    ],
  ])('refuses a recording that is %s and stores nothing', async (_name, received, status, code) => {
    const s = setup(async () => received);
    const out = await s.call('create', reqOf());
    expect(out).toMatchObject({ status, body: { error: { code } } });
    expect(s.store.save).not.toHaveBeenCalled();
    expect(s.audit).not.toHaveBeenCalled();
    expect(s.db.rows.size).toBe(0);
  });

  it('refuses when the lever is off or the voice limit is reached', async () => {
    const s = setup();
    expect((await s.call('create', reqOf({}, { ...settings, enabled: false }))).status).toBe(403);
    await s.call('create', reqOf());
    await s.call('create', reqOf());
    expect(await s.call('create', reqOf())).toMatchObject({
      status: 409,
      body: { error: { code: 'limit_reached' } },
    });
  });

  it('lists voices with the limits and reports whether the lever is on', async () => {
    const s = setup();
    await s.call('create', reqOf());
    const out = await s.call('list', reqOf());
    expect(out.body).toMatchObject({
      enabled: true,
      availableRoutes: ['a', 'b'],
      voices: [{ id: 'studio-00000001' }],
      limits: { maxVoices: 2 },
    });
    expect((await s.call('list', reqOf({}, { enabled: false }))).body).toMatchObject({
      enabled: false,
    });
  });

  it('shows the base voice of route B, the app version and a rebuild after upgrade', async () => {
    const rebuildAfterUpgrade = jest.fn(async () => []);
    const s = setup(undefined, ['b'], { appVersion: '0.40.74', rebuildAfterUpgrade });
    const id = await uploaded(s);
    s.db.rows.set(id, {
      ...s.db.rows.get(id)!,
      routeB: { state: 'ready', autoRetryVersion: '0.40.74' },
    });
    const out = await s.call('list', reqOf());
    expect(out.body).toMatchObject({
      appVersion: '0.40.74',
      voices: [{ id, routes: { b: { baseVoice: 'amir', autoRebuiltFor: '0.40.74' } } }],
    });
    await s.call('list', reqOf());
    /** Once per process, in the background */
    expect(rebuildAfterUpgrade).toHaveBeenCalledTimes(1);
    expect(rebuildAfterUpgrade).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }));
  });

  it('keeps a base voice chosen at upload, changes it, and goes back to the gender default with null', async () => {
    const s = setup(async () => upload({ gender: 'male', baseVoice: 'ganji' }));
    const id = await uploaded(s);
    expect((await s.call('get', withId(id))).body).toMatchObject({
      baseVoice: 'ganji',
      routes: { b: { baseVoice: 'ganji' } },
    });
    const cleared = await s.call('update', withId(id, { baseVoice: null }));
    expect(cleared.body).toMatchObject({ routes: { b: { baseVoice: 'amir' } } });
    expect((cleared.body as { baseVoice?: string }).baseVoice).toBeUndefined();
    expect((await s.call('update', withId(id, { baseVoice: 'gyro' }))).status).toBe(400);
    expect((await s.call('create', reqOf())).status).toBe(201);
  });

  it('refuses a base voice that is not bundled at upload', async () => {
    const s = setup(async () => upload({ baseVoice: 'magnoliasis' }));
    expect((await s.call('create', reqOf())).status).toBe(400);
  });

  it('rebuilds every failed route B at once and audits each', async () => {
    const s = setup(undefined, ['b']);
    const failed = await uploaded(s);
    const ready = await uploaded(s);
    s.db.rows.set(failed, {
      ...s.db.rows.get(failed)!,
      status: 'failed',
      routeB: { state: 'failed', errorCode: 'rejected' },
    });
    s.db.rows.set(ready, { ...s.db.rows.get(ready)!, routeB: { state: 'ready' } });
    const out = await s.call('rebuildFailed', reqOf());
    expect(out).toMatchObject({ status: 202, body: { queued: [failed] } });
    await Promise.all(s.pending);
    expect(s.db.rows.get(failed)?.routeB.state).toBe('ready');
    expect(s.audit).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'clip_voice.built',
        metadata: { routes: 'b', bulk: true },
      }),
    );
    expect((await s.call('rebuildFailed', reqOf({}, { enabled: false }))).status).toBe(403);
    expect((await s.call('rebuildFailed', reqOf())).body).toEqual({ queued: [] });
  });

  it('answers the route B deep health', async () => {
    const s = setup();
    const out = await s.call('service', reqOf());
    expect(out).toMatchObject({
      status: 200,
      body: {
        ok: true,
        engine: { torch: '2.6.0+cpu', checkpoint: true },
        piper: { reachable: true },
      },
    });
  });

  it('answers 400 for a malformed id and 404 for an unknown one', async () => {
    const s = setup();
    expect((await s.call('get', withId('../x'))).status).toBe(400);
    expect((await s.call('get', withId('studio-ffffffff'))).status).toBe(404);
  });

  it('runs the whole flow: build, choose, publish, unpublish, each audited', async () => {
    const s = setup();
    const id = await uploaded(s);
    const built = await s.call('build', withId(id));
    expect(built.status).toBe(202);
    await Promise.all(s.pending);
    expect(s.catalog.invalidate).toHaveBeenCalled();
    expect((await s.call('get', withId(id))).body).toMatchObject({
      status: 'ready',
      routes: { a: { hasSample: true }, b: { hasSample: true } },
    });

    expect(await s.call('publish', withId(id))).toMatchObject({
      status: 409,
      body: { error: { code: 'not_ready' } },
    });
    expect((await s.call('choose', withId(id, { route: 'b' }))).body).toMatchObject({
      chosenRoute: 'b',
    });
    expect((await s.call('publish', withId(id))).body).toMatchObject({ published: true });
    expect((await s.call('unpublish', withId(id))).body).toMatchObject({ published: false });
    expect(
      s.audit.mock.calls.map(([, event]) => (event as unknown as { action: string }).action),
    ).toEqual([
      'clip_voice.uploaded',
      'clip_voice.built',
      'clip_voice.route_chosen',
      'clip_voice.published',
      'clip_voice.unpublished',
    ]);
  });

  it('refuses to choose a route that failed, and answers busy for a build already running', async () => {
    const s = setup();
    const id = await uploaded(s);
    s.eleven.addVoice.mockRejectedValue(new StudioProviderError('quota'));
    await s.call('build', withId(id));
    await Promise.all(s.pending);
    expect(await s.call('choose', withId(id, { route: 'a' }))).toMatchObject({
      status: 409,
      body: { error: { code: 'route_not_ready' } },
    });
    expect((await s.call('get', withId(id))).body).toMatchObject({
      routes: { a: { state: 'failed', errorCode: 'quota' } },
    });
    await s.db.beginClipStudioVoiceRoute(id, 'a');
    await s.db.beginClipStudioVoiceRoute(id, 'b');
    expect((await s.call('build', withId(id))).status).toBe(409);
  });

  it('edits metadata, audits it and refuses an empty or invalid change', async () => {
    const s = setup();
    const id = await uploaded(s);
    const out = await s.call('update', withId(id, { label: 'نیما', gender: 'male' }));
    expect(out.body).toMatchObject({ label: 'نیما', gender: 'male' });
    expect(s.audit).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'clip_voice.updated' }),
    );
    expect((await s.call('update', withId(id, {}))).status).toBe(400);
    expect((await s.call('update', withId(id, { age: 'ancient' }))).status).toBe(400);
  });

  it('delete removes the ElevenLabs voice, the service reference and the stored file', async () => {
    const s = setup();
    const id = await uploaded(s);
    await s.call('build', withId(id));
    await Promise.all(s.pending);
    const fileName = s.db.rows.get(id)!.recording.fileName;
    const out = await s.call('remove', withId(id));
    expect(out).toMatchObject({ status: 200, body: { deleted: true } });
    expect(s.eleven.deleteVoice).toHaveBeenCalledWith('ElevenVoice1');
    expect(s.selfhosted.deleteReference).toHaveBeenCalledWith(
      s.db.rows.get(id)?.recording.sha256 ?? expect.any(String),
    );
    expect(s.store.remove).toHaveBeenCalledWith(fileName);
    expect(s.db.rows.size).toBe(0);
    expect(s.audit).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'clip_voice.deleted' }),
    );
  });

  it('keeps the record and the file when a provider copy cannot be deleted', async () => {
    const s = setup();
    const id = await uploaded(s);
    await s.call('build', withId(id));
    await Promise.all(s.pending);
    s.eleven.deleteVoice.mockRejectedValue(new StudioProviderError('unavailable'));
    const out = await s.call('remove', withId(id));
    expect(out).toMatchObject({ status: 502, body: { error: { code: 'provider_failed' } } });
    expect(s.db.rows.size).toBe(1);
    expect(s.store.remove).not.toHaveBeenCalled();
  });

  it('refuses to delete while a route is building, so no clone is orphaned', async () => {
    const s = setup();
    const id = await uploaded(s);
    await s.db.beginClipStudioVoiceRoute(id, 'a');
    const out = await s.call('remove', withId(id));
    expect(out).toMatchObject({ status: 409, body: { error: { code: 'busy' } } });
    expect(s.db.rows.size).toBe(1);
    expect(s.store.remove).not.toHaveBeenCalled();
  });

  it('refuses to rebuild the published route but rebuilds the other one', async () => {
    const s = setup();
    const id = await uploaded(s);
    await s.call('build', withId(id));
    await Promise.all(s.pending);
    await s.call('choose', withId(id, { route: 'a' }));
    await s.call('publish', withId(id));
    expect(await s.call('build', withId(id))).toMatchObject({
      status: 409,
      body: { error: { code: 'route_published' } },
    });
    expect(await s.call('build', withId(id, { routes: ['a'] }))).toMatchObject({ status: 409 });
    expect(s.db.rows.get(id)?.routeA.state).toBe('ready');
    expect((await s.call('build', withId(id, { routes: ['b'] }))).status).toBe(202);
  });

  it('does not let an edit change the language of a voice', async () => {
    const s = setup();
    const id = await uploaded(s);
    expect((await s.call('update', withId(id, { lang: 'en' }))).status).toBe(400);
    expect((await s.call('update', withId(id, { label: 'x', lang: 'en' }))).status).toBe(400);
    expect(s.db.rows.get(id)?.lang).toBe('fa');
  });

  it('deletes a voice that was never built without calling a provider', async () => {
    const s = setup();
    const id = await uploaded(s);
    await s.call('remove', withId(id));
    expect(s.eleven.deleteVoice).not.toHaveBeenCalled();
    expect(s.selfhosted.deleteReference).not.toHaveBeenCalled();
  });

  it('streams the original recording and serves a stored sample, privately', async () => {
    const s = setup();
    const id = await uploaded(s);
    await s.call('build', withId(id));
    await Promise.all(s.pending);
    const sample = await s.call('audio', withId(id, {}, { kind: 'a' }));
    expect(sample.sent).toEqual(Buffer.from('mp3-a'));
    expect(sample.headers).toMatchObject({
      'Content-Type': 'audio/mpeg',
      'Cache-Control': 'private, no-store',
    });
    expect((await s.call('audio', withId(id, {}, { kind: 'zzz' }))).status).toBe(400);

    s.store.stream.mockReturnValue(Readable.from([Buffer.from('rec')]));
    const piped: Buffer[] = [];
    const { res, out } = resOf();
    (
      res as unknown as {
        write: (c: Buffer) => boolean;
        end: () => void;
        on: () => void;
        once: () => void;
        emit: () => void;
      }
    ).write = (c) => {
      piped.push(c);
      return true;
    };
    Object.assign(res, { end: () => undefined, on: () => res, once: () => res, emit: () => true });
    await s.handlers.audio(withId(id, {}, { kind: 'original' }), res);
    await new Promise((resolve) => setImmediate(resolve));
    expect(out.headers['Content-Type']).toBe('audio/wav');
    expect(Buffer.concat(piped)).toEqual(Buffer.from('rec'));
  });

  it('answers 500 with no error text when the database fails', async () => {
    const s = setup();
    s.db.listClipStudioVoices = jest
      .fn()
      .mockRejectedValue(new Error('mongo://secret-host failed'));
    const out = await s.call('list', reqOf());
    expect(out).toMatchObject({ status: 500, body: { error: { code: 'server_error' } } });
    expect(JSON.stringify(out.body)).not.toContain('secret-host');
  });

  describe('without the route A key (route B only)', () => {
    const routeBOnly = () => setup(undefined, ['b']);

    it('reports only route B as available', async () => {
      const s = routeBOnly();
      expect((await s.call('list', reqOf())).body).toMatchObject({ availableRoutes: ['b'] });
    });

    it('builds only route B by default and never touches route A', async () => {
      const s = routeBOnly();
      const id = await uploaded(s);
      const begin = jest.spyOn(s.db, 'beginClipStudioVoiceRoute');
      const built = await s.call('build', withId(id));
      expect(built.status).toBe(202);
      expect(begin.mock.calls.map(([, route]) => route)).toEqual(['b']);
      await Promise.all(s.pending);
      expect(s.eleven.addVoice).not.toHaveBeenCalled();
      expect(s.eleven.speak).not.toHaveBeenCalled();
      expect(s.audit).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ action: 'clip_voice.built', metadata: { routes: 'b' } }),
      );
      expect((await s.call('get', withId(id))).body).toMatchObject({
        status: 'ready',
        routes: { a: { state: 'idle', hasSample: false }, b: { state: 'ready', hasSample: true } },
      });
    });

    it.each([[['a']], [['a', 'b']]])(
      'refuses an explicit build request for %j and claims nothing',
      async (routes) => {
        const s = routeBOnly();
        const id = await uploaded(s);
        const begin = jest.spyOn(s.db, 'beginClipStudioVoiceRoute');
        expect(await s.call('build', withId(id, { routes }))).toMatchObject({
          status: 409,
          body: { error: { code: 'route_unavailable' } },
        });
        expect(begin).not.toHaveBeenCalled();
        expect(s.pending).toHaveLength(0);
        expect(s.db.rows.get(id)?.routeA.state).toBe('idle');
      },
    );

    it('refuses to choose route A, even one that was built while the key was set', async () => {
      const s = routeBOnly();
      const id = await uploaded(s);
      await s.call('build', withId(id));
      await Promise.all(s.pending);
      await s.db.updateClipStudioVoice(id, { routeA: { state: 'ready' } });
      await s.db.setClipStudioVoiceSample(id, 'a', { mime: 'audio/mpeg', base64: 'eA==' });
      expect(await s.call('choose', withId(id, { route: 'a' }))).toMatchObject({
        status: 409,
        body: { error: { code: 'route_unavailable' } },
      });
      expect(s.db.rows.get(id)?.chosenRoute).toBeNull();
    });

    it('refuses to publish a voice still chosen on route A', async () => {
      const s = routeBOnly();
      const id = await uploaded(s);
      await s.db.updateClipStudioVoice(id, { chosenRoute: 'a', routeA: { state: 'ready' } });
      await s.db.setClipStudioVoiceSample(id, 'a', { mime: 'audio/mpeg', base64: 'eA==' });
      expect(await s.call('publish', withId(id))).toMatchObject({
        status: 409,
        body: { error: { code: 'route_unavailable' } },
      });
      expect(s.db.rows.get(id)?.published).toBe(false);
    });

    it('still builds, chooses and publishes route B', async () => {
      const s = routeBOnly();
      const id = await uploaded(s);
      await s.call('build', withId(id, { routes: ['b'] }));
      await Promise.all(s.pending);
      expect((await s.call('choose', withId(id, { route: 'b' }))).body).toMatchObject({
        chosenRoute: 'b',
      });
      expect((await s.call('publish', withId(id))).body).toMatchObject({ published: true });
    });
  });

  describe('route availability from the environment', () => {
    it.each([
      [{}, ['b']],
      [{ ELEVENLABS_API_KEY: '' }, ['b']],
      [{ ELEVENLABS_API_KEY: '   ' }, ['b']],
      [{ ELEVENLABS_API_KEY: 'xi-key' }, ['a', 'b']],
    ])('%j offers %j', (env, routes) => {
      expect(studioRoutesFor(env)).toEqual(routes);
    });

    it.each([
      [{ CLIP_VOICES_DIR: '/tmp/clip-voices-test' }, ['b']],
      [{ CLIP_VOICES_DIR: '/tmp/clip-voices-test', ELEVENLABS_API_KEY: 'xi-key' }, ['a', 'b']],
    ])('createStudioVoices wires %j into the list response', async (env, routes) => {
      const { handlers } = createStudioVoices({ db: fakeDb(), env });
      const { res, out } = resOf();
      await handlers.list(reqOf(), res);
      expect(out.body).toMatchObject({ enabled: true, availableRoutes: routes });
    });
  });
});
