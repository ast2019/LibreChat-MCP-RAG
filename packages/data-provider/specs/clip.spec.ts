import { clipToolsSchema } from '../src/clip';

describe('clipToolsSchema.hyperframes', () => {
  it('is off with no templates by default, so other deployments keep one engine', () => {
    const config = clipToolsSchema.parse({});
    expect(config.hyperframes).toEqual({
      enabled: false,
      templates: [],
      timeoutSec: 600,
      maxConcurrent: 1,
      maxQueue: 4,
    });
  });

  it('accepts an allow-list and limits', () => {
    const config = clipToolsSchema.parse({
      hyperframes: {
        enabled: true,
        templates: ['bar-chart', 'steps'],
        timeoutSec: 900,
        maxQueue: 8,
      },
    });
    expect(config.hyperframes.enabled).toBe(true);
    expect(config.hyperframes.templates).toEqual(['bar-chart', 'steps']);
    expect(config.hyperframes.timeoutSec).toBe(900);
    expect(config.hyperframes.maxQueue).toBe(8);
  });

  it.each([
    [{ templates: ['../etc'] }],
    [{ templates: ['Bar Chart'] }],
    [{ timeoutSec: 10 }],
    [{ maxConcurrent: 5 }],
    [{ maxQueue: 0 }],
  ])('refuses %j', (hyperframes) => {
    expect(clipToolsSchema.safeParse({ hyperframes }).success).toBe(false);
  });

  it('leaves the storyboard engine settings as they were', () => {
    const config = clipToolsSchema.parse({ hyperframes: { enabled: true } });
    expect(config.maxConcurrent).toBe(1);
    expect(config.renderTimeoutSec).toBe(600);
  });
});

describe('clipToolsSchema.studioVoices', () => {
  it('is off by default with the documented limits', () => {
    const { studioVoices } = clipToolsSchema.parse({});
    expect(studioVoices.enabled).toBe(false);
    expect(studioVoices.maxUploadMb).toBe(100);
    expect(studioVoices.minSeconds).toBe(10);
    expect(studioVoices.maxSeconds).toBe(600);
    expect(studioVoices.maxVoices).toBe(30);
    expect(studioVoices.elevenlabs.model).toBe('eleven_v3');
    expect(studioVoices.selfhosted.piperVoice).toBe('amir');
    expect(studioVoices.sampleTextFa.length).toBeGreaterThan(10);
  });

  it('leaves the voice catalogue and the other settings as they were', () => {
    const config = clipToolsSchema.parse({ studioVoices: { enabled: true } });
    expect(config.voices.map((voice) => voice.id)).toEqual(
      clipToolsSchema.parse({}).voices.map((voice) => voice.id),
    );
    expect(config.maxConcurrent).toBe(1);
  });

  it.each([[{ piperVoice: 'gyro' }], [{ timeoutSec: 1 }]])(
    'refuses selfhosted %j',
    (selfhosted) => {
      expect(clipToolsSchema.safeParse({ studioVoices: { selfhosted } }).success).toBe(false);
    },
  );

  it('accepts studio providers with gender, tone and age on a catalogue entry', () => {
    const parsed = clipToolsSchema.safeParse({
      voices: [
        {
          id: 'studio-sara',
          label: 'سارا',
          lang: 'fa',
          provider: 'elevenlabs',
          voice: 'studio-sara',
          gender: 'female',
          tone: 'calm',
          age: 'adult',
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});
