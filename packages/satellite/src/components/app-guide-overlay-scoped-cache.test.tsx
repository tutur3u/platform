// Verifies AppGuideOverlay reads and writes the same actor-scoped cache key
// so close() persists across remounts, complete() preserves prior missions,
// and logout leaves no unscoped onboarding cache entry behind.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppGuideOverlay } from './app-guide-overlay';

const api = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));
vi.mock('@tuturuuu/internal-api/onboarding', () => ({
  getConnectedOnboardingProgress: api.get,
  updateConnectedOnboardingProgress: api.update,
}));
vi.mock('@tuturuuu/internal-api/users', () => ({
  getCurrentUserHiddenWorkspaces: vi
    .fn()
    .mockResolvedValue({ hiddenWorkspaceIds: [] }),
  updateCurrentUserHiddenWorkspace: vi.fn(),
}));
vi.mock('@tuturuuu/ui/hooks/use-after-first-paint', () => ({
  useAfterFirstPaint: () => true,
}));
vi.mock('@tuturuuu/utils/launchable-apps', () => ({
  getLaunchableApp: (slug: string) => ({ slug, title: `App ${slug}` }),
  getLaunchableAppByHostname: () => ({ slug: 'synthetic-app' }),
}));
vi.mock('@tuturuuu/utils/onboarding', () => ({
  getOnboardingMission: () => ({ safety: 'none' }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));
vi.mock('@tuturuuu/ui/dialog', () => {
  const Pass = ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  );
  return {
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
      open ? <div role="dialog">{children}</div> : null,
    DialogContent: Pass,
    DialogDescription: Pass,
    DialogFooter: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
  };
});

beforeEach(() => {
  api.get.mockReset();
  api.update.mockReset();
});
afterEach(cleanup);

function tree(client: QueryClient, key: string) {
  return (
    <QueryClientProvider client={client}>
      <WorkspaceVisibilityProvider actorId="actor-a">
        <AppGuideOverlay key={key} />
      </WorkspaceVisibilityProvider>
    </QueryClientProvider>
  );
}

it('close() clears replay_app in the cache the overlay reads, so a remount does not reopen it', async () => {
  api.get.mockResolvedValue({
    replay_app: 'synthetic-app',
    completed_missions: [],
  });
  api.update.mockResolvedValue({ replay_app: null, completed_missions: [] });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  const view = render(tree(client, 'route-a'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('close'));
  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await new Promise((r) => setTimeout(r, 10));

  view.rerender(tree(client, 'route-b')); // shell remount on route switch
  await new Promise((r) => setTimeout(r, 25));
  expect(api.get).toHaveBeenCalledOnce(); // served from cache (staleTime)
  expect(screen.queryByRole('dialog')).toBeNull(); // FAILS at head: reopens
});

it('a second completion keeps the first mission', async () => {
  api.get.mockResolvedValue({
    replay_app: 'synthetic-app',
    completed_missions: [],
  });
  api.update
    .mockResolvedValueOnce({
      replay_app: null,
      completed_missions: ['synthetic-app:complete'],
    })
    .mockResolvedValue({ replay_app: null, completed_missions: [] });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60_000 } },
  });
  render(tree(client, 'r'));
  await screen.findByRole('dialog');
  for (let i = 0; i < 3; i++)
    fireEvent.click(screen.getByText(i < 2 ? 'next' : 'done'));
  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
  await new Promise((r) => setTimeout(r, 10));
  expect(
    client.getQueryData(['connected-onboarding', 'actor-a'])
  ).toMatchObject({
    completed_missions: ['synthetic-app:complete'],
  }); // FAILS at head: scoped cache still has []
});

it('leaves no unscoped onboarding entry behind after logout', async () => {
  api.get.mockResolvedValue({
    replay_app: 'synthetic-app',
    completed_missions: [],
  });
  api.update.mockResolvedValue({ replay_app: null, completed_missions: ['x'] });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(tree(client, 'r'));
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('close'));
  await waitFor(() => expect(api.update).toHaveBeenCalledOnce());
  await new Promise((r) => setTimeout(r, 10));
  view.unmount(); // logout / account replacement
  expect(client.getQueryData(['connected-onboarding'])).toBeUndefined(); // FAILS at head
});
