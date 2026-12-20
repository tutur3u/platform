import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  AccountAssuranceRefresh,
  accountAssuranceRefreshQueryKey,
} from './account-assurance-refresh';

const getProfile = vi.hoisted(() => vi.fn());
const currentPathname = vi.hoisted(() => ({ value: '/personal' }));
vi.mock('@tuturuuu/internal-api/users', () => ({
  getCurrentUserProfile: getProfile,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => currentPathname.value,
}));
beforeEach(() => {
  getProfile.mockReset();
  currentPathname.value = '/personal';
  focusManager.setFocused(true);
});
afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
});
function mount(
  props?: Parameters<typeof AccountAssuranceRefresh>[0],
  client = new QueryClient()
) {
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <AccountAssuranceRefresh {...props} />
        <p>cached workspace</p>
      </QueryClientProvider>
    ),
  };
}
it('keeps cached content visible and revalidates on focus', async () => {
  getProfile.mockResolvedValue({ id: 'actor' });
  mount({ actorId: 'actor' });
  expect(screen.getByText('cached workspace')).toBeTruthy();
  await waitFor(() => expect(getProfile).toHaveBeenCalledTimes(1));
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await waitFor(() => expect(getProfile).toHaveBeenCalledTimes(2));
});
it('does not block optional cached content when offline', async () => {
  getProfile.mockRejectedValue(new Error('Offline'));
  mount({ actorId: 'actor' });
  await waitFor(() => expect(getProfile).toHaveBeenCalledOnce());
  expect(screen.getByText('cached workspace')).toBeTruthy();
});
it('reuses a fresh check when the dashboard shell remounts or switches routes in the same workspace', async () => {
  getProfile.mockResolvedValue({ id: 'actor' });
  currentPathname.value = '/personal/timer';
  const client = new QueryClient();
  const tree = (key: string) => (
    <QueryClientProvider client={client}>
      <AccountAssuranceRefresh actorId="actor" key={key} />
    </QueryClientProvider>
  );
  const view = render(tree('fallback'));
  await waitFor(() => expect(getProfile).toHaveBeenCalledOnce());
  currentPathname.value = '/personal/history';
  for (const key of ['shell', 'structure', 'calendar-provider']) {
    view.rerender(tree(key));
  }
  view.unmount();
  render(tree('after-unmount'));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(getProfile).toHaveBeenCalledOnce();
  expect(
    client.getQueryData(accountAssuranceRefreshQueryKey('actor', 'personal'))
  ).toBe(true);
});
it('isolates assurance cache keys across session and workspace switches', async () => {
  getProfile.mockResolvedValue({ id: 'actor-a' });
  currentPathname.value = '/ws-one/boards';
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <AccountAssuranceRefresh actorId="actor-a" />
    </QueryClientProvider>
  );
  await waitFor(() => expect(getProfile).toHaveBeenCalledTimes(1));

  // Switching workspace uses a distinct workspace-scoped key.
  currentPathname.value = '/ws-two/boards';
  view.rerender(
    <QueryClientProvider client={client}>
      <AccountAssuranceRefresh actorId="actor-a" />
    </QueryClientProvider>
  );
  await waitFor(() => expect(getProfile).toHaveBeenCalledTimes(2));

  // Switching session actor uses a distinct actor-scoped key.
  view.rerender(
    <QueryClientProvider client={client}>
      <AccountAssuranceRefresh actorId="actor-b" />
    </QueryClientProvider>
  );
  await waitFor(() => expect(getProfile).toHaveBeenCalledTimes(3));
  expect(
    client.getQueryData(accountAssuranceRefreshQueryKey('actor-a', 'ws-one'))
  ).toBe(true);
  expect(
    client.getQueryData(accountAssuranceRefreshQueryKey('actor-a', 'ws-two'))
  ).toBe(true);
  expect(
    client.getQueryData(accountAssuranceRefreshQueryKey('actor-b', 'ws-two'))
  ).toBe(true);
});
it('skips profile reads when disabled for anonymous public pages', async () => {
  currentPathname.value = '/random';
  mount({ enabled: false });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(getProfile).not.toHaveBeenCalled();
});
it('caches unauthenticated 401 responses within staleTime instead of refetching on every switch', async () => {
  const err401 = Object.assign(new Error('Unauthorized'), { status: 401 });
  getProfile.mockRejectedValue(err401);
  currentPathname.value = '/random';
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <AccountAssuranceRefresh workspaceScope="tools" />
    </QueryClientProvider>
  );
  await waitFor(() => expect(getProfile).toHaveBeenCalledTimes(1));
  currentPathname.value = '/qr';
  view.rerender(
    <QueryClientProvider client={client}>
      <AccountAssuranceRefresh workspaceScope="tools" />
    </QueryClientProvider>
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(getProfile).toHaveBeenCalledTimes(1);
  expect(
    client.getQueryData(accountAssuranceRefreshQueryKey(null, 'tools'))
  ).toBe(false);
});
