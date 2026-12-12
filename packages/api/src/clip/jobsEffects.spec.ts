import type { MediaJobRecord, MediaJobUpdate } from '@librechat/data-schemas';
import type { RemotionServiceClient, WorkerJobView } from './client';
import type { EffectsServiceClient } from './effects/client';
import type { ClipJobPayload } from './jobs';
import { createClipJobRunner, engineOf } from './jobs';
import { RemotionServiceError } from './client';

const voice = {
  provider: 'openrouter' as const,
  voice: 'Kore',
  model: 'google/gemini-3.8-flash-tts',
};

const effectsPayload = (extra: Partial<ClipJobPayload['request']> = {}): ClipJobPayload => ({
  request: {
    storyboard: {
      title: 'آب',
      lang: 'fa',
      aspectRatio: '9:16',
      theme: 'midnight',
      brandName: 'HiveGPT',
      captions: true,
      music: { track: 'ambient', volume: 0.2 },
      scenes: [
        { type: 'hook', durationSec: 4, headline: 'آب', narration: 'هر قطره آب ارزش دارد.' },
        { type: 'stat', durationSec: 5, value: 600 },
      ],
    },
    engine: 'hyperframes',
    effects: [
      { template: 'kinetic-title', props: { title: 'هر قطره آب ارزش دارد' } },
      { template: 'counter', props: { value: 600, suffix: 'لیتر' } },
    ],
    images: [],
    audio: { mode: 'tts', voice: 'fa-IR-DilaraNeural' },
    durationSec: 9,
    preview: false,
    version: 1,
    notes: [],
    ...extra,
  },
  shortSide: 720,
  maxDurationSec: 90,
  renderTimeoutMs: 600_000,
  filename: 'water.mp4',
});

const job = (payload: ClipJobPayload, extra: Partial<MediaJobRecord> = {}): MediaJobRecord =>
  ({
    id: '65c000000000000000000009',
    user: '64b000000000000000000001',
    kind: 'clip',
    provider: 'hyperframes',
    providerJobId: 'pending',
    providerModel: 'hyperframes',
    endpoint: 'hyperframes',
    context: 'clip_generation',
    status: 'pending',
    fallbackUsd: 0,
    priceMultiplier: 1,
    pollIntervalMs: 3000,
    nextPollAt: new Date(),
    deadline: new Date(Date.now() + 60_000),
    payload: payload as unknown as Record<string, unknown>,
    ...extra,
  }) as MediaJobRecord;

const view = (extra: Partial<WorkerJobView>): WorkerJobView => ({
  jobId: 'e1',
  state: 'queued',
  stage: 'queued',
  progress: 0,
  warnings: [],
  ...extra,
});
const health = { ok: true, active: 0, waiting: 0, maxConcurrent: 1, maxQueue: 4 };
const last = <T>(list: T[]): T => list[list.length - 1];

function setup(
  effects: Partial<EffectsServiceClient>,
  remotion: Partial<RemotionServiceClient> = {},
) {
  const updates: MediaJobUpdate[] = [];
  const speak = jest.fn(async () => ({
    mime: 'audio/mpeg',
    base64: Buffer.from('mp3').toString('base64'),
  }));
  const remotionClient = {
    health: jest.fn(async () => health),
    speak,
    ...remotion,
  } as unknown as RemotionServiceClient;
  const effectsClient = {
    health: jest.fn(async () => health),
    ...effects,
  } as unknown as EffectsServiceClient;
  const narration = {
    reserve: jest.fn(),
    generate: jest.fn(async () => ({
      ok: true as const,
      buffer: Buffer.from('wav'),
      type: 'audio/wav',
      credits: 30_000,
    })),
    release: jest.fn(async () => undefined),
    refund: jest.fn(async () => true),
  };
  const deps = {
    claimDueMediaJobs: jest.fn(async () => []),
    updateMediaJob: jest.fn(async (_id: string, update: MediaJobUpdate) => {
      updates.push(update);
      return null;
    }),
    loadOwnerRequest: jest.fn(
      async () =>
        ({ user: { id: '64b000000000000000000001' }, config: { clipTools: {} } }) as never,
    ),
    saveMedia: jest.fn(
      async (_req: unknown, file: { filename: string; type: string; buffer: Buffer }) => ({
        file_id: 'f1',
        filename: file.filename,
        filepath: '/files/f1.mp4',
        type: file.type,
        bytes: file.buffer.length,
      }),
    ),
    loadImage: jest.fn(async () => null),
    loadAudio: jest.fn(async () => null),
    client: () => remotionClient,
    effectsClient: () => effectsClient,
    narration,
    env: {} as Record<string, string | undefined>,
  };
  return { runner: createClipJobRunner(deps), deps, updates, speak, narration, remotionClient };
}

