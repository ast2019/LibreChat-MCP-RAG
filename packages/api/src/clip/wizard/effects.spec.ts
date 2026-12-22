import { logger } from '@librechat/data-schemas';
import type { MediaJobCreateData, MediaJobRecord } from '@librechat/data-schemas';
import type { SpeechProviderClient } from '~/speech/types';
import type { MediaBilling } from '~/media/billing';
import type { ServerRequest } from '~/types';
import { clearClipEvents, getClipEvents } from '../diagnostics';
import { createClipWizard, createWizardLlm } from './index';
import { createClipNarrationService } from '../narration';
import { EFFECT_TEMPLATES } from '../effects/catalog';

const ENV = {
  REMOTION_SERVICE_URL: 'http://remotion:3200',
  REMOTION_SERVICE_TOKEN: 't'.repeat(40),
  HYPERFRAMES_SERVICE_URL: 'http://hyperframes:3300',
  HYPERFRAMES_SERVICE_TOKEN: 'h'.repeat(40),
};
const ALL = EFFECT_TEMPLATES.map((t) => t.id);

const board = {
  title: 'آب',
  lang: 'fa',
  scenes: [
    { type: 'hook', duration_sec: 4, headline: 'هر قطره', narration: 'هر قطره آب ارزش دارد.' },
    { type: 'stat', duration_sec: 5, value: 600, label: 'لیتر', narration: 'روزانه ششصد لیتر.' },
    {
      type: 'image',
      duration_sec: 4,
      image: { source: 'ai', prompt: 'a dripping tap' },
      narration: 'شیر چکه‌کن را تعمیر کنید.',
    },
  ],
};

const planned = {
  scenes: [
    { template: 'kinetic-title', props: { title: 'هر قطره آب ارزش دارد' } },
    { template: 'counter', props: { value: 600, suffix: 'لیتر', label: 'مصرف روزانه' } },
    { template: 'steps', props: { title: 'چه کنیم؟', steps: 'تعمیر شیر|دوش کوتاه' } },
  ],
};
const withEffects = {
  ...board,
  scenes: board.scenes.map((scene, i) => ({ ...scene, effect: planned.scenes[i] })),
};

function appConfig(hyperframes: Record<string, unknown> = { enabled: true, templates: ALL }) {
  return {
    config: {
      clipTools: {
        wizard: { enabled: true, access: 'everyone', images: { enabled: true } },
        hyperframes,
        voices: [
          {
            id: 'eleven-sarah',
            label: 'سارا',
            lang: 'fa',
            provider: 'openrouter',
            voice: 'sarah',
            model: 'eleven/v3',
            format: 'mp3',
            estimateUsdPerKChar: 0.08,
          },
          {
            id: 'fa-IR-DilaraNeural',
            label: 'دیلارا',
            lang: 'fa',
            provider: 'edge',
            voice: 'fa-IR-DilaraNeural',
          },
        ],
      },
      mediaGeneration: {
        enabled: true,
        paidOnly: false,
        endpoint: 'OpenRouter',
        image: { model: 'img/default', estimateUsd: 0.04 },
        speech: {
          model: 'default/tts',
          voice: 'Kore',
          format: 'mp3',
          estimateUsd: 0.1,
          maxChars: 500,
        },
      },
    },
    modelSpecs: {
      list: [
        { name: 'fast', label: 'Fast', preset: { endpoint: 'OpenRouter', model: 'google/fast' } },
      ],
    },
    balance: { enabled: true },
    endpoints: {
      custom: [
        {
          name: 'OpenRouter',
          apiKey: 'sk-test',
          baseURL: 'https://openrouter.ai/api/v1',
          models: { default: ['x'] },
          priceMultiplier: 1,
        },
      ],
    },
  };
}

const request = (body: unknown, config = appConfig()) =>
  ({ user: { id: 'u1' }, config, body }) as unknown as ServerRequest;

const completion = (content: string) => ({
  status: 200,
  body: {
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 1000, completion_tokens: 500 },
  },
});

