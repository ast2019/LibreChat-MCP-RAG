import userEvent from '@testing-library/user-event';
import { render, screen, within } from '@testing-library/react';
import type { TAdminHermesStatus } from 'librechat-data-provider';
import HermesPanel from '../HermesPanel';

const mockAction = jest.fn();
let mockStatus: { data?: TAdminHermesStatus; isLoading: boolean; isError: boolean };

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}(${Object.values(values).join('|')})` : key,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { resolvedLanguage: 'en', language: 'en' },
  }),
}));
jest.mock('@librechat/client', () => ({
  ...jest.requireActual('@librechat/client'),
  useToastContext: () => ({ showToast: jest.fn() }),
}));
jest.mock('~/data-provider', () => ({
  useAdminHermesQuery: () => ({ ...mockStatus, dataUpdatedAt: 1_000_000, refetch: jest.fn() }),
  useAdminHermesActionMutation: () => ({ mutate: mockAction, isLoading: false }),
}));

const status = (overrides: Partial<TAdminHermesStatus> = {}): TAdminHermesStatus => ({
  enabled: true,
  reachable: true,
  ram: { percent: 40, used: 40e9, total: 100e9 },
  cpu: 22,
  container: null,
  limits: {
    maxInstances: 6,
    idleMinutes: 15,
    instance: { memoryMb: 1536, cpus: 1, pids: 256, diskMb: 2048 },
    capacity: { ram: 85, cpu: 90 },
  },
  instances: [
    {
      user: { id: 'u1', name: 'Sara', email: 'sara@example.com' },
      state: 'ready',
      rss: 400 * 1024 * 1024,
      cpu: 35,
      processes: 4,
      disk: 10 * 1024 * 1024,
      lastActiveAt: 990_000,
    },
  ],
  checkedAt: 1_000_000,
  ...overrides,
});

describe('HermesPanel', () => {
  beforeEach(() => mockAction.mockReset());

  it('lists each instance with its RAM and CPU and stops one', async () => {
    mockStatus = { data: status(), isLoading: false, isError: false };
    render(<HermesPanel />);
    expect(screen.getByText('1 / 6')).toBeInTheDocument();
    const row = screen.getByTestId('hermes-instance');
    expect(within(row).getByText('Sara')).toBeInTheDocument();
    expect(within(row).getByText('35%')).toBeInTheDocument();
    await userEvent.click(
      within(row).getByRole('button', { name: 'com_admin_hermes_stop_aria(Sara)' }),
    );
    expect(mockAction).toHaveBeenCalledWith({ userId: 'u1', action: 'stop' }, expect.any(Object));
  });

  it('asks before erasing an instance', async () => {
    mockStatus = { data: status(), isLoading: false, isError: false };
    render(<HermesPanel />);
    await userEvent.click(screen.getByRole('button', { name: 'com_admin_hermes_wipe_aria(Sara)' }));
    expect(mockAction).not.toHaveBeenCalled();
    expect(screen.getByText('com_hermes_reset_warning')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'com_admin_hermes_wipe' }));
    expect(mockAction).toHaveBeenCalledWith({ userId: 'u1', action: 'wipe' }, expect.any(Object));
  });

  it('says when Hermes is off or the service does not answer', () => {
    mockStatus = {
      data: status({ enabled: false, reachable: false }),
      isLoading: false,
      isError: false,
    };
    const { unmount } = render(<HermesPanel />);
    expect(screen.getByTestId('hermes-admin-off')).toBeInTheDocument();
    unmount();
    mockStatus = { data: status({ reachable: false }), isLoading: false, isError: false };
    render(<HermesPanel />);
    expect(screen.getByTestId('hermes-admin-unreachable')).toBeInTheDocument();
  });
});