describe('effects clip jobs', () => {
  it('a job stored without an engine is a storyboard job', () => {
    const { engine: _engine, ...old } = effectsPayload().request;
    expect(engineOf({ request: old })).toBe('remotion');
    expect(engineOf(effectsPayload())).toBe('hyperframes');
  });

  it('submits only templates, props, narration audio and music to the effects worker', async () => {
    const submit = jest.fn(async () => view({}));
    const remotionSubmit = jest.fn();
    const { runner, updates, speak } = setup({ submit }, { submit: remotionSubmit });
    await runner.step(job(effectsPayload()));
    expect(remotionSubmit).not.toHaveBeenCalled();
    /** Free narration is spoken by the storyboard worker's sample route, one line per scene */
    expect(speak).toHaveBeenCalledWith({
      text: 'هر قطره آب ارزش دارد.',
      lang: 'fa',
      voice: 'fa-IR-DilaraNeural',
    });
    const [body, options] = submit.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { idempotencyKey: string },
    ];
    expect(options).toEqual({ idempotencyKey: '65c000000000000000000009' });
    expect(Object.keys(body).sort()).toEqual(
      [
        'aspectRatio',
        'assets',
        'audio',
        'captions',
        'lang',
        'maxDurationSec',
        'music',
        'scenes',
        'shortSide',
        'timeoutMs',
      ].sort(),
    );
    expect(body.scenes).toEqual([
      {
        template: 'kinetic-title',
        props: { title: 'هر قطره آب ارزش دارد' },
        durationSec: 4,
        narration: 'هر قطره آب ارزش دارد.',
      },
      { template: 'counter', props: { value: 600, suffix: 'لیتر' }, durationSec: 5 },
    ]);
    expect(body.audio).toEqual({ mode: 'scenes', lines: { 0: ['nar-0-0'] } });
    expect(JSON.stringify(body)).not.toMatch(/<|html|storyboard/i);
    expect(last(updates)).toMatchObject({ workerJobId: 'e1', stage: 'queued' });
  });

  it('a paid voice is made and charged as for a storyboard clip', async () => {
    const submit = jest.fn(async () => view({}));
    const { runner, narration } = setup({ submit });
    await runner.step(job(effectsPayload({ audio: { mode: 'tts', narration: voice } })));
    expect(narration.generate).toHaveBeenCalledTimes(1);
    const [body] = submit.mock.calls[0] as unknown as [{ audio: unknown }];
    expect(body.audio).toEqual({ mode: 'scenes', lines: { 0: ['nar-0'] } });
  });

  it('follows, cancels and downloads through the effects worker', async () => {
    const jobView = jest.fn(async () => view({ state: 'done', stage: 'done', progress: 1 }));
    const video = jest.fn(async () => Buffer.from('mp4'));
    const { runner, updates } = setup({ job: jobView, video });
    await runner.step(job(effectsPayload(), { workerJobId: 'e1' }));
    expect(jobView).toHaveBeenCalledWith('e1');
    expect(last(updates)).toMatchObject({ status: 'completed' });

    const cancel = jest.fn(async () => view({ state: 'cancelled' }));
    const second = setup({ cancel });
    await second.runner.step(job(effectsPayload(), { workerJobId: 'e2', cancelRequested: true }));
    expect(cancel).toHaveBeenCalledWith('e2');
    expect(last(second.updates)).toMatchObject({ status: 'failed', errorCode: 'cancelled' });
  });

  it('invalid props refused by the worker (422) end the job as invalid_storyboard', async () => {
    const submit = jest.fn(async () => {
      throw new RemotionServiceError('invalid_input', 'bad props', 422);
    });
    const { runner, updates } = setup({ submit });
    await runner.step(job(effectsPayload()));
    expect(last(updates)).toMatchObject({ status: 'failed', errorCode: 'invalid_storyboard' });
  });

  it('a worker failure refunds the narration in full', async () => {
    const jobView = jest.fn(async () => view({ state: 'failed', error: 'render_failed' }));
    const { runner, updates, narration } = setup({ job: jobView });
    const charged = {
      ...effectsPayload({ audio: { mode: 'tts', narration: voice } }),
      narrationCredits: 30_000,
    };
    await runner.step(job(charged, { workerJobId: 'e1' }));
    expect(narration.refund).toHaveBeenCalledWith(
      expect.anything(),
      30_000,
      undefined,
      voice.model,
    );
    expect(last(updates)).toMatchObject({
      status: 'failed',
      errorCode: 'render_failed',
      chargedCredits: 0,
    });
  });

  it('a missing effects worker fails the job as unavailable without touching the storyboard worker', async () => {
    const { deps } = setup({});
    const remotionSubmit = jest.fn();
    const runner = createClipJobRunner({
      ...deps,
      client: () => ({ submit: remotionSubmit }) as unknown as RemotionServiceClient,
      effectsClient: () => null,
    });
    await runner.step(job(effectsPayload()));
    expect(remotionSubmit).not.toHaveBeenCalled();
    expect(last(deps.updateMediaJob.mock.calls)[1]).toMatchObject({
      status: 'failed',
      errorCode: 'unavailable',
    });
  });

  it('a storyboard job keeps its rule: a render failure keeps the narration charge', async () => {
    const { deps } = setup({});
    const jobView = jest.fn(async () => view({ state: 'failed', error: 'render_failed' }));
    const runner = createClipJobRunner({
      ...deps,
      client: () =>
        ({ job: jobView, health: async () => health }) as unknown as RemotionServiceClient,
    });
    const {
      engine: _engine,
      effects: _effects,
      ...request
    } = effectsPayload({
      audio: { mode: 'tts', narration: voice },
    }).request;
    const stored = { ...effectsPayload(), request, narrationCredits: 30_000 };
    await runner.step(job(stored, { workerJobId: 'w1', provider: 'remotion' }));
    expect(jobView).toHaveBeenCalledWith('w1');
    expect(deps.narration.refund).not.toHaveBeenCalled();
    expect(last(deps.updateMediaJob.mock.calls)[1]).toMatchObject({
      errorCode: 'render_failed',
      chargedCredits: 30_000,
    });
  });
});
