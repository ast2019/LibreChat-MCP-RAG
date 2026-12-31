import type { StudioSpeaker } from './studio/speaker';
import type { MediaBilling } from '~/media/billing';
import type { ServerRequest } from '~/types';
import { createClipNarrationService } from './narration';
import { StudioProviderError } from './studio/errors';
import { STUDIO_LEDGER_MODEL } from './studio/types';

const appConfig = {
  config: {
    mediaGeneration: {
      enabled: true,
      paidOnly: true,
      endpoint: 'OpenRouter',
      speech: {
        model: 'default/tts',
        voice: 'Kore',
        format: 'mp3',
        estimateUsd: 0.1,
        maxChars: 50,
      },
    },
    clipTools: { studioVoices: { enabled: true } },
  },
  balance: { enabled: true },
  endpoints: {
    custom: [
      {
        name: 'OpenRouter',
        apiKey: 'sk-test',
        baseURL: 'https://openrouter.ai/api/v1',
        models: { default: ['x'] },
        priceMultiplier: 2,
      },
    ],
  },
};
const req = { user: { id: 'u1' }, config: appConfig } as unknown as ServerRequest;
const studio = {
  provider: 'elevenlabs' as const,
  voice: 'studio-ab12cd34',
  model: STUDIO_LEDGER_MODEL,
  lang: 'fa' as const,
  estimateUsdPerKChar: 1,
};

function setup(speaker?: StudioSpeaker) {
  const billing: MediaBilling = {
    hold: jest.fn(async () => ({ release: jest.fn(async () => undefined) })),
    record: jest.fn(async () => undefined),
    refund: jest.fn(async () => true),
  };
  const speechClient = {
    transcribe: jest.fn(),
    synthesize: jest.fn(),
    getGenerationCost: jest.fn(),
  };
  const service = createClipNarrationService({
    billing,
    findBalanceByUser: jest.fn(async () => ({ packId: 'starter' })),
    speechClient,
    studioSpeaker: speaker,
  });
  return { service, billing, speechClient };
}

describe('narration with studio voices', () => {
  it('prepares the text of a self-hosted (route B) voice: digits and dates in words', async () => {
    const speaker: StudioSpeaker = jest.fn(async () => ({
      audio: Buffer.from('wav'),
      format: 'wav' as const,
    }));
    const { service } = setup(speaker);
    await service.generate(req, 'سال ۱۴۰۳ بود.', { ...studio, provider: 'selfhosted' as const });
    const spoken = (speaker as jest.Mock).mock.calls[0][1].text as string;
    expect(spoken).not.toMatch(/[0-9۰-۹]/);
    expect(spoken).toContain('هزار');
  });

  it('leaves the text of the hosted clone (route A) as written', async () => {
    const speaker: StudioSpeaker = jest.fn(async () => ({
      audio: Buffer.from('mp3'),
      format: 'mp3' as const,
    }));
    const { service } = setup(speaker);
    await service.generate(req, 'سال ۱۴۰۳', studio);
    expect((speaker as jest.Mock).mock.calls[0][1].text).toBe('سال ۱۴۰۳');
  });

  it('speaks through the studio speaker and charges the per-character estimate once', async () => {
    const speaker: StudioSpeaker = jest.fn(async () => ({
      audio: Buffer.from('mp3'),
      format: 'mp3' as const,
    }));
    const { service, billing, speechClient } = setup(speaker);
    const made = await service.generate(req, 'ten chars!', studio);
    /** 10 characters at $1 per 1000 chars is $0.01, at the 2x markup */
    expect(made).toMatchObject({ ok: true, type: 'audio/mpeg', credits: 20_000 });
    expect(speaker).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }), {
      voice: 'studio-ab12cd34',
      provider: 'elevenlabs',
      text: 'ten chars!',
      lang: 'fa',
    });
    expect(speechClient.synthesize).not.toHaveBeenCalled();
    expect(billing.record).toHaveBeenCalledTimes(1);
    expect(billing.record).toHaveBeenCalledWith(
      req,
      expect.objectContaining({ model: STUDIO_LEDGER_MODEL }),
      20_000,
    );
  });

  it('refunds earlier pieces and throws when a later piece fails, with no provider text', async () => {
    const speaker: StudioSpeaker = jest
      .fn()
      .mockResolvedValueOnce({ audio: Buffer.from('a'), format: 'mp3' })
      .mockRejectedValueOnce(new StudioProviderError('quota'));
    const { service, billing } = setup(speaker);
    const text = 'First sentence is here. Second sentence follows now and is long.';
    await expect(service.generate(req, text, studio)).rejects.toThrow('studio provider: quota');
    expect(billing.refund).toHaveBeenCalledTimes(1);
  });

  it('charges nothing when the first piece fails', async () => {
    const speaker: StudioSpeaker = jest
      .fn()
      .mockRejectedValue(new StudioProviderError('unavailable'));
    const { service, billing } = setup(speaker);
    await expect(service.generate(req, 'short', studio)).rejects.toThrow();
    expect(billing.record).not.toHaveBeenCalled();
    expect(billing.refund).not.toHaveBeenCalled();
  });

  it('makes a sample at the platform cost: no hold, no ledger row', async () => {
    const speaker: StudioSpeaker = jest.fn(async () => ({
      audio: Buffer.from('x'),
      format: 'wav' as const,
    }));
    const { service, billing } = setup(speaker);
    const made = await service.generate(req, 'sample', studio, { chargeUser: false });
    expect(made).toMatchObject({ ok: true, type: 'audio/wav', credits: 0 });
    expect(billing.hold).not.toHaveBeenCalled();
    expect(billing.record).not.toHaveBeenCalled();
  });

  it('holds the estimate at reserve time and answers unconfigured without a speaker', async () => {
    const { service, billing } = setup();
    const reserved = await service.reserve(req, ['one line'], studio);
    expect(reserved.ok).toBe(true);
    expect(billing.hold).toHaveBeenCalledWith(
      req,
      expect.objectContaining({ model: STUDIO_LEDGER_MODEL }),
      expect.any(Number),
    );
    expect(await service.generate(req, 'x', studio)).toEqual({ ok: false, code: 'unconfigured' });
  });
});
