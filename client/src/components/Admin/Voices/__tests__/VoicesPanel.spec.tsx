import { Provider, createStore } from 'jotai';
import userEvent from '@testing-library/user-event';
import { render as baseRender, screen, waitFor, within } from '@testing-library/react';
import type { TStudioVoice, TStudioVoiceRoute } from 'librechat-data-provider';
import VoicesPanel from '../VoicesPanel';

const render = (ui: React.ReactElement) =>
  baseRender(<Provider store={createStore()}>{ui}</Provider>);

const mockList = jest.fn();
const mockCreate = jest.fn();
const mockChoose = jest.fn();
const mockPublish = jest.fn();
const mockRemove = jest.fn();
const mockBuild = jest.fn();
const mockUpdate = jest.fn();
const mockRebuildAll = jest.fn();
const mockService = jest.fn();
const mockServiceRefetch = jest.fn();
let mockCreateLoading = false;

jest.mock('~/hooks', () => ({
  useLocalize: jest.requireActual('~/hooks/useLocalize').default,
}));

jest.mock('@librechat/client', () => ({
  ...jest.requireActual('@librechat/client'),
  useToastContext: () => ({ showToast: jest.fn() }),
}));

jest.mock('~/data-provider', () => ({
  useAdminVoicesQuery: () => mockList(),
  useAdminVoiceAudioQuery: () => ({ data: undefined, isError: false }),
  useAdminCreateVoiceMutation: () => ({ mutate: mockCreate, isLoading: mockCreateLoading }),
  useAdminUpdateVoiceMutation: () => ({ mutate: mockUpdate, isLoading: false }),
  useAdminRebuildFailedVoicesMutation: () => ({ mutate: mockRebuildAll, isLoading: false }),
  useAdminVoicesServiceQuery: () => ({ ...mockService(), refetch: mockServiceRefetch }),
  useAdminBuildVoiceMutation: () => ({ mutate: mockBuild, isLoading: false }),
  useAdminChooseVoiceRouteMutation: () => ({ mutate: mockChoose, isLoading: false }),
  useAdminPublishVoiceMutation: () => ({ mutate: mockPublish, isLoading: false }),
  useAdminDeleteVoiceMutation: () => ({ mutate: mockRemove, isLoading: false }),
}));

const limits = { maxUploadMb: 100, minSeconds: 10, maxSeconds: 600, maxVoices: 30 };

const voice = (patch: Partial<TStudioVoice> = {}): TStudioVoice => ({
  id: 'studio-sara',
  label: 'Sara',
  lang: 'fa',
  gender: 'female',
  tone: 'calm',
  status: 'ready',
  published: false,
  chosenRoute: null,
  recording: { durationSec: 90, bytes: 1000, sha256: 'abc' },
  routes: {
    a: { state: 'ready', hasSample: true },
    b: { state: 'ready', hasSample: true },
  },
  ...patch,
});

const listOf = (voices: TStudioVoice[], enabled = true, availableRoutes?: TStudioVoiceRoute[]) => ({
  isLoading: false,
  isError: false,
  data: { enabled, voices, limits, ...(availableRoutes ? { availableRoutes } : {}) },
});

const PROVIDER_NAMES = /elevenlabs|openvoice|piper|openrouter/i;

beforeEach(() => {
  jest.clearAllMocks();
  mockCreateLoading = false;
  mockList.mockReturnValue(listOf([]));
  mockService.mockReturnValue({ data: undefined, isError: false, isFetching: false });
});

