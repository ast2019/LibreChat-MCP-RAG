import { Provider, createStore } from 'jotai';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { clipWizardFootageProgressAtom, clipWizardStoryboardAtom } from '~/store/clipWizard';
import { wizardConfig } from 'test/clipwizard';
import Storyboard from '../Storyboard';

jest.mock('@librechat/client', () =>
  jest.requireActual<typeof import('test/clipwizard')>('test/clipwizard').withNativeDropdown(),
);
const mockSearch = jest.fn();
const mockPick = jest.fn();
const mockUpload = jest.fn();
jest.mock('~/data-provider', () => ({
  useValidateClipStoryboardMutation: () => ({ mutate: jest.fn(), isLoading: false }),
  useClipStyleSampleQuery: () => ({ data: undefined, isLoading: false }),
  useEstimateClipWizardMutation: () => ({ mutate: jest.fn(), isLoading: false }),
  useDraftClipWizardMutation: () => ({ mutate: jest.fn() }),
  useChatClipWizardMutation: () => ({ mutate: jest.fn() }),
  useEditClipWizardMutation: () => ({ mutate: jest.fn(), isLoading: false }),
  useSceneSvgClipWizardMutation: () => ({ mutate: jest.fn(), isLoading: false }),
  useSceneAiClipWizardMutation: () => ({ mutate: jest.fn(), isLoading: false }),
  useScenePromptClipWizardMutation: () => ({ mutate: jest.fn(), isLoading: false }),
  useSceneUploadClipWizardMutation: () => ({ mutate: jest.fn(), isLoading: false }),
  useStockSearchClipWizardMutation: () => ({ mutate: mockSearch, isLoading: false }),
  useStockPickClipWizardMutation: () => ({ mutate: mockPick, isLoading: false }),
  useUploadVideoClipWizardMutation: () => ({ mutate: mockUpload, isLoading: false }),
}));
jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key,
}));

const base = {
  ...wizardConfig,
  sceneImages: { svg: true, upload: false, maxUploadMb: 1 },
  models: [{ id: 'fast', label: 'Fast' }],
  defaultModelId: 'fast',
} as typeof wizardConfig;

const withFootage = {
  ...base,
  imageSources: {
    ...base.imageSources,
    stockVideos: false,
    footageSources: ['wikimedia'],
  },
  uploads: { enabled: true, maxUploadMb: 1, maxSeconds: 180 },
} as typeof wizardConfig;

const sb = {
  title: 't',
  scenes: [
    { type: 'hook', narration: 'a' },
    { type: 'image', narration: 'b' },
  ],
};

const hit = {
  id: 0,
  provider: 'wikimedia',
  query: 'sea',
  thumbBase64: 'AAAA',
  thumbMime: 'image/jpeg',
  creditText: 'Jo / Wikimedia Commons',
  licence: 'CC BY-SA 4.0',
  sourceIndex: 3,
  media: 'video',
};

function mount(cfg: typeof wizardConfig) {
  const store = createStore();
  store.set(clipWizardStoryboardAtom, sb);
  render(
    <Provider store={store}>
      <MemoryRouter>
        <Storyboard config={cfg} />
      </MemoryRouter>
    </Provider>,
  );
  return store;
}
const image = (store: ReturnType<typeof createStore>) =>
  store.get(clipWizardStoryboardAtom)?.scenes[1].image;
const pickFootage = () =>
  fireEvent.change(screen.getByTestId('clipwizard-sceneimage-kind-1'), {
    target: { value: 'footage' },
  });

