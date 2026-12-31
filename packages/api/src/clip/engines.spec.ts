import {
  buildModeOf,
  engineForMode,
  engineOf,
  refundableFailure,
  resolveBuildEngine,
} from './engines';

const ON = {
  HYPERFRAMES_SERVICE_URL: 'http://hyperframes:3300',
  HYPERFRAMES_SERVICE_TOKEN: 'h'.repeat(40),
};
const effectsOn = { hyperframes: { enabled: true, templates: ['counter'] } } as never;
const effectsOff = { hyperframes: { enabled: false, templates: ['counter'] } } as never;

describe('clip engines', () => {
  it('reads an absent, unknown or removed mode as storyboard', () => {
    expect(buildModeOf(undefined)).toBe('storyboard');
    expect(buildModeOf('quick')).toBe('storyboard');
    expect(buildModeOf('nonsense')).toBe('storyboard');
    expect(buildModeOf('effects')).toBe('effects');
    expect(engineForMode('storyboard')).toBe('remotion');
    expect(engineForMode('effects')).toBe('hyperframes');
  });

  it('the storyboard engine is never gated by the effects settings', () => {
    for (const config of [effectsOn, effectsOff]) {
      expect(resolveBuildEngine(undefined, config, {})).toEqual({
        ok: true,
        mode: 'storyboard',
        engine: 'remotion',
      });
      expect(resolveBuildEngine('quick', config, {})).toMatchObject({
        ok: true,
        mode: 'storyboard',
      });
    }
  });

  it('effects is refused, not swapped for storyboard, when its switch, templates or worker is missing', () => {
    expect(resolveBuildEngine('effects', effectsOn, ON)).toMatchObject({
      ok: true,
      mode: 'effects',
    });
    expect(resolveBuildEngine('effects', effectsOff, ON)).toEqual({ ok: false });
    expect(resolveBuildEngine('effects', effectsOn, {})).toEqual({ ok: false });
    expect(
      resolveBuildEngine('effects', { hyperframes: { enabled: true, templates: [] } } as never, ON),
    ).toEqual({ ok: false });
  });

  it('tells jobs apart: stored jobs without an engine are storyboard jobs', () => {
    const request = (engine?: 'remotion' | 'hyperframes') => ({ request: { engine } as never });
    expect(engineOf(undefined)).toBe('remotion');
    expect(engineOf(request())).toBe('remotion');
    expect(engineOf(request('hyperframes'))).toBe('hyperframes');
  });

  it('refunds by the rule of the job own engine', () => {
    expect(refundableFailure('remotion', 'image_failed')).toBe(true);
    expect(refundableFailure('remotion', 'render_failed')).toBe(false);
    expect(refundableFailure('hyperframes', 'render_failed')).toBe(true);
    expect(refundableFailure('hyperframes', 'cancelled')).toBe(false);
  });
});