function setup(
  answers: Array<{ status?: number; body?: unknown }> = [],
  env: Record<string, string> = ENV,
) {
  const billing: MediaBilling = {
    hold: jest.fn(async () => ({ release: jest.fn(async () => undefined) })),
    record: jest.fn(async () => undefined),
    refund: jest.fn(async () => true),
  };
  const queue = [...answers];
  const fetchLlm = jest.fn(async () => {
    const next = queue.shift() ?? { status: 500 };
    return new Response(JSON.stringify(next.body ?? {}), { status: next.status ?? 200 });
  });
  const llm = createWizardLlm({
    billing,
    getMultiplier: (() => 1) as never,
    getEndpointTokenConfig: async () => undefined,
    fetch: fetchLlm as never,
  });
  const speechClient: SpeechProviderClient = {
    transcribe: jest.fn(),
    synthesize: jest.fn(async () => ({ audio: Buffer.alloc(480), generationId: undefined })),
    getGenerationCost: jest.fn(),
  };
  const findBalanceByUser = async () => ({ packId: 'starter' });
  const narration = createClipNarrationService({ billing, findBalanceByUser, speechClient });
  const createMediaJob = jest.fn(
    async (data: MediaJobCreateData) =>
      ({
        ...data,
        id: 'job-1',
        status: 'pending',
        nextPollAt: new Date(),
      }) as unknown as MediaJobRecord,
  );
  const wizard = createClipWizard({
    createMediaJob,
    countPendingMediaJobs: jest.fn(async () => 0),
    findBalanceByUser,
    loadImage: jest.fn(async () => null),
    loadAudio: jest.fn(async () => null),
    narration,
    llm,
    env,
  });
  return { wizard, fetchLlm, createMediaJob, billing };
}

const code = (reply: { body: unknown }) => (reply.body as { error?: { code: string } }).error?.code;
type Payload = {
  request: { engine?: string; effects?: unknown[]; images: unknown[] };
  renderTimeoutMs: number;
};
const jobPayload = (createMediaJob: jest.Mock) =>
  (createMediaJob.mock.calls[0][0] as MediaJobCreateData).payload as unknown as Payload;

describe('effects mode: config', () => {
  it('tells the client the mode is on and which templates it offers, without the engine name', async () => {
    const reply = await setup().wizard.config(request({}));
    const body = reply.body as {
      effects: { enabled: boolean; templates: { id: string; label: string }[] };
    };
    expect(body.effects.enabled).toBe(true);
    expect(body.effects.templates.map((t) => t.id)).toEqual(ALL);
    expect(JSON.stringify(reply.body)).not.toMatch(/remotion|hyperframes/i);
  });

  it.each([
    ['switched off', appConfig({ enabled: false, templates: ALL }), ENV],
    ['with no allowed template', appConfig({ enabled: true, templates: [] }), ENV],
    [
      'without its worker',
      appConfig(),
      {
        REMOTION_SERVICE_URL: ENV.REMOTION_SERVICE_URL,
        REMOTION_SERVICE_TOKEN: ENV.REMOTION_SERVICE_TOKEN,
      },
    ],
  ])('is hidden when %s', async (_name, config, env) => {
    const reply = await setup([], env).wizard.config(request({}, config));
    expect((reply.body as { effects: { enabled: boolean; templates: unknown[] } }).effects).toEqual(
      {
        enabled: false,
        templates: [],
      },
    );
  });
});

/** The same storyboard with a typed scene instead of the picture one: effects drafts have no pictures. */
const draftBoard = {
  ...board,
  scenes: [
    ...board.scenes.slice(0, 2),
    {
      type: 'list',
      duration_sec: 4,
      title: 'چه کنیم؟',
      bullets: ['تعمیر شیر', 'دوش کوتاه'],
      narration: 'شیر چکهکن را تعمیر کنید.',
    },
  ],
};

