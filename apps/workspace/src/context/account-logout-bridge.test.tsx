// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { createBridgePageRoute } from '@tuturuuu/start-bridge/start/page-route';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AccountSwitcherProvider,
  useAccountSwitcher,
} from './account-switcher-context';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  logout: vi.fn(),
  switchTo: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/auth', () => ({
  listWebAccountsWithInternalApi: api.list,
  logoutCurrentWebAccountWithInternalApi: api.logout,
  switchWebAccountWithInternalApi: api.switchTo,
  updateCurrentWebAccountWithInternalApi: async () => ({ success: true }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/personal',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh }),
}));

const refresh = vi.fn();
const assign = vi.fn();
const reload = vi.fn();
const copy = {
  running: 'Logging out',
  failed: 'Log out failed',
  retry: 'Try again',
};
const retryButton = { name: copy.retry };
let visit = 0;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function accounts(activeAccountId: string | null) {
  return {
    activeAccountId,
    accounts: activeAccountId ? [{ id: activeAccountId }] : [],
  };
}

async function mountPage() {
  // A successful logout locks further attempts for the life of that document.
  vi.resetModules();
  const { runAccountLogout } =
    await import('@tuturuuu/ui/custom/account-logout');
  const { Toaster } = await import('@tuturuuu/ui/sonner');
  vi.stubGlobal('location', { assign, reload });
  api.list.mockResolvedValue(accounts('first'));
  const client = new QueryClient();
  const session = 'session-' + ++visit;

  function AccountMenu() {
    const { activeAccountId, logout } = useAccountSwitcher();
    if (!activeAccountId) return null;
    return (
      <button
        type="button"
        onClick={() =>
          void runAccountLogout({ accountId: activeAccountId, logout, copy })
        }
      >
        Log out
      </button>
    );
  }

  const root = createRootRoute({ component: Outlet });
  const route = createRoute({
    getParentRoute: () => root,
    path: '$',
    ...createBridgePageRoute({
      load: async () => ({
        pattern: '/[wsId]',
        scope: { session, workspace: 'personal' },
        head: { meta: [], links: [] },
        html: {},
        body: {},
        content: (
          <main>
            <QueryClientProvider client={client}>
              <AccountSwitcherProvider>
                <AccountMenu />
                <Toaster theme="light" />
              </AccountSwitcherProvider>
            </QueryClientProvider>
          </main>
        ),
      }),
    }),
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ['/personal'] }),
  });
  render(<RouterProvider router={router} />);
  const button = await screen.findByRole('button', { name: 'Log out' });
  const page = screen.getByRole('main');
  fireEvent.click(button);
  await screen.findByText(copy.running);
  expect(api.logout).toHaveBeenCalledOnce();
  return page;
}

function expectPending(page: HTMLElement) {
  expect(screen.getByRole('main')).toBe(page);
  expect(page).toBeVisible();
  expect(assign).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
}

async function expectRetry(page: HTMLElement) {
  const retry = await screen.findByRole('button', retryButton);
  expectPending(page);
  expect(page).toContainElement(retry);
  expect(retry).toBeVisible();
  expect(screen.getByText(copy.failed)).toBeVisible();
  return retry;
}

async function retryAfterRefusal(activeAccountId: string | null) {
  const refusal = Promise.withResolvers<{ success: false }>();
  api.logout.mockReturnValueOnce(refusal.promise);
  const page = await mountPage();
  expectPending(page);
  refusal.resolve({ success: false });
  const retry = await expectRetry(page);
  expect(api.switchTo).not.toHaveBeenCalled();
  api.list.mockResolvedValue(accounts(activeAccountId));
  api.list.mockClear();
  fireEvent.click(retry);
  await waitFor(() => expect(api.list).toHaveBeenCalledOnce());
  return page;
}

describe('Workspace logout inside a private bridge page', () => {
  it('keeps the retry after a late refusal and opens sign-in once when no account remains', async () => {
    api.logout.mockResolvedValue({ success: true, redirectTo: '/login' });
    await retryAfterRefusal(null);
    await waitFor(() =>
      expect(assign).toHaveBeenCalledExactlyOnceWith('/login')
    );
    expect(api.logout).toHaveBeenCalledTimes(2);
    expect(api.switchTo).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'switches once without another logout and retires the page only on success (success=%s)',
    async (success) => {
      const answer = Promise.withResolvers<{
        success: boolean;
        redirectTo?: string;
      }>();
      api.switchTo.mockReturnValueOnce(answer.promise);
      const page = await retryAfterRefusal('second');
      await screen.findByText(copy.running);
      expectPending(page);
      expect(screen.queryByRole('button', retryButton)).toBeNull();
      expect(api.switchTo).toHaveBeenCalledExactlyOnceWith(
        'second',
        {},
        { signal: expect.any(AbortSignal) }
      );
      answer.resolve(success ? { success, redirectTo: '/next' } : { success });
      if (success) {
        await waitFor(() => expect(screen.queryByRole('main')).toBeNull());
        expect(page).not.toBeInTheDocument();
        expect(screen.queryByText(copy.running)).toBeNull();
        expect(assign).toHaveBeenCalledExactlyOnceWith('/next');
      } else {
        await expectRetry(page);
      }
      expect(api.logout).toHaveBeenCalledOnce();
      expect(api.switchTo).toHaveBeenCalledOnce();
      expect(reload).not.toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();
    }
  );
});
