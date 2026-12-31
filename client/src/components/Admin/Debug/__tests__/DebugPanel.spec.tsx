import { act, fireEvent, render, screen } from '@testing-library/react';
import type {
  TDebugTrace,
  TDebugReport,
  TDebugShareSummary,
  TDebugTraceListResponse,
} from 'librechat-data-provider';
import DebugPanel from '../DebugPanel';

const mockMode = jest.fn();
const mockTraces = jest.fn();
const mockTrace = jest.fn();
const mockMutate = jest.fn();
const mockShares = jest.fn();
const mockReport = jest.fn();
const mockRevoke = jest.fn();
const mockMint = jest.fn();

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}(${Object.values(values).join('|')})` : key,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { resolvedLanguage: 'en', language: 'en' } }),
}));

jest.mock('@librechat/client', () => {
  const actual = jest.requireActual('@librechat/client');
  return { ...actual, useToastContext: () => ({ showToast: jest.fn() }) };
});

jest.mock('~/data-provider', () => ({
  useAdminDebugModeQuery: () => mockMode(),
  useAdminDebugModeMutation: () => ({ mutate: mockMutate, isLoading: false }),
  useAdminDebugTracesQuery: (params: unknown, live: boolean) => mockTraces(params, live),
  useAdminDebugTraceQuery: (id: string | null) => mockTrace(id),
  useAdminDebugSystemLogQuery: () => ({ data: undefined, isLoading: false, isError: false }),
  useAdminClearDebugTracesMutation: () => ({ mutate: jest.fn(), isLoading: false }),
  useAdminDebugShareMutation: () => ({ mutate: mockMint, isLoading: false }),
  useAdminDebugSharesQuery: () => mockShares(),
  useAdminRevokeDebugShareMutation: () => ({ mutate: mockRevoke, isLoading: false }),
  useAdminDebugReportQuery: (params: unknown, enabled: boolean) => mockReport(params, enabled),
}));

const off = {
  enabled: false,
  enabledUntil: null,
  enabledBy: null,
  level: 'warn',
  systemLogLines: 0,
};

const page: TDebugTraceListResponse = {
  total: 1,
  limit: 25,
  offset: 0,
  entries: [
    {
      id: 't1',
      user: { id: 'u1', name: 'Sara' },
      spec: 'ChatGPT Mini',
      startedAt: '2026-11-01T08:00:00.000Z',
      stageCount: 3,
      logCount: 1,
      errorCount: 0,
      warnCount: 1,
    },
  ],
};

const trace: TDebugTrace = {
  ...page.entries[0],
  stages: [
    {
      name: 'tool_definitions',
      at: '2026-11-01T08:00:01.000Z',
      data: {
        requested: ['browser_open'],
        skipped: [{ name: 'browser_open', reason: 'not_built_in' }],
      },
    },
  ],
  logs: [],
};

const renderPanel = async () => {
  render(<DebugPanel />);
  await act(async () => undefined);
};

const activeShare: TDebugShareSummary = {
  id: '65f0c2a1b2c3d4e5f6a7b8c9',
  scope: 'session',
  createdAt: '2026-12-31T10:00:00.000Z',
  expiresAt: null,
  revokedAt: null,
  lastUsedAt: null,
  uses: 2,
  active: true,
  code: 'pzbkD098n4N-c7oNRR9yCfOOwvUcePK6',
  url: 'https://hivelink.co/api/debug/share/pzbkD098n4N-c7oNRR9yCfOOwvUcePK6',
};

const report: TDebugReport = {
  generatedAt: '2026-12-31T15:27:34.657Z',
  problems: [
    {
      code: 'dependency_down',
      severity: 'critical',
      section: 'dependencies',
      title: 'mongo is not healthy (timeout)',
      hint: 'Mongo does not answer',
      where: 'sections.dependencies.probes.mongo',
      params: { service: 'mongo' },
    },
    {
      code: 'something_new',
      severity: 'low',
      section: 'app',
      title: 'A problem the UI has no copy for',
      hint: 'English hint',
    },
  ],
  sections: {
    dependencies: { status: 'error', hints: ['Every check runs in parallel'], probes: {} },
    app: { status: 'ok', hints: [] },
  },
  notes: [],
};

describe('DebugPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTrace.mockReturnValue({ data: undefined, isLoading: false, isError: false });
    mockShares.mockReturnValue({ data: { shares: [] }, isLoading: false, isError: false });
    mockReport.mockReturnValue({ data: undefined, isLoading: false, isError: false });
    window.confirm = jest.fn(() => true);
  });

  it('turns debug mode on until it is turned off by default, or for a chosen time', async () => {
    mockMode.mockReturnValue({ data: off, isLoading: false, isError: false });
    mockTraces.mockReturnValue({
      data: { ...page, total: 0, entries: [] },
      isLoading: false,
      isError: false,
    });
    await renderPanel();
    expect(screen.getByText('com_admin_debug_empty_off')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('admin-debug-switch'));
    expect(mockMutate).toHaveBeenCalledWith({ enabled: true, level: 'debug' }, expect.any(Object));
  });

  it('says it stays on across restarts when it has no end time', async () => {
    mockMode.mockReturnValue({
      data: {
        ...off,
        enabled: true,
        level: 'debug',
        enabledAt: '2026-12-31T10:00:00.000Z',
        startedAt: '2026-12-31T12:00:00.000Z',
        bootId: 'b1',
      },
      isLoading: false,
      isError: false,
    });
    mockTraces.mockReturnValue({ data: page, isLoading: false, isError: false });
    await renderPanel();
    expect(screen.getByTestId('admin-debug-until')).toHaveTextContent('com_admin_debug_on_forever');
    expect(screen.getByTestId('admin-debug-boot')).toBeInTheDocument();
  });

  it('lists share links with their expiry, and revokes one', async () => {
    mockMode.mockReturnValue({
      data: { ...off, enabled: true, level: 'debug' },
      isLoading: false,
      isError: false,
    });
    mockTraces.mockReturnValue({ data: page, isLoading: false, isError: false });
    mockShares.mockReturnValue({
      data: {
        shares: [
          activeShare,
          {
            ...activeShare,
            id: '65f0c2a1b2c3d4e5f6a7b8d0',
            active: false,
            revokedAt: '2026-12-31T11:00:00.000Z',
            revokedReason: 'debug_off',
            code: undefined,
            url: undefined,
          },
        ],
      },
      isLoading: false,
      isError: false,
    });
    await renderPanel();
    const rows = screen.getAllByTestId('admin-debug-share-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('com_admin_debug_share_active');
    expect(rows[0]).toHaveTextContent('com_admin_debug_share_until_off');
    expect(rows[0]).toHaveTextContent(activeShare.url as string);
    expect(rows[1]).toHaveTextContent('com_admin_debug_share_ended_off');
    expect(screen.getAllByTestId('admin-debug-share-revoke')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('admin-debug-share-revoke'));
    expect(mockRevoke).toHaveBeenCalledWith(activeShare.id, expect.any(Object));

    fireEvent.click(screen.getByTestId('admin-debug-share-mint'));
    expect(mockMint).toHaveBeenCalledWith({}, expect.any(Object));
  });

  it('asks for an expiry when debug mode is off', async () => {
    mockMode.mockReturnValue({ data: off, isLoading: false, isError: false });
    mockTraces.mockReturnValue({ data: page, isLoading: false, isError: false });
    await renderPanel();
    fireEvent.click(screen.getByTestId('admin-debug-share-mint'));
    expect(mockMint).toHaveBeenCalledWith({ ttlMs: 3_600_000 }, expect.any(Object));
  });

  it('shows the ranked problems first, localized when the code is known, then the sections', async () => {
    mockMode.mockReturnValue({ data: off, isLoading: false, isError: false });
    mockTraces.mockReturnValue({ data: page, isLoading: false, isError: false });
    mockReport.mockReturnValue({
      data: report,
      isLoading: false,
      isError: false,
      isFetching: false,
    });
    await renderPanel();
    expect(mockReport).toHaveBeenCalledWith(
      { section: 'app,boots,dependencies,errors,features' },
      true,
    );
    const problems = screen.getAllByTestId('admin-debug-problem');
    expect(problems[0]).toHaveTextContent('com_admin_debug_severity_critical');
    expect(problems[0]).toHaveTextContent('com_admin_debug_problem_dependency_down(mongo|)');
    expect(problems[1]).toHaveTextContent('A problem the UI has no copy for');
    expect(screen.getByTestId('admin-debug-section-dependencies')).toHaveTextContent(
      'com_admin_debug_status_error',
    );
  });

  it('shows when debug mode ends while it is on, and polls traces', async () => {
    mockMode.mockReturnValue({
      data: { ...off, enabled: true, enabledUntil: '2026-11-01T09:00:00.000Z', level: 'debug' },
      isLoading: false,
      isError: false,
    });
    mockTraces.mockReturnValue({ data: page, isLoading: false, isError: false });
    await renderPanel();
    expect(screen.getByTestId('admin-debug-until')).toBeInTheDocument();
    expect(mockTraces).toHaveBeenLastCalledWith({ limit: 25, offset: 0 }, true);
  });

  it('opens a trace and lists the tools dropped before the model', async () => {
    mockMode.mockReturnValue({ data: off, isLoading: false, isError: false });
    mockTraces.mockReturnValue({ data: page, isLoading: false, isError: false });
    mockTrace.mockImplementation((id: string | null) =>
      id ? { data: trace, isLoading: false, isError: false } : { data: undefined },
    );
    await renderPanel();
    fireEvent.click(screen.getByTestId('debug-trace-row'));
    expect(screen.getByTestId('debug-trace-detail')).toBeInTheDocument();
    expect(screen.getByText('com_admin_debug_dropped')).toBeInTheDocument();
    expect(screen.getByText('browser_open — not_built_in')).toBeInTheDocument();
  });
});