describe('effects mode: planner', () => {
  it('asks the model for a template and props per scene and returns them on the storyboard', async () => {
    const { wizard, fetchLlm } = setup([completion(JSON.stringify(planned))]);
    const reply = await wizard.effects(request({ modelId: 'fast', storyboard: board }));
    expect(reply.status).toBe(200);
    const scenes = (
      reply.body as unknown as {
        storyboard: { scenes: Array<{ effect: unknown; narration: string }> };
      }
    ).storyboard.scenes;
    expect(scenes.map((s) => s.effect)).toEqual(planned.scenes);
    expect(scenes[0].narration).toBe('هر قطره آب ارزش دارد.');
    const sent = JSON.parse(
      (fetchLlm.mock.calls[0] as unknown as [string, { body: string }])[1].body,
    );
    const system = sent.messages[0].content as string;
    expect(system).toContain('kinetic-title');
    expect(system).toMatch(/Never write HTML/);
    expect(sent.messages[1].content).toContain('هر قطره آب ارزش دارد.');
  });

  it('plans the animations right after an effects draft, so the clip renders without a click', async () => {
    const { wizard, fetchLlm } = setup([
      completion(JSON.stringify({ storyboard: draftBoard })),
      completion(JSON.stringify(planned)),
    ]);
    const reply = await wizard.draft(
      request({
        topic: 'water',
        modelId: 'fast',
        buildMode: 'effects',
        settings: { aspectRatio: '9:16' },
      }),
    );
    expect(reply.status).toBe(200);
    expect(fetchLlm).toHaveBeenCalledTimes(2);
    const scenes = (reply.body as unknown as { storyboard: { scenes: Array<{ effect: unknown }> } })
      .storyboard.scenes;
    expect(scenes.map((s) => s.effect)).toEqual(planned.scenes);
  });

  it('keeps the plain draft when the animation planner fails', async () => {
    const { wizard } = setup([
      completion(JSON.stringify({ storyboard: draftBoard })),
      { status: 500 },
      { status: 500 },
    ]);
    const reply = await wizard.draft(
      request({
        topic: 'water',
        modelId: 'fast',
        buildMode: 'effects',
        settings: { aspectRatio: '9:16' },
      }),
    );
    expect(reply.status).toBe(200);
  });

  it('feeds invalid template ids, props and markup back to the model and accepts the fix', async () => {
    const bad = {
      scenes: [
        { template: 'chatgpt-exchange', props: {} },
        { template: 'counter', props: { value: 'many' } },
        { template: 'steps', props: { steps: '<script>alert(1)</script>' } },
      ],
    };
    const { wizard, fetchLlm } = setup([
      completion(JSON.stringify(bad)),
      completion(JSON.stringify(planned)),
    ]);
    const reply = await wizard.effects(request({ modelId: 'fast', storyboard: board }));
    expect(reply.status).toBe(200);
    const retry = JSON.parse(
      (fetchLlm.mock.calls[1] as unknown as [string, { body: string }])[1].body,
    );
    const feedback = retry.messages[retry.messages.length - 1].content as string;
    expect(feedback).toContain('scenes[0].template: not an allowed template');
    expect(feedback).toContain('scenes[1].props.value: a number');
    expect(feedback).toContain('plain text only');
  });

  it('offers only templates that need no footage when the user has none', async () => {
    const { wizard, fetchLlm } = setup([completion(JSON.stringify(planned))]);
    await wizard.effects(request({ modelId: 'fast', storyboard: board, footage: false }));
    const system = JSON.parse(
      (fetchLlm.mock.calls[0] as unknown as [string, { body: string }])[1].body,
    ).messages[0].content as string;
    for (const t of EFFECT_TEMPLATES) {
      expect(system.includes(`- ${t.id} [`)).toBe(t.needsFootage === 'none');
    }
  });

  it('only offers the allow-listed templates', async () => {
    const { wizard, fetchLlm } = setup([
      completion(
        JSON.stringify({ scenes: planned.scenes.map(() => ({ template: 'counter', props: {} })) }),
      ),
    ]);
    const reply = await wizard.effects(
      request(
        { modelId: 'fast', storyboard: board },
        appConfig({ enabled: true, templates: ['counter'] }),
      ),
    );
    expect(reply.status).toBe(200);
    const system = JSON.parse(
      (fetchLlm.mock.calls[0] as unknown as [string, { body: string }])[1].body,
    ).messages[0].content as string;
    expect(system).toContain('- counter [');
    expect(system).not.toContain('- steps [');
  });

  it('is unavailable when the mode is off', async () => {
    const reply = await setup().wizard.effects(
      request(
        { modelId: 'fast', storyboard: board },
        appConfig({ enabled: false, templates: ALL }),
      ),
    );
    expect(code(reply)).toBe('unavailable');
  });
});