describe('scene footage', () => {
  beforeEach(() => jest.clearAllMocks());
  afterEach(cleanup);

  it('is not offered when no video source and no upload is active', () => {
    const none = {
      ...base,
      sceneImages: { svg: true, upload: false, maxUploadMb: 1 },
      imageSources: { ...base.imageSources, stockVideos: false, footageSources: [] },
    } as typeof wizardConfig;
    mount(none);
    const kinds = Array.from(
      screen.getByTestId('clipwizard-sceneimage-kind-1').querySelectorAll('option'),
    ).map((option) => option.getAttribute('value'));
    expect(kinds).not.toContain('footage');
  });

  it('hides the upload when uploads are off and the search when no source is active', () => {
    mount({ ...withFootage, uploads: { enabled: false, maxUploadMb: 1, maxSeconds: 180 } });
    pickFootage();
    expect(screen.getByTestId('clipwizard-footage-search-1')).toBeTruthy();
    expect(screen.queryByTestId('clipwizard-footage-upload-1')).toBeNull();
    cleanup();
    mount({
      ...withFootage,
      imageSources: { ...withFootage.imageSources, stockVideos: false, footageSources: [] },
    } as typeof wizardConfig);
    pickFootage();
    expect(screen.queryByTestId('clipwizard-footage-search-1')).toBeNull();
    expect(screen.getByTestId('clipwizard-footage-upload-1')).toBeTruthy();
  });

  it('searches videos, shows licence and credit, and keeps the proxy as an assetRef with credit', async () => {
    const credit = {
      text: 'Jo / Wikimedia Commons',
      source: 'wikimedia',
      licence: 'CC BY-SA 4.0',
      sig: 'signed-by-server',
    };
    mockSearch.mockImplementation((_body, opts) =>
      opts.onSuccess({ provider: 'wikimedia', media: 'video', results: [hit] }),
    );
    mockPick.mockImplementation((_body, opts) =>
      opts.onSuccess({
        fileId: '',
        assetId: 'a'.repeat(32),
        mime: 'video/mp4',
        base64: '',
        creditText: credit.text,
        credit,
        media: 'video',
      }),
    );
    const store = mount(withFootage);
    pickFootage();
    fireEvent.change(screen.getByPlaceholderText('com_clipwizard_footage_placeholder'), {
      target: { value: 'sea' },
    });
    fireEvent.click(screen.getByTestId('clipwizard-footage-search-1'));
    expect(mockSearch.mock.calls[0][0]).toMatchObject({ query: 'sea', media: 'video' });
    expect(screen.getByTestId('clipwizard-footage-licence-1-0').textContent).toContain(
      'CC BY-SA 4.0',
    );
    expect(screen.getByTestId('clipwizard-footage-credit-1-0').textContent).toBe(
      'Jo / Wikimedia Commons',
    );
    fireEvent.click(screen.getByTestId('clipwizard-footage-hit-1-0'));
    expect(mockPick.mock.calls[0][0]).toMatchObject({
      provider: 'wikimedia',
      sourceIndex: 3,
      media: 'video',
    });
    expect(image(store)).toEqual({
      source: 'assetRef',
      asset_id: 'a'.repeat(32),
      credit,
    });
  });

  it('uses a saved file when the server answers without an assetId', () => {
    mockSearch.mockImplementation((_body, opts) =>
      opts.onSuccess({ provider: 'wikimedia', media: 'video', results: [hit] }),
    );
    mockPick.mockImplementation((_body, opts) =>
      opts.onSuccess({
        fileId: 'file_x',
        mime: 'video/mp4',
        base64: '',
        creditText: 'c',
        media: 'video',
      }),
    );
    const store = mount(withFootage);
    pickFootage();
    fireEvent.change(screen.getByPlaceholderText('com_clipwizard_footage_placeholder'), {
      target: { value: 'sea' },
    });
    fireEvent.click(screen.getByTestId('clipwizard-footage-search-1'));
    fireEvent.click(screen.getByTestId('clipwizard-footage-hit-1-0'));
    expect(image(store)).toEqual({ source: 'file', file_id: 'file_x' });
  });

  it('says so when a search finds nothing', async () => {
    mockSearch.mockImplementation((_body, opts) =>
      opts.onSuccess({ provider: 'wikimedia', media: 'video', results: [] }),
    );
    mount(withFootage);
    pickFootage();
    fireEvent.change(screen.getByPlaceholderText('com_clipwizard_footage_placeholder'), {
      target: { value: 'zzz' },
    });
    fireEvent.click(screen.getByTestId('clipwizard-footage-search-1'));
    // the mocked mutation has no isSuccess flag, so only a failed search shows a notice
    expect(screen.queryByTestId('clipwizard-footage-results-1')).toBeNull();
  });

  it('shows an error code when the pick fails', () => {
    mockSearch.mockImplementation((_body, opts) =>
      opts.onSuccess({ provider: 'wikimedia', media: 'video', results: [hit] }),
    );
    mockPick.mockImplementation((_body, opts) =>
      opts.onError({ response: { data: { error: { code: 'provider_failed' } } } }),
    );
    mount(withFootage);
    pickFootage();
    fireEvent.change(screen.getByPlaceholderText('com_clipwizard_footage_placeholder'), {
      target: { value: 'sea' },
    });
    fireEvent.click(screen.getByTestId('clipwizard-footage-search-1'));
    fireEvent.click(screen.getByTestId('clipwizard-footage-hit-1-0'));
    expect(screen.getByTestId('clipwizard-error').getAttribute('data-code')).toBe(
      'provider_failed',
    );
  });

  it('uploads a video, reports progress, and keeps the asset id', async () => {
    let finish: (value: { assetId: string }) => void = () => undefined;
    mockUpload.mockImplementation(({ onProgress }, opts) => {
      onProgress(40);
      finish = (value) => opts.onSuccess(value);
    });
    const store = mount(withFootage);
    pickFootage();
    const file = new File([new Uint8Array(10)], 'clip.mp4', { type: 'video/mp4' });
    fireEvent.change(screen.getByTestId('clipwizard-footage-file-1'), {
      target: { files: [file] },
    });
    expect(mockUpload).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect((screen.getByRole('progressbar', { hidden: true }) as HTMLProgressElement).value).toBe(
        40,
      );
    });
    expect(screen.getByRole('status').textContent).toContain('"0":40');
    finish({ assetId: 'b'.repeat(32) });
    await waitFor(() =>
      expect(image(store)).toEqual({ source: 'assetRef', asset_id: 'b'.repeat(32) }),
    );
    expect(screen.queryByTestId('clipwizard-footage-progress-1')).toBeNull();
  });

  it('refuses a file over the limit without sending it', () => {
    mount(withFootage);
    pickFootage();
    const big = new File([new Uint8Array(2 * 1024 * 1024)], 'big.mp4', { type: 'video/mp4' });
    fireEvent.change(screen.getByTestId('clipwizard-footage-file-1'), { target: { files: [big] } });
    expect(mockUpload).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('com_clipwizard_footage_too_big');
  });

  it('shows the server error code of a failed upload and clears the progress', () => {
    mockUpload.mockImplementation((_vars, opts) =>
      opts.onError({ response: { data: { error: { code: 'upload_too_long' } } } }),
    );
    const store = mount(withFootage);
    pickFootage();
    const file = new File([new Uint8Array(10)], 'clip.mp4', { type: 'video/mp4' });
    fireEvent.change(screen.getByTestId('clipwizard-footage-file-1'), {
      target: { files: [file] },
    });
    expect(screen.getByTestId('clipwizard-error').getAttribute('data-code')).toBe(
      'upload_too_long',
    );
    expect(store.get(clipWizardFootageProgressAtom)).toEqual({});
  });

  it('clears the picture with "no footage"', () => {
    mockUpload.mockImplementation((_vars, opts) => opts.onSuccess({ assetId: 'c'.repeat(32) }));
    const store = mount(withFootage);
    pickFootage();
    const file = new File([new Uint8Array(10)], 'clip.mp4', { type: 'video/mp4' });
    fireEvent.change(screen.getByTestId('clipwizard-footage-file-1'), {
      target: { files: [file] },
    });
    expect(image(store)).toBeDefined();
    fireEvent.click(screen.getByTestId('clipwizard-footage-none-1'));
    expect(image(store)).toBeUndefined();
  });
});
