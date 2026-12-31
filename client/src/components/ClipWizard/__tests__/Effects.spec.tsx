import { Provider, createStore } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import type { TClipWizardConfigResponse } from 'librechat-data-provider';
import {
  clipWizardBuildModeAtom,
  clipWizardImagesAtom,
  clipWizardMusicAtom,
  clipWizardSettingsConfirmedAtom,
  clipWizardStepAtom,
  clipWizardStoryboardAtom,
  clipWizardVoiceIdAtom,
  defaultClipWizardImages,
} from '~/store/clipWizard';
import { wizardConfig } from 'test/clipwizard';
import ModeCards from '../ModeCards';
import Effects from '../Effects';
import Preview from '../Preview';
import Render from '../Render';

const mockPlan = jest.fn();
const mockRender = jest.fn();
let mockPlanLoading = false;
jest.mock('~/data-provider', () => ({
  usePlanClipEffectsMutation: () => ({ mutate: mockPlan, isLoading: mockPlanLoading }),
  usePreviewClipWizardMutation: () => ({ mutate: jest.fn(), isLoading: false }),
  useStartClipRenderMutation: () => ({ mutate: mockRender, isLoading: false }),
}));
jest.mock('~/components/Chat/Messages/Content/MediaJob', () => ({
  __esModule: true,
  default: () => <div data-testid="media-job" />,
}));
jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key,
}));

const effectsOn: TClipWizardConfigResponse = {
  ...wizardConfig,
  effects: {
    enabled: true,
    templates: [
      {
        id: 'kinetic-title',
        family: 'typography',
        label: 'عنوان متحرک',
        description: 'd',
        needsFootage: 'none',
      },
      {
        id: 'counter',
        family: 'data-charts',
        label: 'شمارندهٔ عدد',
        description: 'd',
        needsFootage: 'none',
      },
    ],
  },
};
const effectsOff: TClipWizardConfigResponse = {
  ...wizardConfig,
  effects: { enabled: false, templates: [] },
};

const board = {
  title: 't',
  scenes: [
    { type: 'hook', narration: 'الف' },
    { type: 'stat', narration: 'ب' },
  ],
};
const planned = {
  ...board,
  scenes: [
    { ...board.scenes[0], effect: { template: 'kinetic-title', props: { title: 'الف' } } },
    { ...board.scenes[1], effect: { template: 'counter', props: { value: 3 } } },
  ],
};

function mount(
  node: JSX.Element,
  seed: (store: ReturnType<typeof createStore>) => void = () => undefined,
) {
  const store = createStore();
  seed(store);
  render(
    <Provider store={store}>
      <MemoryRouter>{node}</MemoryRouter>
    </Provider>,
  );
  return store;
}