describe('effects mode: render and price', () => {
  it('records an effects job with the templates and no scene pictures', async () => {
    const { wizard, createMediaJob } = setup();
    const reply = await wizard.render(
      request({
        storyboard: withEffects,
        settings: { mode: 'effects', voiceId: 'fa-IR-DilaraNeural' },
      }),
    );
    expect(reply.status).toBe(200);
    const data = createMediaJob.mock.calls[0][0] as MediaJobCreateData;
    expect(data.provider).toBe('hyperframes');
    const payload = jobPayload(createMediaJob);
    expect(payload.request.engine).toBe('hyperframes');
    expect(payload.request.effects).toEqual(planned.scenes);
    expect(payload.request.images).toEqual([]);
    expect(payload.renderTimeoutMs).toBe(600_000);
    expect(JSON.stringify(reply.body)).not.toMatch(/remotion|hyperframes/i);
  });

  it('a storyboard render (no mode) stays a storyboard job', async () => {
    const { wizard, createMediaJob } = setup();
    const plain = { ...board, scenes: board.scenes.slice(0, 2) };
    const reply = await wizard.render(request({ storyboard: plain, settings: {} }));
    expect(reply.status).toBe(200);
    expect((createMediaJob.mock.calls[0][0] as MediaJobCreateData).provider).toBe('remotion');
    expect(jobPayload(createMediaJob).request.engine).toBeUndefined();
  });

  it.each([
    ['arbitrary HTML as a template', { template: '<div onclick=x>', props: {} }],
    ['an unknown template', { template: 'not-a-template', props: {} }],
    [
      'markup in a prop',
      { template: 'kinetic-title', props: { title: '<img src=x onerror=alert(1)>' } },
    ],
    ['an html field', { template: 'kinetic-title', props: {}, html: '<b>x</b>' }],
    ['a reserved worker prop', { template: 'kinetic-title', props: { hfWords: '[]' } }],
  ])('refuses %s with invalid_storyboard and records no job', async (_name, effect) => {
    const { wizard, createMediaJob } = setup();
    const scenes = withEffects.scenes.map((s, i) => (i === 0 ? { ...s, effect } : s));
    const reply = await wizard.render(
      request({ storyboard: { ...board, scenes }, settings: { mode: 'effects' } }),
    );
    expect(reply.status).toBe(422);
    expect(code(reply)).toBe('invalid_storyboard');
    expect(createMediaJob).not.toHaveBeenCalled();
  });

  it('refuses a scene without an effect', async () => {
    const { wizard } = setup();
    const reply = await wizard.render(
      request({ storyboard: board, settings: { mode: 'effects' } }),
    );
    expect(code(reply)).toBe('invalid_storyboard');
  });

  it('is unavailable when the mode is off, and storyboard renders are not affected', async () => {
    const off = appConfig({ enabled: false, templates: ALL });
    const { wizard, createMediaJob } = setup();
    expect(
      code(
        await wizard.render(
          request({ storyboard: withEffects, settings: { mode: 'effects' } }, off),
        ),
      ),
    ).toBe('unavailable');
    const plain = { ...board, scenes: board.scenes.slice(0, 2) };
    expect((await wizard.render(request({ storyboard: plain, settings: {} }, off))).status).toBe(
      200,
    );
    expect(createMediaJob).toHaveBeenCalledTimes(1);
  });

  it('costs the same as a storyboard clip of the same scenes and length (no multiplier)', async () => {
    const { wizard } = setup();
    const plain = { ...withEffects, scenes: withEffects.scenes.slice(0, 2) };
    const settings = { voiceId: 'eleven-sarah' };
    const storyboardPrice = await wizard.estimate(request({ storyboard: plain, settings }));
    const effectsPrice = await wizard.estimate(
      request({ storyboard: plain, settings: { ...settings, mode: 'effects' } }),
    );
    const a = storyboardPrice.body as {
      totalCredits: number;
      items: unknown;
      render: { durationSec: number };
    };
    const b = effectsPrice.body as {
      totalCredits: number;
      items: unknown;
      render: { durationSec: number };
    };
    expect(a.totalCredits).toBeGreaterThan(0);
    expect(b.totalCredits).toBe(a.totalCredits);
    expect(b.items).toEqual(a.items);
    expect(b.render.durationSec).toBe(a.render.durationSec);
  });
});