describe('VoicesPanel', () => {
  it('shows the recording guidance without naming any provider', () => {
    const { container } = render(<VoicesPanel />);
    const guidance = screen.getByTestId('voices-guidance');
    expect(guidance).toHaveTextContent('WAV, MP3, M4A, OGG or WebM are accepted');
    expect(guidance).toHaveTextContent('for MP3 use 192 kbps or higher');
    expect(guidance).toHaveTextContent('-12 to -6 dB');
    expect(guidance).toHaveTextContent('1 to 3 minutes');
    expect(guidance).toHaveTextContent('10 to 30 seconds');
    expect(guidance).toHaveTextContent('One tone per file');
    expect(container.textContent).not.toMatch(PROVIDER_NAMES);
  });

  it('shows a loading state', () => {
    mockList.mockReturnValue({ isLoading: true, isError: false, data: undefined });
    render(<VoicesPanel />);
    expect(screen.getByRole('status', { name: 'Loading...' })).toBeInTheDocument();
    expect(screen.queryByTestId('voices-upload')).not.toBeInTheDocument();
  });

  it('shows a load error', () => {
    mockList.mockReturnValue({ isLoading: false, isError: true, data: undefined });
    render(<VoicesPanel />);
    expect(screen.getByRole('alert')).toHaveTextContent('could not be loaded');
  });

  it('shows the empty state and the upload form', () => {
    render(<VoicesPanel />);
    expect(screen.getByTestId('voices-empty')).toBeInTheDocument();
    expect(screen.getByTestId('voices-upload')).toBeInTheDocument();
  });

  it('says so when voices are turned off', () => {
    mockList.mockReturnValue(listOf([], false));
    render(<VoicesPanel />);
    expect(screen.getByText('Voices are turned off on this server.')).toBeInTheDocument();
    expect(screen.queryByTestId('voices-upload')).not.toBeInTheDocument();
  });

  it('lists voices with route badges and no provider names', () => {
    mockList.mockReturnValue(
      listOf([
        voice({
          status: 'building',
          routes: {
            a: { state: 'building', hasSample: false },
            b: { state: 'failed', hasSample: false, errorCode: 'provider_failed' },
          },
        }),
      ]),
    );
    const { container } = render(<VoicesPanel />);
    const card = screen.getByTestId('voice-card-studio-sara');
    expect(within(card).getByText('Sara')).toBeInTheDocument();
    expect(within(card).getByText('Route A')).toBeInTheDocument();
    expect(within(card).getByText('Route B')).toBeInTheDocument();
    const routeA = screen.getByTestId('voice-route-studio-sara-a');
    expect(within(routeA).getByText('Building')).toBeInTheDocument();
    expect(within(routeA).getByRole('status')).toHaveTextContent('refreshes by itself');
    const routeB = screen.getByTestId('voice-route-studio-sara-b');
    expect(within(routeB).getByText('Failed')).toBeInTheDocument();
    expect(within(routeB).getByRole('alert')).toHaveTextContent('voice service did not answer');
    expect(container.textContent).not.toMatch(PROVIDER_NAMES);
  });

  it('explains a route B failure for an unsupported language', () => {
    mockList.mockReturnValue(
      listOf([
        voice({
          lang: 'en',
          routes: {
            a: { state: 'ready', hasSample: true },
            b: { state: 'failed', hasSample: false, errorCode: 'unsupported_lang' },
          },
        }),
      ]),
    );
    render(<VoicesPanel />);
    const routeB = screen.getByTestId('voice-route-studio-sara-b');
    expect(within(routeB).getByRole('alert')).toHaveTextContent('only has a Persian base voice');
  });

  it('retries a failed route only', async () => {
    mockList.mockReturnValue(
      listOf([
        voice({
          routes: {
            a: { state: 'ready', hasSample: true },
            b: { state: 'failed', hasSample: false, errorCode: 'provider_failed' },
          },
        }),
      ]),
    );
    render(<VoicesPanel />);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mockBuild.mock.calls[0][0]).toEqual({ id: 'studio-sara', routes: ['b'] });
  });

  it('offers no retry on the published route, so a live voice is not rebuilt', () => {
    mockList.mockReturnValue(
      listOf([
        voice({
          published: true,
          chosenRoute: 'b',
          routes: {
            a: { state: 'ready', hasSample: true },
            b: { state: 'failed', hasSample: false, errorCode: 'provider_failed' },
          },
        }),
      ]),
    );
    render(<VoicesPanel />);
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  describe('route B base voice, upgrade rebuild and service check', () => {
    const failedB = (id: string, extra: object = {}) =>
      voice({
        id,
        status: 'failed',
        routes: {
          a: { state: 'idle', hasSample: false },
          b: { state: 'failed', hasSample: false, errorCode: 'rejected', ...extra },
        },
      });

    it('names the base voice and says a female voice is converted from a male one', () => {
      mockList.mockReturnValue(
        listOf([
          voice({
            routes: {
              a: { state: 'idle', hasSample: false },
              b: { state: 'ready', hasSample: true, baseVoice: 'amir' },
            },
          }),
        ]),
      );
      const { container } = render(<VoicesPanel />);
      expect(screen.getByTestId('voice-base-studio-sara')).toHaveTextContent(
        'Base voice: Amir (male)',
      );
      expect(screen.getByTestId('voice-base-note-studio-sara')).toHaveTextContent(
        'No licence-clear female Persian base voice',
      );
      expect(container.textContent).not.toMatch(PROVIDER_NAMES);
    });

    it('has no gender note for a male voice', () => {
      mockList.mockReturnValue(
        listOf([
          voice({
            gender: 'male',
            routes: {
              a: { state: 'idle', hasSample: false },
              b: { state: 'ready', hasSample: true, baseVoice: 'amir' },
            },
          }),
        ]),
      );
      render(<VoicesPanel />);
      expect(screen.queryByTestId('voice-base-note-studio-sara')).not.toBeInTheDocument();
    });

    it('points out a rebuild of this version only', () => {
      mockList.mockReturnValue({
        ...listOf([
          failedB('studio-now', { state: 'building', autoRebuiltFor: '0.40.74' }),
          failedB('studio-before', { autoRebuiltFor: '0.40.70' }),
        ]),
        data: {
          ...listOf([]).data,
          appVersion: '0.40.74',
          voices: [
            failedB('studio-now', { state: 'building', autoRebuiltFor: '0.40.74' }),
            failedB('studio-before', { autoRebuiltFor: '0.40.70' }),
          ],
        },
      });
      render(<VoicesPanel />);
      expect(screen.getByTestId('voice-auto-studio-now')).toHaveTextContent(
        'after the update to version 0.40.74',
      );
      expect(screen.queryByTestId('voice-auto-studio-before')).not.toBeInTheDocument();
    });

    it('rebuilds every failed route B with one button, and hides it when none failed', async () => {
      mockRebuildAll.mockImplementation((_vars, options) =>
        options.onSuccess({ queued: ['studio-a', 'studio-b'] }),
      );
      mockList.mockReturnValue(listOf([failedB('studio-a'), failedB('studio-b')]));
      const { unmount } = render(<VoicesPanel />);
      await userEvent.click(screen.getByTestId('voices-rebuild-all'));
      expect(mockRebuildAll).toHaveBeenCalledTimes(1);
      unmount();
      mockList.mockReturnValue(listOf([voice()]));
      render(<VoicesPanel />);
      expect(screen.queryByTestId('voices-rebuild-all')).not.toBeInTheDocument();
    });

    it('checks the service on demand and shows versions, the model and the base voice service', async () => {
      render(<VoicesPanel />);
      const section = screen.getByTestId('voices-service');
      expect(within(section).queryByRole('status')).not.toBeInTheDocument();
      await userEvent.click(within(section).getByRole('button', { name: 'Check the service' }));
      expect(mockServiceRefetch).toHaveBeenCalledTimes(1);
    });

    it('shows a ready service', () => {
      mockService.mockReturnValue({
        isError: false,
        isFetching: false,
        data: {
          configured: true,
          reachable: true,
          ok: true,
          engine: { torch: '2.6.0+cpu', numpy: '2.4.6', librosa: '0.11.0', checkpoint: true },
          piper: { reachable: true },
        },
      });
      render(<VoicesPanel />);
      const status = within(screen.getByTestId('voices-service')).getByRole('status');
      expect(status).toHaveTextContent('The voice service is ready.');
      expect(status).toHaveTextContent('The voice model is loaded.');
      expect(status).toHaveTextContent('The base voice service answers.');
      expect(status).toHaveTextContent('torch 2.6.0+cpu');
    });

    it('shows a broken or unreachable service', () => {
      mockService.mockReturnValue({
        isError: false,
        isFetching: false,
        data: {
          configured: true,
          reachable: true,
          ok: false,
          engine: { checkpoint: false },
          piper: { reachable: false },
        },
      });
      const { unmount } = render(<VoicesPanel />);
      const status = within(screen.getByTestId('voices-service')).getByRole('status');
      expect(status).toHaveTextContent('did not load');
      expect(status).toHaveTextContent('does not answer');
      unmount();
      mockService.mockReturnValue({
        isError: false,
        isFetching: false,
        data: { configured: true, reachable: false, ok: false, errorCode: 'rejected' },
      });
      render(<VoicesPanel />);
      expect(screen.getByTestId('voices-service')).toHaveTextContent(
        'did not answer (code rejected)',
      );
    });

    it('sends a base voice change, and null to go back to the gender default', async () => {
      mockList.mockReturnValue(listOf([voice({ baseVoice: 'ganji' })]));
      render(<VoicesPanel />);
      await userEvent.click(screen.getByRole('button', { name: 'Edit details' }));
      const form = screen.getByTestId('voice-edit-studio-sara');
      await userEvent.click(within(form).getByTestId('voice-edit-studio-sara-base-voice'));
      await userEvent.click(await screen.findByRole('option', { name: 'By gender' }));
      expect(within(form).getByText(/build route B again/)).toBeInTheDocument();
      await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
      expect(mockUpdate.mock.calls[0][0]).toMatchObject({
        id: 'studio-sara',
        update: { baseVoice: null },
      });
    });

    it('does not send the base voice when it did not change', async () => {
      mockList.mockReturnValue(listOf([voice()]));
      render(<VoicesPanel />);
      await userEvent.click(screen.getByRole('button', { name: 'Edit details' }));
      await userEvent.click(
        within(screen.getByTestId('voice-edit-studio-sara')).getByRole('button', { name: 'Save' }),
      );
      expect(mockUpdate.mock.calls[0][0].update).not.toHaveProperty('baseVoice');
    });
  });

  it('does not let the edit form change the language', async () => {
    mockList.mockReturnValue(listOf([voice()]));
    render(<VoicesPanel />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    const form = screen.getByTestId('voice-edit-studio-sara');
    expect(within(form).queryByText('Language')).not.toBeInTheDocument();
    expect(within(form).getByText('Gender')).toBeInTheDocument();
  });

  it('keeps a route radio disabled until that route is ready, and publish until one is chosen', async () => {
    mockList.mockReturnValue(
      listOf([
        voice({
          routes: {
            a: { state: 'ready', hasSample: true },
            b: { state: 'building', hasSample: false },
          },
        }),
      ]),
    );
    render(<VoicesPanel />);
    const [radioA, radioB] = screen.getAllByRole('radio');
    expect(radioA).toBeEnabled();
    expect(radioB).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
    await userEvent.click(radioA);
    expect(mockChoose.mock.calls[0][0]).toEqual({ id: 'studio-sara', route: 'a' });
  });

  it('publishes once a route with a sample is chosen, and unpublishes', async () => {
    mockList.mockReturnValue(listOf([voice({ chosenRoute: 'a' })]));
    const store = createStore();
    const { rerender } = baseRender(
      <Provider store={store}>
        <VoicesPanel />
      </Provider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(mockPublish.mock.calls[0][0]).toEqual({ id: 'studio-sara', publish: true });

    mockList.mockReturnValue(listOf([voice({ chosenRoute: 'a', published: true })]));
    rerender(
      <Provider store={store}>
        <VoicesPanel />
      </Provider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Unpublish' }));
    expect(mockPublish.mock.calls[1][0]).toEqual({ id: 'studio-sara', publish: false });
  });

  it('asks before deleting and only then deletes', async () => {
    mockList.mockReturnValue(listOf([voice()]));
    render(<VoicesPanel />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('cloud voice and all stored files');
    expect(mockRemove).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete voice' }));
    expect(mockRemove.mock.calls[0][0]).toBe('studio-sara');
  });

  describe('upload', () => {
    const pick = async (file: File) => {
      await userEvent.upload(screen.getByLabelText('Recording'), file);
    };
    const wav = new File(['x'], 'voice.wav', { type: 'audio/wav' });

    it('stays disabled until a file and a name are given', async () => {
      render(<VoicesPanel />);
      const submit = screen.getByRole('button', { name: 'Upload' });
      expect(submit).toBeDisabled();
      await pick(wav);
      expect(submit).toBeDisabled();
      await userEvent.type(screen.getByLabelText('Name'), 'Sara');
      expect(submit).toBeEnabled();
    });

    it('refuses a file over the size limit before sending it', async () => {
      render(<VoicesPanel />);
      const big = new File(['x'], 'big.wav', { type: 'audio/wav' });
      Object.defineProperty(big, 'size', { value: 101 * 1024 * 1024 });
      await pick(big);
      await userEvent.type(screen.getByLabelText('Name'), 'Sara');
      expect(screen.getByRole('alert')).toHaveTextContent('larger than 100 MB');
      expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled();
    });

    it('sends the form and clears it on success', async () => {
      mockCreate.mockImplementation((_body, options) => options.onSuccess());
      render(<VoicesPanel />);
      await pick(wav);
      await userEvent.type(screen.getByLabelText('Name'), 'Sara');
      await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
      const body = mockCreate.mock.calls[0][0] as FormData;
      expect(body.get('label')).toBe('Sara');
      expect(body.get('lang')).toBe('fa');
      expect(body.get('gender')).toBe('female');
      expect(body.get('file')).toBeInstanceOf(File);
      await waitFor(() => expect(screen.getByLabelText('Name')).toHaveValue(''));
    });

    it.each([
      ['audio_too_short', 'The recording is too short.'],
      ['invalid_audio', 'not a supported audio file'],
      ['limit_reached', 'Delete one first'],
      ['something_new', 'Something went wrong'],
    ])('maps the %s error code to copy', async (code, text) => {
      mockCreate.mockImplementation((_body, options) =>
        options.onError({ response: { data: { error: { code } } } }),
      );
      render(<VoicesPanel />);
      await pick(wav);
      await userEvent.type(screen.getByLabelText('Name'), 'Sara');
      await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(text);
    });

    it('disables the form and shows progress while uploading', () => {
      mockCreateLoading = true;
      render(<VoicesPanel />);
      expect(screen.getByLabelText('Recording')).toBeDisabled();
      expect(screen.getByRole('button', { name: /Upload/ })).toBeDisabled();
      expect(screen.getByRole('status')).toHaveTextContent('Uploading');
    });
  });

  describe('with route A available', () => {
    it('shows both routes, the route A guidance and the route choice', () => {
      mockList.mockReturnValue(listOf([voice()], true, ['a', 'b']));
      render(<VoicesPanel />);
      expect(screen.getByTestId('voices-guidance')).toHaveTextContent('1 to 3 minutes');
      expect(screen.getByTestId('voice-route-studio-sara-a')).toBeInTheDocument();
      expect(screen.getByTestId('voice-route-studio-sara-b')).toBeInTheDocument();
      expect(screen.getAllByRole('radio')).toHaveLength(2);
      expect(screen.getByText('Choose the route to publish')).toBeInTheDocument();
    });
  });

  describe('with route B only', () => {
    const failedA = (patch: Partial<TStudioVoice> = {}) =>
      voice({
        status: 'ready',
        routes: {
          a: { state: 'failed', hasSample: false, errorCode: 'unconfigured' },
          b: { state: 'ready', hasSample: true },
        },
        ...patch,
      });

    it('hides everything about route A, including an old route A failure', () => {
      mockList.mockReturnValue(listOf([failedA()], true, ['b']));
      const { container } = render(<VoicesPanel />);
      expect(screen.getByTestId('voices-guidance')).not.toHaveTextContent('1 to 3 minutes');
      expect(screen.getByTestId('voices-guidance')).toHaveTextContent('10 to 30 seconds');
      expect(container.textContent).not.toMatch(/route A|cloud/i);
      expect(screen.queryByTestId('voice-route-studio-sara-a')).not.toBeInTheDocument();
      expect(screen.getByTestId('voice-route-studio-sara-b')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      expect(screen.queryByText('Choose the route to publish')).not.toBeInTheDocument();
      expect(screen.getByText('Built voice')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
      expect(container.textContent).not.toMatch(PROVIDER_NAMES);
    });

    it('chooses route B and then publishes it with one explicit click', async () => {
      mockChoose.mockImplementation((_vars, options) => options.onSuccess());
      mockList.mockReturnValue(listOf([failedA()], true, ['b']));
      render(<VoicesPanel />);
      expect(mockChoose).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
      expect(mockChoose.mock.calls[0][0]).toEqual({ id: 'studio-sara', route: 'b' });
      expect(mockPublish.mock.calls[0][0]).toEqual({ id: 'studio-sara', publish: true });
    });

    it('publishes directly when route B is already chosen', async () => {
      mockList.mockReturnValue(listOf([failedA({ chosenRoute: 'b' })], true, ['b']));
      render(<VoicesPanel />);
      await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
      expect(mockChoose).not.toHaveBeenCalled();
      expect(mockPublish.mock.calls[0][0]).toEqual({ id: 'studio-sara', publish: true });
    });

    it('does not publish when choosing route B fails, and shows the error', async () => {
      mockChoose.mockImplementation((_vars, options) =>
        options.onError({ response: { data: { error: { code: 'route_unavailable' } } } }),
      );
      mockList.mockReturnValue(listOf([failedA()], true, ['b']));
      render(<VoicesPanel />);
      await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
      expect(mockPublish).not.toHaveBeenCalled();
      expect(await screen.findByRole('alert')).toHaveTextContent('not available on this server');
    });

    it('keeps publish disabled until route B has a sample, and builds only route B', async () => {
      mockList.mockReturnValue(
        listOf(
          [
            voice({
              status: 'draft',
              routes: {
                a: { state: 'idle', hasSample: false },
                b: { state: 'idle', hasSample: false },
              },
            }),
          ],
          true,
          ['b'],
        ),
      );
      render(<VoicesPanel />);
      expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
      expect(screen.getByText('Build a ready sample to publish this voice.')).toBeInTheDocument();
      const builds = screen.getAllByRole('button', { name: 'Build' });
      expect(builds).toHaveLength(1);
      await userEvent.click(builds[0]);
      expect(mockBuild.mock.calls[0][0]).toEqual({ id: 'studio-sara', routes: ['b'] });
    });

    it('explains an unsupported language without pointing to another route', () => {
      mockList.mockReturnValue(
        listOf(
          [
            voice({
              lang: 'en',
              routes: {
                a: { state: 'idle', hasSample: false },
                b: { state: 'failed', hasSample: false, errorCode: 'unsupported_lang' },
              },
            }),
          ],
          true,
          ['b'],
        ),
      );
      render(<VoicesPanel />);
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('only has a Persian base voice');
      expect(alert).not.toHaveTextContent('other route');
    });

    it('does not mention a cloud copy when asking before a delete', async () => {
      mockList.mockReturnValue(listOf([failedA()], true, ['b']));
      render(<VoicesPanel />);
      await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('All stored files of this voice are removed');
      expect(dialog).not.toHaveTextContent('cloud');
    });
  });
});
