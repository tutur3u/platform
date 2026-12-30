// @vitest-environment jsdom
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MindRecovery } from '@/app/[locale]/(dashboard)/[wsId]/mind/mind-recovery';
import { AccountManagementCard } from '@/components/settings/account/account-management-card';
import en from '../../messages/en.json';
import vietnamese from '../../messages/vi.json';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AccountSwitcherProvider,
  useAccountSwitcher,
} from '@/context/account-switcher-context';

const mocks = vi.hoisted(() => ({
  graph: vi.fn(),
  graphActor: 'user-1',
  text: {} as Record<string, string>,
  listWebAccountsWithInternalApi: vi.fn(),
  logoutAllWebAccountsWithInternalApi: vi.fn(),
  logoutCurrentWebAccountWithInternalApi: vi.fn(),
  removeWebAccountWithInternalApi: vi.fn(),
  pathname: '/en/personal/tasks' as string,
  routerRefresh: vi.fn(),
  search: 'view=board' as string,
  saveCurrentWebAccountWithInternalApi: vi.fn(),
  carrySessionEndNotice: vi.fn(),
  showSessionEndNotice: vi.fn(),
  switchWebAccountWithInternalApi: vi.fn(),
  toastInfo: vi.fn(),
  updateCurrentWebAccountWithInternalApi: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/auth', () => mocks);
vi.mock('@tuturuuu/internal-api/mind', () => ({
  getMindBoardGraphSnapshot: mocks.graph,
}));
vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => ({
  useWorkspaceActor: () => ({
    actorId: mocks.graphActor,
    assertActive: vi.fn(),
  }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({
    refresh: mocks.routerRefresh,
  }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock('@/components/account-switcher', () => ({
  AddAccountButton: () => null,
}));
vi.mock('@/components/settings/account/remove-account-dialog', () => ({
  RemoveAccountDialog: () => null,
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) =>
    mocks.text[key.replace(/^account_switcher\./, '')] ?? key,
}));

vi.mock('@tuturuuu/ui/custom/session-end-notice', () => ({
  carrySessionEndNotice: mocks.carrySessionEndNotice,
  showSessionEndNotice: mocks.showSessionEndNotice,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: {
    info: mocks.toastInfo,
  },
}));

function createWrapper(client?: QueryClient) {
  const queryClient =
    client ??
    new QueryClient({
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
    mocks.text = {};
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

  it.each([
    'active removal',
    'stale replacement',
    'failed closed',
    'superseded switch',
    'inactive removal',
    'refused switch',
  ])('protects a pending graph during %s', async (scenario) => {
    const wsId = '22222222-2222-4222-8222-222222222222';
    const boardId = '11111111-1111-4111-8111-111111111111';
    const stale = scenario === 'stale replacement';
    mocks.graphActor = stale ? 'user-2' : 'user-1';
    const snapshot = {
      board: { id: boardId, wsId, title: 'Private board' },
      nodes: [],
      edges: [],
      groups: [],
      links: [],
      tags: [],
      recoveryScope: { actorId: mocks.graphActor, workspaceId: wsId },
    };
    const late = Promise.withResolvers<typeof snapshot>();
    mocks.graph
      .mockResolvedValueOnce(snapshot)
      .mockReturnValueOnce(late.promise);
    const wrapper = createWrapper();
    const { result, unmount } = renderHook(() => useAccountSwitcher(), {
      wrapper,
    });
    const view = render(<MindRecovery wsId={wsId} boardId={boardId} />, {
      wrapper,
    });
    const create = vi.fn(() => 'blob:example');
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = create;
        static revokeObjectURL = vi.fn();
      }
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    try {
      await waitFor(() =>
        expect(result.current.activeAccountId).toBe('user-1')
      );
      fireEvent.click(await screen.findByText('recovery.download'));
      await waitFor(() => expect(mocks.graph).toHaveBeenCalledTimes(2));
      const refusal = {
        success: false,
        activeAccountId: 'user-1',
        accounts: [],
      };
      if (scenario === 'superseded switch') {
        const first = Promise.withResolvers<unknown>();
        mocks.switchWebAccountWithInternalApi
          .mockReturnValueOnce(first.promise)
          .mockResolvedValueOnce(refusal);
        const previous = result.current.switchAccount('user-2');
        await waitFor(() =>
          expect(mocks.switchWebAccountWithInternalApi).toHaveBeenCalledTimes(1)
        );
        const next = result.current.switchAccount('user-3');
        first.resolve({
          success: true,
          activeAccountId: 'user-2',
          accounts: [],
        });
        await Promise.all([previous, next]);
        expect(mocks.switchWebAccountWithInternalApi).toHaveBeenCalledTimes(2);
        expect(mocks.routerRefresh).not.toHaveBeenCalled();
      } else if (scenario === 'refused switch') {
        mocks.switchWebAccountWithInternalApi.mockResolvedValueOnce(refusal);
        await result.current.switchAccount('user-2');
      } else {
        const inactive = scenario === 'inactive removal';
        mocks.removeWebAccountWithInternalApi.mockResolvedValueOnce(
          scenario === 'failed closed'
            ? { ...refusal, activeAccountId: null, redirectTo: '/login' }
            : {
                success: true,
                activeAccountId: inactive || stale ? 'user-1' : 'user-2',
                ...(stale
                  ? { accountId: 'user-1', redirectTo: '/en/personal' }
                  : {}),
                accounts: [],
              }
        );
        await result.current.removeAccount(
          inactive || stale ? 'user-2' : 'user-1'
        );
      }
      const retired =
        scenario !== 'inactive removal' && scenario !== 'refused switch';
      if (retired) await screen.findByText('recovery.unavailable');
      await act(async () => {
        late.resolve(snapshot);
        await late.promise;
      });
      if (retired) {
        expect(screen.queryByText('Private board')).toBeNull();
        expect(create).not.toHaveBeenCalled();
        expect(click).not.toHaveBeenCalled();
      } else {
        await screen.findByText('Private board');
        expect(click).toHaveBeenCalledTimes(1);
      }
    } finally {
      mocks.graphActor = 'user-1';
      view.unmount();
      unmount();
      click.mockRestore();
      vi.unstubAllGlobals();
    }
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

  describe('logout', () => {
    const assign = vi.fn();
    const reload = vi.fn();

    beforeEach(() => {
      assign.mockReset();
      reload.mockReset();
      vi.stubGlobal('location', { assign, reload });
    });
    afterEach(() => vi.unstubAllGlobals());

    async function logout(answer: object) {
      mocks.logoutCurrentWebAccountWithInternalApi.mockResolvedValue(answer);
      const { result } = renderHook(() => useAccountSwitcher(), {
        wrapper: createWrapper(),
      });
      await waitFor(() => expect(result.current.isInitialized).toBe(true));
      return result.current.logout();
    }

    it.each([
      ['worked', { success: true, redirectTo: '/next' }],
      ['ended the session', { success: false, redirectTo: '/next' }],
    ])(
      'opens the next page when log out %s, within a time limit',
      async (_, answer) => {
        const timeout = vi.spyOn(AbortSignal, 'timeout');
        await logout(answer);
        expect(assign).toHaveBeenCalledExactlyOnceWith('/next');
        expect(timeout).toHaveBeenCalledWith(10_000);
        expect(
          mocks.logoutCurrentWebAccountWithInternalApi
        ).toHaveBeenCalledExactlyOnceWith({
          signal: expect.any(AbortSignal),
        });
        timeout.mockRestore();
      }
    );

    it('opens the next page although the notice never closes', async () => {
      mocks.showSessionEndNotice.mockReturnValueOnce(new Promise(() => {}));
      await logout({
        success: true,
        redirectTo: '/next',
        revocationUnconfirmed: true,
      });
      expect(assign).toHaveBeenCalledExactlyOnceWith('/next');
      expect(mocks.carrySessionEndNotice).toHaveBeenCalledWith(
        'session_end_unconfirmed'
      );
    });

    it('loads the page again when no next page is named', async () => {
      await logout({ success: true });
      expect(reload).toHaveBeenCalledOnce();
    });

    it('does not wait for a connection', async () => {
      onlineManager.setOnline(false);
      try {
        void logout({ success: true, redirectTo: '/next' });
        await waitFor(() =>
          expect(
            mocks.logoutCurrentWebAccountWithInternalApi
          ).toHaveBeenCalledOnce()
        );
      } finally {
        onlineManager.setOnline(true);
      }
    });

    it('rejects when the server answers with an error', async () => {
      await expect(logout({ error: 'synthetic' })).rejects.toThrow('synthetic');
      expect(assign).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    });
  });

  describe('logoutAll legacy storage', () => {
    afterEach(() => {
      cleanup();
      vi.restoreAllMocks();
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

    it.each([
      ['en', en.account_switcher],
      ['vi', vietnamese.account_switcher],
    ] as const)(
      'keeps the %s settings warning until retry succeeds after session loss',
      async (locale, labels) => {
        mocks.pathname = '/' + locale + '/personal/settings/account';
        mocks.text = labels;
        mocks.logoutAllWebAccountsWithInternalApi
          .mockImplementationOnce(async () => {
            mocks.listWebAccountsWithInternalApi.mockResolvedValue({
              accounts: [],
              activeAccountId: null,
            });
            throw new Error('device cleanup failed');
          })
          .mockResolvedValueOnce({
            accounts: [],
            activeAccountId: null,
            success: true,
          });
        render(<AccountManagementCard />, { wrapper: createWrapper() });
        await screen.findByText('local@tuturuuu.com');
        fireEvent.click(
          screen.getByRole('button', { name: labels.logout_all })
        );
        const dialog = within(await screen.findByRole('alertdialog'));
        fireEvent.click(
          dialog.getByRole('button', { name: labels.logout_all })
        );
        expect((await dialog.findByRole('alert')).textContent).toBe(
          labels.logout_all_error
        );
        await waitFor(() =>
          expect(screen.queryByText('local@tuturuuu.com')).toBeNull()
        );
        expect(mocks.routerRefresh).not.toHaveBeenCalled();
        fireEvent.click(
          dialog.getByRole('button', { name: labels.logout_all_retry })
        );
        expect(
          mocks.logoutAllWebAccountsWithInternalApi
        ).toHaveBeenCalledOnce();
        fireEvent.click(
          dialog.getByRole('button', { name: labels.logout_all })
        );
        await waitFor(() =>
          expect(mocks.routerRefresh).toHaveBeenCalledTimes(1)
        );
        expect(mocks.logoutAllWebAccountsWithInternalApi).toHaveBeenCalledTimes(
          2
        );
      }
    );

    it('reports a refused sign-out without waiting for stalled refetches', async () => {
      const client = new QueryClient();
      const { result } = renderHook(() => useAccountSwitcher(), {
        wrapper: createWrapper(client),
      });
      await waitFor(() => expect(result.current.isInitialized).toBe(true));
      const refresh = Promise.withResolvers<void>();
      vi.spyOn(client, 'invalidateQueries').mockReturnValue(refresh.promise);
      mocks.logoutAllWebAccountsWithInternalApi.mockRejectedValueOnce(
        new Error('refused')
      );
      try {
        await act(async () => {
          await expect(result.current.logoutAll()).rejects.toThrow('refused');
        });
        expect(client.invalidateQueries).toHaveBeenCalledTimes(2);
      } finally {
        refresh.resolve();
      }
    });

    it('aborts a stalled logout without replaying it', async () => {
      const { result } = await readyLogoutAll();
      const controller = new AbortController();
      const timer = vi
        .spyOn(AbortSignal, 'timeout')
        .mockReturnValue(controller.signal);
      mocks.logoutAllWebAccountsWithInternalApi.mockImplementationOnce(
        ({ signal }: { signal: AbortSignal }) =>
          new Promise((_, reject) => {
            signal.addEventListener(
              'abort',
              () => reject(new Error('timeout')),
              { once: true }
            );
            controller.abort();
          })
      );
      await act(async () => {
        await expect(result.current.logoutAll()).rejects.toThrow('timeout');
      });
      expect(timer).toHaveBeenCalledWith(10_000);
      expect(mocks.logoutAllWebAccountsWithInternalApi).toHaveBeenCalledOnce();
    });

    it('invalidates the separate login view after incomplete cleanup', async () => {
      const client = new QueryClient();
      const key = ['auth', 'login-view', 'google', null];
      client.setQueryData(key, { savedAccounts: [{ id: 'old' }] });
      const { result } = renderHook(() => useAccountSwitcher(), {
        wrapper: createWrapper(client),
      });
      await waitFor(() => expect(result.current.isInitialized).toBe(true));
      mocks.logoutAllWebAccountsWithInternalApi.mockRejectedValueOnce(
        new Error('incomplete')
      );
      await act(async () => {
        await expect(result.current.logoutAll()).rejects.toThrow('incomplete');
      });
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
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

      mocks.listWebAccountsWithInternalApi.mockClear();
      await act(async () => {
        await expect(result.current.logoutAll()).rejects.toBe(revocationError);
      });

      expect(window.localStorage.getItem('tuturuuu_multi_session_store')).toBe(
        null
      );
      expect(mocks.logoutAllWebAccountsWithInternalApi).toHaveBeenCalledTimes(
        1
      );
      expect(mocks.listWebAccountsWithInternalApi).toHaveBeenCalledTimes(1);
      expect(mocks.routerRefresh).not.toHaveBeenCalled();
    });
  });

  it('says so when the session of a removed account may still be open', async () => {
    const { result } = renderHook(() => useAccountSwitcher(), {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(result.current.isInitialized).toBe(true));
    const answer = { accounts: [], activeAccountId: 'user-1', success: true };

    mocks.removeWebAccountWithInternalApi.mockResolvedValue(answer);
    await result.current.removeAccount('user-2');
    expect(mocks.showSessionEndNotice).not.toHaveBeenCalled();

    mocks.removeWebAccountWithInternalApi.mockResolvedValue({
      ...answer,
      revocationUnconfirmed: true,
    });
    await result.current.removeAccount('user-2');
    expect(mocks.showSessionEndNotice).toHaveBeenCalledWith(
      'session_end_unconfirmed'
    );
  });
});