describe('ClipWizard mode cards', () => {
  it('shows the three functional names with their one-line explanation, as radios', () => {
    mount(<ModeCards config={effectsOn} />);
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);
    for (const [mode, key] of [
      ['storyboard', 'com_clipwizard_build_storyboard'],
      ['effects', 'com_clipwizard_build_effects'],
      ['quick', 'com_clipwizard_build_quick'],
    ]) {
      const card = screen.getByTestId(`clipwizard-build-${mode}`);
      expect(card).toHaveTextContent(key);
      expect(card).toHaveTextContent(`${key}_hint`);
    }
    expect(screen.getByRole('radio', { name: 'com_clipwizard_build_storyboard' })).toBeChecked();
    expect(
      screen.getByRole('radio', { name: 'com_clipwizard_build_effects' }),
    ).toHaveAccessibleDescription('com_clipwizard_build_effects_hint');
  });

  it('hides the effects card when the site has the mode off, and an old choice falls back', () => {
    mount(<ModeCards config={effectsOff} />, (store) =>
      store.set(clipWizardBuildModeAtom, 'effects'),
    );
    expect(screen.queryByTestId('clipwizard-build-effects')).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByRole('radio', { name: 'com_clipwizard_build_storyboard' })).toBeChecked();
  });

  it('hides the effects card when the server sends no effects field (older server)', () => {
    const { effects: _effects, ...old } = effectsOn;
    mount(<ModeCards config={old} />);
    expect(screen.queryByTestId('clipwizard-build-effects')).toBeNull();
  });

  it('picks a mode; quick fills a free voice and music and lets the AI write at once', () => {
    const store = mount(<ModeCards config={effectsOn} />);
    fireEvent.click(screen.getByRole('radio', { name: 'com_clipwizard_build_effects' }));
    expect(store.get(clipWizardBuildModeAtom)).toBe('effects');
    expect(store.get(clipWizardSettingsConfirmedAtom)).toBe(false);
    fireEvent.click(screen.getByRole('radio', { name: 'com_clipwizard_build_quick' }));
    expect(store.get(clipWizardBuildModeAtom)).toBe('quick');
    expect(store.get(clipWizardVoiceIdAtom)).toBe('fa-IR-DilaraNeural');
    expect(store.get(clipWizardMusicAtom)).toBe('ambient');
    expect(store.get(clipWizardSettingsConfirmedAtom)).toBe(true);
  });

  it('quick drops a paid picture source for a free one and explains what it fixed', () => {
    const store = mount(<ModeCards config={effectsOn} />, (s) =>
      s.set(clipWizardImagesAtom, { source: 'openrouter' }),
    );
    expect(screen.queryByTestId('clipwizard-build-quick-note')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'com_clipwizard_build_quick' }));
    expect(store.get(clipWizardImagesAtom)).toEqual(
      defaultClipWizardImages(effectsOn.imageSources),
    );
    expect(store.get(clipWizardImagesAtom).source).not.toBe('openrouter');
    expect(screen.getByTestId('clipwizard-build-quick-note')).toHaveTextContent(
      'com_clipwizard_build_quick_note',
    );
  });

  it('quick keeps a free picture source the user already chose', () => {
    const store = mount(<ModeCards config={effectsOn} />, (s) =>
      s.set(clipWizardImagesAtom, { source: 'stock' }),
    );
    fireEvent.click(screen.getByRole('radio', { name: 'com_clipwizard_build_quick' }));
    expect(store.get(clipWizardImagesAtom)).toEqual({ source: 'stock' });
  });

  it('leaving quick takes back the settings confirmation quick gave, so the settings are seen', () => {
    const store = mount(<ModeCards config={effectsOn} />);
    fireEvent.click(screen.getByRole('radio', { name: 'com_clipwizard_build_quick' }));
    expect(store.get(clipWizardSettingsConfirmedAtom)).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'com_clipwizard_build_storyboard' }));
    expect(store.get(clipWizardSettingsConfirmedAtom)).toBe(false);
    expect(screen.queryByTestId('clipwizard-build-quick-note')).toBeNull();
  });

  it('leaving quick keeps a confirmation the user gave in the settings step', () => {
    const store = mount(<ModeCards config={effectsOn} />, (s) =>
      s.set(clipWizardSettingsConfirmedAtom, true),
    );
    fireEvent.click(screen.getByRole('radio', { name: 'com_clipwizard_build_quick' }));
    fireEvent.click(screen.getByRole('radio', { name: 'com_clipwizard_build_effects' }));
    expect(store.get(clipWizardSettingsConfirmedAtom)).toBe(true);
  });

  it('never shows an engine name', () => {
    mount(<ModeCards config={effectsOn} />);
    expect(document.body.textContent).not.toMatch(/remotion|hyperframes/i);
  });
});

