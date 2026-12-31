import {
  clipProjectSettingsSchema,
  clipWizardBuildModes,
  clipWizardDraftRequestSchema,
  clipWizardRenderRequestSchema,
} from '../src';

describe('clip build mode after «سریع» was removed', () => {
  it('lists two modes', () => {
    expect([...clipWizardBuildModes]).toEqual(['storyboard', 'effects']);
  });

  it('reads quick on a draft request, a render request and a saved project as storyboard', () => {
    const draft = clipWizardDraftRequestSchema.parse({
      topic: 'solar power',
      settings: {},
      modelId: 'm',
      buildMode: 'quick',
    });
    expect(draft.buildMode).toBe('storyboard');
    const project = clipProjectSettingsSchema.parse({ mode: 'quick' });
    expect(project.mode).toBe('storyboard');
    const render = clipWizardRenderRequestSchema.safeParse({
      storyboard: { title: 't', scenes: [{ type: 'hook' }] },
      settings: { mode: 'quick' },
    });
    expect(render.success ? render.data.settings.mode : null).toBe('storyboard');
  });

  it('still rejects a mode that never existed, and keeps effects', () => {
    expect(clipProjectSettingsSchema.safeParse({ mode: 'turbo' }).success).toBe(false);
    expect(clipProjectSettingsSchema.parse({ mode: 'effects' }).mode).toBe('effects');
    expect(clipProjectSettingsSchema.parse({}).mode).toBeUndefined();
  });
});
