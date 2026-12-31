import { Provider } from 'jotai';
import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@testing-library/react';
import type { THermesStatus, THermesStreamEvent } from 'librechat-data-provider';
import HermesPage from '../HermesPage';

const mockStart = jest.fn();
const mockStop = jest.fn();
const mockReset = jest.fn();
const mockSend = jest.fn();
let mockStatus: { data?: THermesStatus; isLoading: boolean };
let mockStartState: { isLoading: boolean; error: unknown };
let mockStartup: Record<string, unknown>;
let mockUser: Record<string, unknown>;

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}(${Object.values(values).join('|')})` : key,
  useAuthContext: () => ({ user: mockUser, token: 'jwt' }),
}));

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));

jest.mock('~/components/ui/ExperimentalBadge', () => () => null);

jest.mock('~/data-provider', () => {
  class HermesChatError extends Error {
    code: string;
    constructor(mockCode: string) {
      super(mockCode);
      this.code = mockCode;
    }
  }
  return {
    HermesChatError,
    sendHermesMessage: (...args: unknown[]) => mockSend(...args),
    useGetStartupConfig: () => ({ data: mockStartup }),
    useHermesStatusQuery: () => mockStatus,
    useStartHermesMutation: () => ({ mutate: mockStart, ...mockStartState }),
    useStopHermesMutation: () => ({ mutate: mockStop, isLoading: false }),
    useResetHermesMutation: () => ({ mutate: mockReset, isLoading: false }),
  };
});

const renderPage = () =>
  render(
    <Provider>
      <HermesPage />
    </Provider>,
  );

describe('HermesPage', () => {
  beforeEach(() => {
    localStorage.clear();
    mockStart.mockReset();
    mockStop.mockReset();
    mockReset.mockReset();
    mockSend.mockReset();
    mockStartup = { hermes: { enabled: true } };
    mockUser = { id: 'u1', role: 'USER', hermesAccess: true };
    mockStatus = { data: { state: 'sleeping', hasData: true, idleMinutes: 15 }, isLoading: false };
    mockStartState = { isLoading: false, error: null };
  });

  it('tells a user without access that Hermes is not on, and calls nothing', () => {
    mockUser = { id: 'u1', role: 'USER' };
    renderPage();
    expect(screen.getByTestId('hermes-not-allowed')).toHaveTextContent('com_hermes_not_allowed');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows a sleeping Hermes with its memory kept, and turns it on', async () => {
    renderPage();
    expect(screen.getByTestId('hermes-state')).toHaveTextContent('com_hermes_state_sleeping');
    expect(screen.getByText('com_hermes_intro(15)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'com_hermes_start' }));
    expect(mockStart).toHaveBeenCalled();
  });

  it('shows the capacity message when the server refuses to start one', () => {
    mockStartState = { isLoading: false, error: { response: { data: { error: 'capacity' } } } };
    renderPage();
    expect(screen.getByTestId('hermes-start-error')).toHaveTextContent('com_hermes_error_capacity');
  });

  it('streams the answer in, with what Hermes is doing meanwhile', async () => {
    let emit: (event: THermesStreamEvent) => void = () => undefined;
    let finish: () => void = () => undefined;
    mockSend.mockImplementation(
      (_text: string, _token: string, onEvent: (event: THermesStreamEvent) => void) =>
        new Promise<void>((resolve) => {
          emit = onEvent;
          finish = resolve;
        }),
    );
    mockStatus = { data: { state: 'ready', hasData: true, idleMinutes: 15 }, isLoading: false };
    renderPage();
    await userEvent.type(screen.getByRole('textbox'), 'سلام{Enter}');
    expect(mockSend).toHaveBeenCalledWith(
      'سلام',
      'jwt',
      expect.any(Function),
      expect.any(AbortSignal),
    );
    expect(screen.getByText('سلام')).toBeInTheDocument();
    emit({ type: 'tool', name: 'terminal' });
    await waitFor(() =>
      expect(screen.getByTestId('hermes-tool')).toHaveTextContent('com_hermes_tool_terminal'),
    );
    emit({ type: 'delta', text: 'درود' });
    emit({ type: 'done' });
    finish();
    await waitFor(() => expect(screen.getByText('درود')).toBeInTheDocument());
    expect(screen.queryByTestId('hermes-tool')).not.toBeInTheDocument();
  });

  it('shows a refused message with its own copy', async () => {
    const { HermesChatError } = jest.requireMock('~/data-provider');
    mockSend.mockRejectedValue(new HermesChatError('insufficient_credit'));
    renderPage();
    await userEvent.type(screen.getByRole('textbox'), 'hi{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('com_hermes_error_credit');
  });

  it('asks before erasing the memory, then clears the transcript', async () => {
    mockReset.mockImplementation((_vars, options) => options?.onSuccess?.());
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'com_hermes_reset' }));
    expect(screen.getByText('com_hermes_reset_warning')).toBeInTheDocument();
    expect(mockReset).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'com_hermes_reset_confirm' }));
    expect(mockReset).toHaveBeenCalled();
    expect(screen.getByText('com_hermes_empty')).toBeInTheDocument();
  });
});
