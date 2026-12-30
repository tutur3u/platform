// @vitest-environment jsdom
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  renderHook,
  waitFor,
} from '@testing-library/react';
import { type ReactNode, useSyncExternalStore } from 'react';
import { pageLifetime } from '../../../../packages/start-bridge/src/start/page-lifetime';
import { BridgeSessionNotice } from '../../../../packages/start-bridge/src/start/session-notice';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  logoutAll: vi.fn(),
  logoutCurrent: vi.fn(),
  refresh: vi.fn(),
  save: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/auth', () => ({
  listWebAccountsWithInternalApi: mocks.list,
  logoutAllWebAccountsWithInternalApi: mocks.logoutAll,
  logoutCurrentWebAccountWithInternalApi: mocks.logoutCurrent,
  removeWebAccountWithInternalApi: vi.fn(),
  saveCurrentWebAccountWithInternalApi: mocks.save,
  switchWebAccountWithInternalApi: vi.fn(),
  updateCurrentWebAccountWithInternalApi: vi.fn(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), info: vi.fn() },
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/personal',
  useRouter: () => ({ refresh: mocks.refresh }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import {
  AccountSwitcherProvider,
  useAccountSwitcher,
} from './account-switcher-context';

/** What this page leaves for the next one. */
const carried = () => JSON.stringify({ ...window.sessionStorage });
const LEGACY_KEY = 'tuturuuu_multi_session_store';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>
      <AccountSwitcherProvider>{children}</AccountSwitcherProvider>
    </QueryClientProvider>
  );
}

describe('AccountSwitcherProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    mocks.list.mockResolvedValue({ accounts: [], activeAccountId: null });
    mocks.logoutAll.mockResolvedValue({ success: true });
  });

  it('clears the legacy multi-session store on logoutAll before revoking server sessions', async () => {
    mocks.logoutAll.mockImplementation(async () => {
      expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull();
      return { success: true };
    });
    const { result } = renderHook(() => useAccountSwitcher(), { wrapper });
    await waitFor(() => expect(result.current.isInitialized).toBe(true));
    // Written after mount: the provider's own migration already ran.
    window.localStorage.setItem(LEGACY_KEY, '{"sessions":[]}');

    await act(async () => {
      await result.current.logoutAll();
    });

    expect(mocks.logoutAll).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('still revokes server sessions when storage access throws', async () => {
    const removeItem = vi
      .spyOn(window.localStorage, 'removeItem')
      .mockImplementation(() => {
        throw new DOMException('denied', 'SecurityError');
      });
    const { result } = renderHook(() => useAccountSwitcher(), { wrapper });
    await waitFor(() => expect(result.current.isInitialized).toBe(true));

    await act(async () => {
      await result.current.logoutAll();
    });

    expect(removeItem).toHaveBeenCalledWith(LEGACY_KEY);
    expect(mocks.logoutAll).toHaveBeenCalledTimes(1);
    removeItem.mockRestore();
  });

  it('keeps logout recovery outside the retired Workspace page', async () => {
    const lost = Promise.withResolvers<never>();
    const retry = Promise.withResolvers<{
      revocationUnconfirmed: boolean;
      success: boolean;
    }>();
    mocks.logoutAll
      .mockReturnValueOnce(lost.promise)
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(retry.promise);
    const lifetime = pageLifetime();
    const generation = lifetime.snapshot();
    function Settings() {
      const { logoutAll } = useAccountSwitcher();
      return (
        <button type="button" onClick={() => void logoutAll().catch(() => {})}>
          Private settings
        </button>
      );
    }
    function DocumentShell() {
      const current = useSyncExternalStore(
        lifetime.subscribe,
        lifetime.snapshot
      );
      return (
        <>
          <BridgeSessionNotice />
          {current === generation && (
            <AccountSwitcherProvider>
              <Settings />
            </AccountSwitcherProvider>
          )}
        </>
      );
    }
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <DocumentShell />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByText('Private settings'));
    await waitFor(() => expect(mocks.logoutAll).toHaveBeenCalledTimes(1));
    expect(lifetime.retired()).toBe(true);
    expect(screen.queryByText('Private settings')).toBeNull();
    lost.reject(new Error('lost response'));
    const label = 'account_switcher.logout_all_retry';
    fireEvent.click(await screen.findByText(label));
    expect(mocks.logoutAll).toHaveBeenCalledOnce();
    fireEvent.click(await screen.findByText('account_switcher.logout_all'));
    await waitFor(() => expect(mocks.logoutAll).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByText(label));
    expect(mocks.logoutAll).toHaveBeenCalledTimes(2);
    fireEvent.click(await screen.findByText('account_switcher.logout_all'));
    await screen.findByText('account_switcher.please_wait');
    expect(mocks.logoutAll).toHaveBeenCalledTimes(3);
    await act(async () => {
      retry.resolve({ success: true, revocationUnconfirmed: true });
      await retry.promise;
    });
    await waitFor(() =>
      expect(screen.queryByText('account_switcher.logout_all_error')).toBeNull()
    );
    expect(carried()).toContain('account_switcher.session_end_unconfirmed');
    expect(screen.queryByText('Private settings')).toBeNull();
    expect(mocks.refresh).not.toHaveBeenCalled();
    view.unmount();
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
      mocks.logoutCurrent.mockResolvedValue(answer);
      const { result } = renderHook(() => useAccountSwitcher(), {
        wrapper,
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
        expect(mocks.logoutCurrent).toHaveBeenCalledExactlyOnceWith({
          signal: expect.any(AbortSignal),
        });
        timeout.mockRestore();
      }
    );

    it('opens the next page although the notice never closes', async () => {
      await logout({
        success: true,
        redirectTo: '/next',
        revocationUnconfirmed: true,
      });
      expect(assign).toHaveBeenCalledExactlyOnceWith('/next');
      expect(carried()).toContain('account_switcher.session_end_unconfirmed');
    });

    it('loads the page again when no next page is named', async () => {
      await logout({ success: true });
      expect(reload).toHaveBeenCalledOnce();
    });

    it('does not wait for a connection', async () => {
      onlineManager.setOnline(false);
      try {
        void logout({ success: true, redirectTo: '/next' });
        await waitFor(() => expect(mocks.logoutCurrent).toHaveBeenCalledOnce());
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

  it('saves a new account with the requested return route', async () => {
    mocks.save.mockResolvedValue({ success: true });
    const { result } = renderHook(() => useAccountSwitcher(), { wrapper });
    await waitFor(() => expect(result.current.isInitialized).toBe(true));

    await act(async () => {
      await result.current.addAccount({ returnUrl: '/en/personal/tasks' });
    });

    expect(mocks.save).toHaveBeenCalledWith({
      returnUrl: '/en/personal/tasks',
      route: '/en/personal/tasks',
    });
  });

  it('surfaces account_limit from a save so callers can show the limit', async () => {
    mocks.save.mockResolvedValue({
      error: 'limit',
      errorCode: 'account_limit',
      success: false,
    });
    const { result } = renderHook(() => useAccountSwitcher(), { wrapper });
    await waitFor(() => expect(result.current.isInitialized).toBe(true));

    let outcome:
      | Awaited<ReturnType<typeof result.current.addAccount>>
      | undefined;
    await act(async () => {
      outcome = await result.current.addAccount();
    });

    expect(outcome).toMatchObject({
      errorCode: 'account_limit',
      success: false,
    });
  });
});
