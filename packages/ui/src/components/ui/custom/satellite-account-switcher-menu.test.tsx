import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SatelliteAccountSwitcherMenu } from './satellite-account-switcher-menu';

const mocks = vi.hoisted(() => ({ switchAccount: vi.fn(), error: vi.fn() }));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: mocks.error } }));
vi.mock('@tuturuuu/internal-api/auth', () => ({
  listWebAccountsWithInternalApi: async () => ({
    activeAccountId: 'active',
    accounts: [
      {
        id: 'target',
        email: 'target@example.test',
        metadata: { displayName: 'Fixture target' },
      },
    ],
  }),
  switchWebAccountWithInternalApi: mocks.switchAccount,
  removeWebAccountWithInternalApi: vi.fn(),
}));
vi.mock('@tuturuuu/ui/dropdown-menu', () => {
  const Container = ({ children }: { children: ReactNode }) => <>{children}</>;
  return {
    DropdownMenuItem: ({
      children,
      onSelect,
      disabled,
    }: {
      children: ReactNode;
      onSelect?: () => void;
      disabled?: boolean;
    }) => (
      <button disabled={disabled} onClick={onSelect}>
        {children}
      </button>
    ),
    DropdownMenuLabel: Container,
    DropdownMenuPortal: Container,
    DropdownMenuSeparator: () => null,
    DropdownMenuSub: Container,
    DropdownMenuSubContent: Container,
    DropdownMenuSubTrigger: Container,
  };
});

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('hides even cached saved accounts while logout is incomplete', () => {
  const queryClient = new QueryClient();
  const queryKey = ['auth', 'web-accounts'] as const;
  queryClient.setQueryData(queryKey, {
    accounts: [{ id: 'cached', email: 'cached@example.test', metadata: {} }],
    activeAccountId: null,
  });
  document.cookie = 'tuturuuu_logout_all_pending.other.example=1; Path=/';
  try {
    const view = render(
      <QueryClientProvider client={queryClient}>
        <SatelliteAccountSwitcherMenu
          centralUrl="https://example.test"
          currentRoute="/calendar/personal"
          queryKey={queryKey}
          t={(key) => key}
        />
      </QueryClientProvider>
    );
    expect(view.container.childElementCount).toBe(0);
  } finally {
    document.cookie =
      'tuturuuu_logout_all_pending.other.example=; Max-Age=0; Path=/';
    queryClient.clear();
  }
});

it.each(['returned failure', 'rejected request'])(
  'reports %s and releases account controls without waiting for refetch',
  async (mode) => {
    if (mode === 'returned failure') {
      mocks.switchAccount.mockResolvedValue({
        success: false,
        error: 'Session expired',
      });
    } else {
      mocks.switchAccount.mockRejectedValue(new Error('Session expired'));
    }
    const onAccountChanged = vi.fn();
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    vi.spyOn(queryClient, 'invalidateQueries').mockImplementation(
      () => new Promise(() => {})
    );
    render(
      <QueryClientProvider client={queryClient}>
        <SatelliteAccountSwitcherMenu
          centralUrl="https://example.test"
          currentRoute="/calendar/personal"
          t={(key) => key}
          onAccountChanged={onAccountChanged}
        />
      </QueryClientProvider>
    );
    const button = await screen.findByRole('button', {
      name: /Fixture target\s*target@example\.test/,
    });
    fireEvent.click(button);
    await waitFor(() => expect(mocks.switchAccount).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith('switch_account_error', {
        description: 'Session expired',
      })
    );
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
    expect(onAccountChanged).not.toHaveBeenCalled();
    queryClient.clear();
  }
);

it('saves the mounted browser path and query at the time of the switch', async () => {
  const previousUrl = window.location.href;
  const previousState = window.history.state;
  const queryClient = new QueryClient();
  mocks.switchAccount.mockResolvedValue({ success: true });
  const onAccountChanged = vi.fn();

  try {
    render(
      <QueryClientProvider client={queryClient}>
        <SatelliteAccountSwitcherMenu
          centralUrl="https://example.test"
          t={(key) => key}
          onAccountChanged={onAccountChanged}
        />
      </QueryClientProvider>
    );
    const button = await screen.findByRole('button', {
      name: /Fixture target\s*target@example\.test/,
    });
    const mountedRoute = '/contacts/personal/users?view=all&view=active';
    window.history.replaceState(null, '', mountedRoute + '#row');
    fireEvent.click(button);

    await waitFor(() => expect(onAccountChanged).toHaveBeenCalledOnce());
    expect(mocks.switchAccount).toHaveBeenCalledWith(
      'target',
      { currentRoute: mountedRoute },
      { baseUrl: 'https://example.test' }
    );
  } finally {
    window.history.replaceState(previousState, '', previousUrl);
    queryClient.clear();
  }
});
