import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../apps/web/messages/en.json';
import { WorkspaceVisibilityProvider } from '../../../../hooks/use-workspace-visibility';
import { WorkspaceSelect } from '../workspace-select';

vi.mock('@tuturuuu/internal-api/users', () => ({
  getCurrentUserHiddenWorkspaces: vi
    .fn()
    .mockResolvedValue({ hiddenWorkspaceIds: [] }),
  getCurrentUserProfile: vi.fn().mockResolvedValue({
    id: 'actor-a',
    default_workspace_id: null,
  }),
  updateCurrentUserHiddenWorkspace: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-limits', () => ({
  WORKSPACE_LIMIT_ERROR_CODE: 'WORKSPACE_LIMIT_REACHED',
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/en/ws-1',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../../../../hooks/use-mobile', () => ({
  useIsMobile: () => false,
}));

afterEach(cleanup);

describe('WorkspaceSelect shell query caching', () => {
  it('does not refetch the workspace list on remount within staleTime', async () => {
    const fetchWorkspaces = vi.fn().mockResolvedValue([
      {
        id: '00000000-0000-4000-8000-0000000000f1',
        name: 'Synthetic Workspace',
        personal: false,
      },
    ]);
    // Host QueryClient with default staleTime: 0 — WorkspaceSelect must supply its own staleTime.
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const tree = (key: string) => (
      <QueryClientProvider client={client}>
        <NextIntlClientProvider locale="en" messages={en}>
          <WorkspaceVisibilityProvider actorId="actor-a">
            <WorkspaceSelect
              cacheScope="actor-a"
              fetchWorkspaces={fetchWorkspaces}
              key={key}
              wsId="00000000-0000-4000-8000-0000000000f1"
            />
          </WorkspaceVisibilityProvider>
        </NextIntlClientProvider>
      </QueryClientProvider>
    );

    const view = render(tree('route-a'));
    await waitFor(() => expect(fetchWorkspaces).toHaveBeenCalledTimes(1));

    view.rerender(tree('route-b'));
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(fetchWorkspaces).toHaveBeenCalledTimes(1);
  });
});