describe('ClipWizard effects step', () => {
  beforeEach(() => {
    mockPlan.mockReset();
    mockRender.mockReset();
    mockPlanLoading = false;
  });

  it('asks the AI for an animation per scene without footage and shows the Persian labels', () => {
    mockPlan.mockImplementation((_vars, options) =>
      options.onSuccess({ storyboard: planned, credits: 5 }),
    );
    const store = mount(<Effects config={effectsOn} />, (s) =>
      s.set(clipWizardStoryboardAtom, board),
    );
    expect(screen.getAllByText('com_clipwizard_effects_none')).toHaveLength(2);
    expect(screen.getByTestId('clipwizard-effects-needed')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('clipwizard-effects-plan'));
    expect(mockPlan).toHaveBeenCalledWith(
      { modelId: 'm1', storyboard: board, footage: false },
      expect.any(Object),
    );
    expect(store.get(clipWizardStoryboardAtom)).toEqual(planned);
    expect(screen.getByText('عنوان متحرک')).toBeInTheDocument();
    expect(screen.getByText('شمارندهٔ عدد')).toBeInTheDocument();
    expect(screen.queryByTestId('clipwizard-effects-needed')).toBeNull();
    expect(screen.getByTestId('clipwizard-effects-plan')).toHaveTextContent(
      'com_clipwizard_effects_again',
    );
  });

  it('shows the working state while the AI chooses', () => {
    mockPlanLoading = true;
    mount(<Effects config={effectsOn} />, (s) => s.set(clipWizardStoryboardAtom, board));
    expect(screen.getByRole('status')).toHaveTextContent('com_clipwizard_effects_working');
    expect(screen.getByTestId('clipwizard-effects-plan')).toBeDisabled();
  });

  it('shows the stable error and keeps the storyboard when the AI fails', () => {
    mockPlan.mockImplementation((_vars, options) =>
      options.onError({ response: { data: { error: { code: 'insufficient_credit' } } } }),
    );
    const store = mount(<Effects config={effectsOn} />, (s) =>
      s.set(clipWizardStoryboardAtom, board),
    );
    fireEvent.click(screen.getByTestId('clipwizard-effects-plan'));
    expect(screen.getByTestId('clipwizard-error')).toHaveAttribute(
      'data-code',
      'insufficient_credit',
    );
    expect(store.get(clipWizardStoryboardAtom)).toEqual(board);
  });

  it('renders nothing without scenes', () => {
    mount(<Effects config={effectsOn} />);
    expect(screen.queryByTestId('clipwizard-effects')).toBeNull();
  });

  it('the preview step explains there are no key frames for effects clips', () => {
    mount(<Preview config={effectsOn} />, (s) => {
      s.set(clipWizardBuildModeAtom, 'effects');
      s.set(clipWizardStoryboardAtom, planned);
      s.set(clipWizardStepAtom, 'preview');
    });
    expect(screen.getByTestId('clipwizard-preview-effects')).toBeInTheDocument();
    expect(screen.queryByTestId('clipwizard-preview-make')).toBeNull();
  });

  it('renders an effects clip with the mode and no image source, only once every scene has an animation', () => {
    mount(<Render config={effectsOn} />, (s) => {
      s.set(clipWizardBuildModeAtom, 'effects');
      s.set(clipWizardStoryboardAtom, board);
    });
    expect(screen.getByTestId('clipwizard-render-effects')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'com_clipwizard_render_start' })).toBeDisabled();
  });

  it('sends settings.mode effects when the scenes are ready', () => {
    mount(<Render config={effectsOn} />, (s) => {
      s.set(clipWizardBuildModeAtom, 'effects');
      s.set(clipWizardStoryboardAtom, planned);
    });
    fireEvent.click(screen.getByRole('button', { name: 'com_clipwizard_render_start' }));
    const [payload] = mockRender.mock.calls[0];
    expect(payload.settings.mode).toBe('effects');
    expect(payload.settings.images).toBeUndefined();
  });

  it('with the mode off a storyboard render is sent as before (no mode)', () => {
    mount(<Render config={effectsOff} />, (s) => {
      s.set(clipWizardBuildModeAtom, 'effects');
      s.set(clipWizardStoryboardAtom, board);
    });
    fireEvent.click(screen.getByRole('button', { name: 'com_clipwizard_render_start' }));
    expect(mockRender.mock.calls[0][0].settings.mode).toBeUndefined();
  });
});
