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
