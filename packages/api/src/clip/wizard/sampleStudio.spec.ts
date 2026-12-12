import type { ClipStudioVoiceRecord } from '@librechat/data-schemas';
import type { ClipWizardDeps } from './types';
import type { ServerRequest } from '~/types';
import { createStudioCatalog } from '../studio/catalog';
import { createVoiceSampler } from './sample';
import { getWizardConfig } from './config';

const voice = (over: Partial<ClipStudioVoiceRecord> = {}): ClipStudioVoiceRecord => ({
  id: 'studio-ab12cd34',
  label: 'سارا',
  lang: 'fa',
  gender: 'female',
  status: 'ready',
  published: true,
  chosenRoute: 'b',
  recording: {
    fileName: 'f.wav',
    sha256: 'e'.repeat(64),
    mime: 'audio/wav',
    durationSec: 20,
    bytes: 1,
  },
  routeA: { state: 'idle' },
  routeB: { state: 'ready' },
  hasSample: { a: false, b: true },
  ...over,
});

const reqOf = (studioEnabled: boolean, body: object = {}) =>
  ({
    user: { id: 'u1', role: 'USER' },
    config: {
      config: {
        mediaGeneration: {
          enabled: true,
          endpoint: 'OpenRouter',
          speech: { model: 'm', voice: 'v' },
        },
        clipTools: {
          wizard: { enabled: true, access: 'everyone' },
          studioVoices: { enabled: studioEnabled },
        },
      },
    },
    body,
  }) as unknown as ServerRequest;

function depsOf(
  published: ClipStudioVoiceRecord[],
  sample = { mime: 'audio/wav', base64: 'QUJD' },
) {
  const stored = jest.fn(async () => sample);
  const deps = {
    findBalanceByUser: async () => null,
    studioVoices: {
      catalog: createStudioCatalog({ listPublished: async () => published }),
      sample: stored,
    },
  } as unknown as ClipWizardDeps;
  return { deps, stored };
}

describe('studio voices in the wizard', () => {
  it('serves the stored sample of the chosen route and never keeps a copy', async () => {
    const { deps, stored } = depsOf([voice()]);
    const sampler = createVoiceSampler();
    const reply = await sampler.sample(reqOf(true, { voiceId: 'studio-ab12cd34' }), deps);
    expect(reply).toMatchObject({
      status: 200,
      body: { voiceId: 'studio-ab12cd34', mime: 'audio/wav', base64: 'QUJD' },
    });
    expect(stored).toHaveBeenCalledWith('studio-ab12cd34', 'b');
  });

  it('answers no_sample when the stored sample is gone', async () => {
    const { deps } = depsOf([voice()]);
    (deps.studioVoices!.sample as jest.Mock).mockResolvedValue(null);
    const reply = await createVoiceSampler().sample(
      reqOf(true, { voiceId: 'studio-ab12cd34' }),
      deps,
    );
    expect(reply.status).toBe(422);
  });

  it.each([
    ['unpublished', voice({ published: false })],
    ['no route chosen', voice({ chosenRoute: null })],
  ])('does not know a voice that is %s', async (_name, record) => {
    const { deps, stored } = depsOf([record]);
    const reply = await createVoiceSampler().sample(
      reqOf(true, { voiceId: 'studio-ab12cd34' }),
      deps,
    );
    expect(reply.status).toBe(400);
    expect(stored).not.toHaveBeenCalled();
  });

  it('does not know studio voices while the lever is off', async () => {
    const { deps } = depsOf([voice()]);
    const reply = await createVoiceSampler().sample(
      reqOf(false, { voiceId: 'studio-ab12cd34' }),
      deps,
    );
    expect(reply.status).toBe(400);
  });

  it('lists a published voice in the wizard config without naming the route', async () => {
    const { deps } = depsOf([voice({ tone: 'calm', age: 'senior' })]);
    const reply = await getWizardConfig(reqOf(true), deps);
    expect(reply.status).toBe(200);
    const body = reply.body as { voices: Array<Record<string, unknown>> };
    expect(body.voices.find((v) => v.id === 'studio-ab12cd34')).toMatchObject({
      label: 'سارا',
      gender: 'female',
      tone: 'calm',
      age: 'senior',
      provider: 'studio',
      priceHint: 'paid',
      hasSample: true,
    });
    expect(JSON.stringify(body)).not.toMatch(/elevenlabs|selfhosted/i);
  });

  it('leaves the wizard config as it was with the lever off or nothing published', async () => {
    const off = await getWizardConfig(reqOf(false), depsOf([voice()]).deps);
    const none = await getWizardConfig(reqOf(true), depsOf([]).deps);
    const plain = await getWizardConfig(reqOf(false), {
      findBalanceByUser: async () => null,
    } as unknown as ClipWizardDeps);
    expect(off.body).toEqual(plain.body);
    expect(none.body).toEqual(plain.body);
  });
});
