// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AccountSwitcherProvider,
  useAccountSwitcher,
} from '@/context/account-switcher-context';

const mocks = vi.hoisted(() => ({
  listWebAccountsWithInternalApi: vi.fn(),
  logoutAllWebAccountsWithInternalApi: vi.fn(),
  logoutCurrentWebAccountWithInternalApi: vi.fn(),
  removeWebAccountWithInternalApi: vi.fn(),
  pathname: '/en/personal/tasks' as string,
  routerRefresh: vi.fn(),
  search: 'view=board' as string,
  saveCurrentWebAccountWithInternalApi: vi.fn(),
  switchWebAccountWithInternalApi: vi.fn(),
  toastInfo: vi.fn(),
  updateCurrentWebAccountWithInternalApi: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/auth', () => mocks);

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({
    refresh: mocks.routerRefresh,
  }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: {
    info: mocks.toastInfo,
  },
}));

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <AccountSwitcherProvider>{children}</AccountSwitcherProvider>
      </QueryClientProvider>
    );
  };
}

describe('AccountSwitcherProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pathname = '/en/personal/tasks';
    mocks.search = 'view=board';
    window.localStorage.clear();
    mocks.listWebAccountsWithInternalApi.mockResolvedValue({
      accounts: [
        {
          email: 'local@tuturuuu.com',
          id: 'user-1',
          metadata: {
            addedAt: Date.now(),
            avatarUrl: null,
            displayName: 'Local',
            lastActiveAt: Date.now(),
            lastRoute: '/en/personal/tasks',
            lastWorkspaceId: 'personal',
          },
        },
      ],
      activeAccountId: 'user-1',
    });
    mocks.updateCurrentWebAccountWithInternalApi.mockResolvedValue({
      accounts: [],
      activeAccountId: 'user-1',
    });
  });

  it('loads account summaries from the server vault API', async () => {
    const { result } = renderHook(() => useAccountSwitcher(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isInitialized).toBe(true));

    expect(result.current.accounts).toHaveLength(1);
    expect(result.current.activeAccountId).toBe('user-1');
    expect(mocks.listWebAccountsWithInternalApi).toHaveBeenCalled();
  });

  it('does not persist auth-only routes as the current account route', async () => {
    mocks.pathname = '/login';
    mocks.search = 'multiAccount=true&returnUrl=%2Fen%2Fpersonal%2Ftasks';

    const { result } = renderHook(() => useAccountSwitcher(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isInitialized).toBe(true));

    expect(mocks.updateCurrentWebAccountWithInternalApi).not.toHaveBeenCalled();
  });

  it('clears legacy storage silently on signed-out login', async () => {
    mocks.pathname = '/login';
    mocks.listWebAccountsWithInternalApi.mockResolvedValue({
      accounts: [],
      activeAccountId: null,
    });
    window.localStorage.setItem('tuturuuu_multi_session_store', 'old-session');

    renderHook(() => useAccountSwitcher(), {
      wrapper: createWrapper(),
    });

    await waitFor(() =>
      expect(window.localStorage.getItem('tuturuuu_multi_session_store')).toBe(
        null
      )
    );

    expect(mocks.toastInfo).not.toHaveBeenCalled();
  });

  it('switches accounts through the internal API helper', async () => {
    mocks.switchWebAccountWithInternalApi.mockResolvedValue({
      accounts: [],
      activeAccountId: 'user-2',
      success: true,
    });
    const { result } = renderHook(() => useAccountSwitcher(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isInitialized).toBe(true));

    await result.current.switchAccount('user-2', {
      targetRoute: '/en/personal/calendar',
    });

    expect(mocks.switchWebAccountWithInternalApi).toHaveBeenCalledWith(
      'user-2',
      {
        currentRoute: '/en/personal/tasks?view=board',
        targetRoute: '/en/personal/calendar',
      }
    );
    expect(mocks.routerRefresh).toHaveBeenCalled();
  });

  // Regression: a failed switch left the dead account visible and clickable, so
  // every retry produced another "account not found" — the server had already
  // dropped it, we just never re-read the list.
  it('re-reads the account list when a switch fails', async () => {
    mocks.switchWebAccountWithInternalApi.mockResolvedValue({
      accounts: [],
      activeAccountId: 'user-1',
      error: 'Stored session is no longer valid',
      requiresReauth: true,
      success: false,
    });
    const { result } = renderHook(() => useAccountSwitcher(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isInitialized).toBe(true));
    mocks.listWebAccountsWithInternalApi.mockClear();

    const outcome = await result.current.switchAccount('user-2');

    expect(outcome).toMatchObject({ requiresReauth: true, success: false });
    await waitFor(() =>
      expect(mocks.listWebAccountsWithInternalApi).toHaveBeenCalled()
    );
    expect(mocks.routerRefresh).not.toHaveBeenCalled();
  });

  it('saves add-account completion with the intended return route', async () => {
    mocks.pathname = '/add-account';
    mocks.search = 'returnUrl=%2Fen%2Fpersonal%2Ftasks';
    mocks.saveCurrentWebAccountWithInternalApi.mockResolvedValue({
      accounts: [],
      activeAccountId: 'user-2',
      success: true,
    });

    const { result } = renderHook(() => useAccountSwitcher(), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isInitialized).toBe(true));
    await result.current.addAccount({
      returnUrl: '/en/personal/tasks',
    });

    expect(
      mocks.saveCurrentWebAccountWithInternalApi.mock.calls[0]?.[0]
    ).toEqual({
      returnUrl: '/en/personal/tasks',
      route: '/en/personal/tasks',
    });
    expect(mocks.updateCurrentWebAccountWithInternalApi).not.toHaveBeenCalled();
  });

  describe('logoutAll legacy storage', () => {
    afterEach(() => {
      cleanup();
      vi.restoreAllMocks();
      document.cookie = `tuturuuu_logout_all_pending.${window.location.hostname}=; Max-Age=0; Path=/`;
    });

    async function readyLogoutAll() {
      mocks.logoutAllWebAccountsWithInternalApi.mockResolvedValue({
        accounts: [],
        activeAccountId: null,
        success: true,
      });
      const hook = renderHook(() => useAccountSwitcher(), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(hook.result.current.isInitialized).toBe(true));
      mocks.routerRefresh.mockClear();
      return hook;
    }

    it('cannot clear a failed logout from a different host', async () => {
      const other = 'tuturuuu_logout_all_pending.other.example';
      document.cookie = other + '=1; Path=/';
      try {
        render(<button type="button">Saved account</button>, {
          wrapper: createWrapper(),
        });
        expect((await screen.findByRole('alert')).textContent).toBe(
          'account_switcher.logout_all_original_host'
        );
        expect(screen.queryByRole('button')).toBeNull();
        expect(
          mocks.logoutAllWebAccountsWithInternalApi
        ).not.toHaveBeenCalled();
        expect(mocks.listWebAccountsWithInternalApi).not.toHaveBeenCalled();
        expect(document.cookie).toContain(other + '=1');
      } finally {
        document.cookie = other + '=; Max-Age=0; Path=/';
      }
    });

    it('hides saved accounts through failure, reload and retry until confirmed', async () => {
      function Chooser() {
        const { accounts, logoutAll } = useAccountSwitcher();
        return (
          <button
            type="button"
            onClick={() => void logoutAll().catch(() => {})}
          >
            {accounts[0]?.email}
          </button>
        );
      }
      mocks.logoutAllWebAccountsWithInternalApi
        .mockResolvedValueOnce({ error: 'Failed to log out accounts' })
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce({
          success: true,
          accounts: [],
          activeAccountId: null,
        });
      const first = render(<Chooser />, { wrapper: createWrapper() });
      fireEvent.click(await screen.findByText('local@tuturuuu.com'));
      expect((await screen.findByRole('alert')).textContent).toBe(
        'account_switcher.logout_all_error'
      );
      expect(screen.queryByText('local@tuturuuu.com')).toBeNull();
      expect(mocks.routerRefresh).not.toHaveBeenCalled();
      first.unmount();

      mocks.listWebAccountsWithInternalApi.mockClear();
      mocks.pathname = '/login';
      render(<Chooser />, { wrapper: createWrapper() });
      const retry = { name: 'account_switcher.logout_all_retry' };
      fireEvent.click(screen.getByRole('button', retry));
      await waitFor(() =>
        expect(mocks.logoutAllWebAccountsWithInternalApi).toHaveBeenCalledTimes(
          2
        )
      );
      expect(await screen.findByRole('alert')).toBeTruthy();
      expect(mocks.listWebAccountsWithInternalApi).not.toHaveBeenCalled();
      expect(mocks.routerRefresh).not.toHaveBeenCalled();
      expect(document.cookie).toContain(
        `tuturuuu_logout_all_pending.${window.location.hostname}=1`
      );
      mocks.listWebAccountsWithInternalApi.mockResolvedValue({
        accounts: [],
        activeAccountId: null,
      });
      fireEvent.click(screen.getByRole('button', retry));
      await waitFor(() => expect(mocks.routerRefresh).toHaveBeenCalledTimes(1));
      expect(document.cookie).not.toContain('tuturuuu_logout_all_pending');
      await waitFor(() =>
        expect(mocks.listWebAccountsWithInternalApi).toHaveBeenCalledTimes(1)
      );
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('still revokes the server session when storage access is denied', async () => {
      const { result } = await readyLogoutAll();
      vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
        throw new DOMException('denied', 'SecurityError');
      });

      await act(async () => {
        await result.current.logoutAll();
      });

      expect(mocks.logoutAllWebAccountsWithInternalApi).toHaveBeenCalledTimes(
        1
      );
      expect(mocks.routerRefresh).toHaveBeenCalledTimes(1);
    });

    it('still revokes the server session when removal throws', async () => {
      const { result } = await readyLogoutAll();
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('remove failed');
      });

      await act(async () => {
        await result.current.logoutAll();
      });

      expect(mocks.logoutAllWebAccountsWithInternalApi).toHaveBeenCalledTimes(
        1
      );
      expect(mocks.routerRefresh).toHaveBeenCalledTimes(1);
    });

    it('removes the legacy key and still reports a server revocation failure', async () => {
      const { result } = await readyLogoutAll();
      window.localStorage.setItem(
        'tuturuuu_multi_session_store',
        'synthetic-legacy'
      );
      const revocationError = new Error('revoke failed');
      mocks.logoutAllWebAccountsWithInternalApi.mockRejectedValue(
        revocationError
      );

      await act(async () => {
        await expect(result.current.logoutAll()).rejects.toBe(revocationError);
      });

      expect(window.localStorage.getItem('tuturuuu_multi_session_store')).toBe(
        null
      );
      expect(mocks.logoutAllWebAccountsWithInternalApi).toHaveBeenCalledTimes(
        1
      );
      expect(mocks.routerRefresh).not.toHaveBeenCalled();
    });
  });
});
