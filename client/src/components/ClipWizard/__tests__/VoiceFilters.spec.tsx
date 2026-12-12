import { Provider, createStore } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { TClipWizardConfigResponse } from 'librechat-data-provider';
import { clipWizardVoiceFilterAtom, clipWizardVoiceIdAtom } from '~/store/clipWizard';
import { wizardConfig as base } from 'test/clipwizard';
import Settings from '../Settings';

const mockMutate = jest.fn();
jest.mock('@librechat/client', () =>
  jest.requireActual<typeof import('test/clipwizard')>('test/clipwizard').withNativeDropdown(),
);
jest.mock('~/data-provider', () => ({
  useDraftClipWizardMutation: () => ({ mutate: jest.fn(), isLoading: false }),
  useClipVoiceSampleMutation: () => ({ mutate: mockMutate }),
  useClipTtsTextMutation: () => ({ mutate: jest.fn(), isLoading: false }),
  useClipStyleSampleQuery: () => ({ data: undefined, isLoading: false }),
}));
jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key,
}));

const studio = (id: string, label: string, extra: object) => ({
  id,
  label,
  lang: 'fa' as const,
  provider: 'studio' as const,
  priceHint: 'paid' as const,
  hasSample: true,
  ...extra,
});

const config: TClipWizardConfigResponse = {
  ...base,
  tones: [{ id: 'calm', label: 'Calm', voices: [], speed: 1 }],
  voices: [
    studio('studio-a', 'Sara', { gender: 'female', age: 'young', tone: 'calm' }),
    studio('studio-b', 'Reza', { gender: 'male', age: 'adult' }),
    studio('studio-c', 'Mina', { gender: 'female', age: 'adult' }),
  ],
};

function setup(cfg = config) {
  const store = createStore();
  render(
    <Provider store={store}>
      <MemoryRouter>
        <Settings config={cfg} />
      </MemoryRouter>
    </Provider>,
  );
  return store;
}
const group = (name: string) => screen.getByTestId(`clipwizard-voice-filter-${name}`);
const names = () => screen.getAllByRole('radio').map((el) => el.closest('li')?.textContent ?? '');

describe('ClipWizard voice filters', () => {
  beforeEach(() => mockMutate.mockReset());

  it('shows every voice with all filters on All', () => {
    setup();
    expect(screen.getByText('Sara')).toBeInTheDocument();
    expect(screen.getByText('Reza')).toBeInTheDocument();
    expect(screen.getByText('Mina')).toBeInTheDocument();
  });

  it('narrows by one filter and by a combination', () => {
    setup();
    fireEvent.click(
      within(group('gender')).getByRole('button', { name: 'com_clipwizard_voice_filter_female' }),
    );
    expect(screen.queryByText('Reza')).not.toBeInTheDocument();
    expect(screen.getByText('Sara')).toBeInTheDocument();
    fireEvent.click(
      within(group('age')).getByRole('button', { name: 'com_clipwizard_voice_filter_adult' }),
    );
    expect(screen.queryByText('Sara')).not.toBeInTheDocument();
    expect(screen.getByText('Mina')).toBeInTheDocument();
    expect(names().join()).not.toContain('Reza');
  });

  it('filters by tone with the tone label', () => {
    setup();
    fireEvent.click(within(group('tone')).getByRole('button', { name: 'Calm' }));
    expect(screen.getByText('Sara')).toBeInTheDocument();
    expect(screen.queryByText('Mina')).not.toBeInTheDocument();
  });

  it('says so when nothing matches, and All brings the voices back', () => {
    const store = setup();
    fireEvent.click(
      within(group('gender')).getByRole('button', { name: 'com_clipwizard_voice_filter_male' }),
    );
    fireEvent.click(
      within(group('age')).getByRole('button', { name: 'com_clipwizard_voice_filter_young' }),
    );
    expect(screen.getByTestId('clipwizard-voice-filter-empty')).toBeInTheDocument();
    fireEvent.click(
      within(group('age')).getByRole('button', { name: 'com_clipwizard_voice_filter_all' }),
    );
    expect(store.get(clipWizardVoiceFilterAtom).age).toBe('all');
    expect(screen.getByText('Reza')).toBeInTheDocument();
    expect(screen.queryByTestId('clipwizard-voice-filter-empty')).not.toBeInTheDocument();
  });

  it('keeps the chosen voice in the list when a filter would hide it', () => {
    const store = createStore();
    store.set(clipWizardVoiceIdAtom, 'studio-b');
    render(
      <Provider store={store}>
        <MemoryRouter>
          <Settings config={config} />
        </MemoryRouter>
      </Provider>,
    );
    fireEvent.click(
      within(group('gender')).getByRole('button', { name: 'com_clipwizard_voice_filter_female' }),
    );
    expect(screen.getByRole('radio', { name: /Reza/ })).toBeChecked();
    expect(store.get(clipWizardVoiceIdAtom)).toBe('studio-b');
  });

  it('hides the whole filter block when no voice has an attribute', () => {
    setup(base);
    expect(screen.queryByTestId('clipwizard-voice-filters')).not.toBeInTheDocument();
  });

  it('hides only the groups no voice carries', () => {
    setup({ ...config, voices: config.voices.map(({ tone: _tone, ...voice }) => voice) });
    expect(screen.queryByTestId('clipwizard-voice-filter-tone')).not.toBeInTheDocument();
    expect(group('gender')).toBeInTheDocument();
  });

  it('plays the sample of a filtered voice through the sample flow', () => {
    mockMutate.mockImplementation((_vars, options) =>
      options.onSuccess({ voiceId: 'studio-c', mime: 'audio/mpeg', base64: 'AAAA', cached: true }),
    );
    (globalThis as unknown as { Audio: unknown }).Audio = jest.fn(() => ({
      play: () => Promise.resolve(),
    }));
    setup();
    fireEvent.click(
      within(group('age')).getByRole('button', { name: 'com_clipwizard_voice_filter_adult' }),
    );
    fireEvent.click(
      within(group('gender')).getByRole('button', { name: 'com_clipwizard_voice_filter_female' }),
    );
    fireEvent.click(screen.getByRole('button', { name: /com_clipwizard_voice_play.*Mina/ }));
    expect(mockMutate.mock.calls[0][0]).toEqual({ voiceId: 'studio-c' });
  });
});
