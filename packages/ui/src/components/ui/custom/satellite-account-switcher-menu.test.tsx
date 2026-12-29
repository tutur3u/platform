import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { onSessionEnding } from '@tuturuuu/utils/session-events';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SatelliteAccountSwitcherMenu } from './satellite-account-switcher-menu';

const mocks = vi.hoisted(() => ({
  carry: vi.fn(),
  error: vi.fn(),
  notice: vi.fn(),
  remove: vi.fn(),
  switchAccount: vi.fn(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: mocks.error } }));
vi.mock('./session-end-notice', () => ({
  carrySessionEndNotice: mocks.carry,
  showSessionEndNotice: mocks.notice,
}));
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
  removeWebAccountWithInternalApi: mocks.remove,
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

it.each([true, false])(
  'retires a replaced account before refreshing the list (replacement: %s)',
  async (replacement) => {
    const response = {
      success: true,
      activeAccountId: 'active',
      accounts: [],
      ...(replacement ? { accountId: 'active', redirectTo: '/personal' } : {}),
    };
    mocks.remove.mockResolvedValueOnce(response);
    const invalidate = Promise.withResolvers<void>();
    const client = new QueryClient();
    const refresh = vi
      .spyOn(client, 'invalidateQueries')
      .mockReturnValue(invalidate.promise);
    const retired = vi.fn();
    const off = onSessionEnding(retired);
    const navigate = vi.fn();
    try {
      render(
        <QueryClientProvider client={client}>
          <SatelliteAccountSwitcherMenu
            centralUrl="https://example.test"
            t={(key) => key}
            onAccountChanged={navigate}
          />
        </QueryClientProvider>
      );
      const remove = await screen.findByRole('button', {
        name: 'Fixture target',
      });
      fireEvent.click(remove);
      await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
      expect(retired).toHaveBeenCalledTimes(replacement ? 1 : 0);
      expect(navigate).not.toHaveBeenCalled();
      invalidate.resolve();
      await waitFor(() => expect(remove.hasAttribute('disabled')).toBe(false));
      expect(navigate).toHaveBeenCalledTimes(replacement ? 1 : 0);
      if (replacement) expect(navigate).toHaveBeenCalledWith(response);
    } finally {
      invalidate.resolve();
      off();
      client.clear();
    }
  }
);

it.each([
  ['stays quiet when the session of a removed account ended', false],
  ['says so when the session of a removed account may still be open', true],
])('%s', async (_name, unconfirmed) => {
  mocks.remove.mockResolvedValue({
    activeAccountId: 'active',
    success: true,
    ...(unconfirmed ? { revocationUnconfirmed: true } : {}),
  });
  const queryClient = new QueryClient();
  const refetched = vi.spyOn(queryClient, 'invalidateQueries');
  render(
    <QueryClientProvider client={queryClient}>
      <SatelliteAccountSwitcherMenu
        centralUrl="https://example.test"
        t={(key) => key}
      />
    </QueryClientProvider>
  );
  fireEvent.click(
    await screen.findByRole('button', { name: 'Fixture target' })
  );
  await waitFor(() => expect(refetched).toHaveBeenCalled());
  await waitFor(() =>
    expect(mocks.notice.mock.calls).toEqual(
      unconfirmed ? [['session_end_unconfirmed']] : []
    )
  );
  queryClient.clear();
});

it('opens the next page although the notice never closes', async () => {
  // A notice that a caller waits for would hold this page open.
  mocks.notice.mockReturnValue(new Promise(() => {}));
  mocks.carry.mockReturnValue(new Promise(() => {}));
  mocks.remove.mockResolvedValue({
    accountId: 'next',
    redirectTo: '/personal',
    revocationUnconfirmed: true,
    success: true,
  });
  const navigate = vi.fn();
  const queryClient = new QueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <SatelliteAccountSwitcherMenu
        centralUrl="https://example.test"
        t={(key) => key}
        onAccountChanged={navigate}
      />
    </QueryClientProvider>
  );
  fireEvent.click(
    await screen.findByRole('button', { name: 'Fixture target' })
  );
  await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
  expect(mocks.carry).toHaveBeenCalledWith('session_end_unconfirmed');
  queryClient.clear();
});