describe('effects mode: [clip] step logs', () => {
  const lines = (spy: jest.SpyInstance) => spy.mock.calls.map((call) => JSON.stringify(call));
  let info: jest.SpyInstance;
  let warn: jest.SpyInstance;
  beforeEach(() => {
    clearClipEvents();
    info = jest.spyOn(logger, 'info').mockImplementation(() => logger);
    warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
  });
  afterEach(() => jest.restoreAllMocks());

  it('logs the draft and its effects plan with ids and counts, never the topic or narration', async () => {
    const { wizard } = setup([
      completion(JSON.stringify({ storyboard: draftBoard })),
      completion(JSON.stringify(planned)),
    ]);
    await wizard.draft(
      request({
        topic: 'SECRET-TOPIC-TEXT',
        modelId: 'fast',
        buildMode: 'effects',
        settings: { aspectRatio: '9:16' },
      }),
    );
    const out = lines(info).join('\n');
    expect(out).toContain('[clip] wizard.draft start model=fast mode=topic buildMode=effects');
    expect(out).toContain('[clip] wizard.draft ok');
    expect(out).toContain('scenes=3');
    expect(out).toContain('[clip] wizard.effects_plan start source=draft model=fast scenes=3');
    expect(out).toContain('[clip] wizard.effects_plan ok');
    expect(out).not.toContain('SECRET-TOPIC-TEXT');
    expect(out).not.toContain('هر قطره');
    expect(getClipEvents().filter((e) => e.event === 'effects.plan')).toHaveLength(1);
  });

  it('logs a failed draft with a stable code only', async () => {
    const { wizard } = setup([{ status: 500 }]);
    await wizard.draft(
      request({ topic: 'SECRET-TOPIC-TEXT', modelId: 'fast', settings: { aspectRatio: '9:16' } }),
    );
    const out = lines(warn).join('\n');
    expect(out).toMatch(/\[clip\] wizard\.draft failed .*code=provider_failed/);
    expect(out).not.toContain('SECRET-TOPIC-TEXT');
  });

  it('logs the effects plan failure and the unavailable mode with a code', async () => {
    const { wizard } = setup([{ status: 500 }]);
    await wizard.effects(request({ modelId: 'fast', storyboard: board }));
    expect(lines(warn).join('\n')).toMatch(
      /wizard\.effects_plan failed source=endpoint model=fast scenes=3 .*code=provider_failed/,
    );
    const events = getClipEvents().filter((e) => e.event === 'effects.plan');
    expect(events[events.length - 1]?.data).toMatchObject({
      state: 'failed',
      code: 'provider_failed',
    });
    expect(JSON.stringify(events)).not.toContain('هر قطره');
  });

  it('logs render start and success, and a refusal code, without scene text', async () => {
    const { wizard } = setup();
    await wizard.render(
      request({
        storyboard: withEffects,
        settings: { mode: 'effects', voiceId: 'fa-IR-DilaraNeural' },
      }),
    );
    const ok = lines(info).join('\n');
    expect(ok).toContain('[clip] wizard.render start mode=effects scenes=3');
    expect(ok).toMatch(/wizard\.render ok mode=effects scenes=3 job=job-1/);
    expect(ok).not.toContain('هر قطره');
    await setup([], {
      REMOTION_SERVICE_URL: ENV.REMOTION_SERVICE_URL,
      REMOTION_SERVICE_TOKEN: ENV.REMOTION_SERVICE_TOKEN,
    }).wizard.render(request({ storyboard: withEffects, settings: { mode: 'effects' } }));
    expect(lines(warn).join('\n')).toContain('wizard.render failed mode=effects code=unavailable');
  });
});
