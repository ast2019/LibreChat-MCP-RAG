import { isTextToImageModel } from './models';

describe('isTextToImageModel', () => {
  it.each([
    'krea/k3-edit',
    'recraft/recraft-v4-styles',
    'recraft/recraft-v4-styles-pro',
    'recraft/recraft-v4-styles-pro-vector',
    'recraft/recraft-v4-styles-vector',
    'recraft/remove-background',
    'tencent/hy-world-2.1-panorama',
  ])('hides %s, which cannot make a sample picture', (id) => {
    expect(isTextToImageModel({ id })).toBe(false);
  });

  it.each(['black-forest-labs/flux.2-pro', 'recraft/recraft-v4', 'google/gemini-2.5-flash-image'])(
    'keeps %s',
    (id) => {
      expect(isTextToImageModel({ id })).toBe(true);
    },
  );
});
