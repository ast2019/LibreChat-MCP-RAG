import { renderHook } from '@testing-library/react';
import useUnifiedSidebarLinks from '../useUnifiedSidebarLinks';

const mockNavigate = jest.fn();
let mockStartup: Record<string, unknown> = {};
let mockUser: Record<string, unknown> | undefined;

jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => ({ pathname: '/c/new' }),
}));
jest.mock('recoil', () => ({ ...jest.requireActual('recoil'), useRecoilValue: () => undefined }));
jest.mock('librechat-data-provider/react-query', () => ({
  useUserKeyQuery: () => ({ data: { expiresAt: undefined } }),
}));
jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({ data: mockStartup }),
  useGetEndpointsQuery: () => ({ data: {} }),
  useInsightsAccessQuery: () => ({ data: undefined, isLoading: false }),
}));
jest.mock('~/hooks/Nav/useSideNavLinks', () => () => []);
jest.mock('~/components/UnifiedSidebar/ConversationsSection', () => () => null);
jest.mock('~/hooks', () => ({ useAuthContext: () => ({ user: mockUser }) }));
jest.mock('~/store', () => ({ conversationEndpointByIndex: () => ({}) }));

const ids = () => renderHook(() => useUnifiedSidebarLinks()).result.current.map((link) => link.id);

describe('the Hermes entry point in the sidebar', () => {
  it('is shown to a user who has Hermes and opens its page', () => {
    mockStartup = { hermes: { enabled: true } };
    mockUser = { id: 'u1', role: 'USER', hermesAccess: true };
    const { result } = renderHook(() => useUnifiedSidebarLinks());
    const link = result.current.find((item) => item.id === 'hermes');
    expect(link?.title).toBe('com_hermes_nav');
    link?.onClick?.({} as never);
    expect(mockNavigate).toHaveBeenCalledWith('/hermes');
  });

  it('is hidden without access, and when the site has it off, even for admins', () => {
    mockStartup = { hermes: { enabled: true } };
    mockUser = { id: 'u1', role: 'USER' };
    expect(ids()).not.toContain('hermes');
    mockStartup = { hermes: { enabled: false } };
    mockUser = { id: 'a1', role: 'ADMIN' };
    expect(ids()).not.toContain('hermes');
    mockStartup = { hermes: { enabled: true } };
    expect(ids()).toContain('hermes');
  });
});
