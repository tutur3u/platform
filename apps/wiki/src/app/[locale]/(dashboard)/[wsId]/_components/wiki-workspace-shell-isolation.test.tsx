// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { WikiSpaceSummary } from '@tuturuuu/internal-api/wiki';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { NextIntlClientProvider } from 'next-intl';
import { Profiler, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../messages/en.json';
import { wikiKeys } from './wiki-queries';
import { WikiSpaceShellFrame } from './wiki-space-shell-frame';
import { WikiWorkspaceShell } from './wiki-workspace-shell';

const mocks = vi.hoisted(() => ({
  pathname: '/ws-1/handbook/alpha',
  push: vi.fn(),
  refresh: vi.fn(),
  getSpace: vi.fn(),
  listSpaces: vi.fn(),
  closeOnMobile: vi.fn(),
}));

// The page tree's links read the app's router.
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({
    navigate: vi.fn(),
    preloadRoute: vi.fn().mockResolvedValue(undefined),
    options: { defaultPreload: false },
  }),
}));

vi.mock('@/i18n/routing', () => ({
  Link: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  usePathname: () => mocks.pathname,
  useRouter: () => ({
    push: mocks.push,
    refresh: mocks.refresh,
  }),
}));

vi.mock('@tuturuuu/satellite/workspace-actions', () => ({
  fetchSatelliteWorkspaces: vi.fn().mockResolvedValue([]),
}));

vi.mock('@tuturuuu/ui/custom/workspace-select', () => ({
  WorkspaceSelect: () => <div data-testid="workspace-select" />,
}));

vi.mock('@tuturuuu/satellite/sidebar-structure', () => ({
  SidebarStructure: ({
    children,
    sidebarContentAfter,
  }: {
    children: ReactNode;
    sidebarContentAfter?:
      | ReactNode
      | ((opts: {
          isCollapsed: boolean;
          closeOnMobile: () => void;
          expandSidebar: () => void;
          setIsCollapsed: () => void;
        }) => ReactNode);
  }) => {
    const extra =
      typeof sidebarContentAfter === 'function'
        ? sidebarContentAfter({
            isCollapsed: false,
            closeOnMobile: mocks.closeOnMobile,
            expandSidebar: vi.fn(),
            setIsCollapsed: vi.fn(),
          })
        : sidebarContentAfter;
    return (
      <div data-testid="satellite-shell">
        <aside data-testid="single-satellite-sidebar">{extra}</aside>
        <main>{children}</main>
      </div>
    );
  },
}));

vi.mock('@tuturuuu/ui/select', () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value: string;
    onValueChange: (val: string) => void;
    children: ReactNode;
  }) => (
    <select
      aria-label="Wiki space"
      data-testid="wiki-space-selector"
      onChange={(event) => onValueChange(event.target.value)}
      value={value}
    >
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}));

vi.mock('./wiki-queries', async (load) => {
  const actual = await load<typeof import('./wiki-queries')>();
  return {
    ...actual,
    wikiClient: () => ({
      listSpaces: mocks.listSpaces,
      getSpace: mocks.getSpace,
      reorderPages: vi.fn(),
      archivePage: vi.fn(),
    }),
  };
});

const SPACES: WikiSpaceSummary[] = [
  {
    id: 'space-1',
    ws_id: 'ws-1',
    slug: 'handbook',
    title: 'Handbook',
    description: '',
    icon: null,
    visibility: 'workspace',
    has_share_link: false,
    updated_at: '2026-01-01T00:00:00Z',
    access: { canRead: true, canEdit: true, canManage: true },
  },
  {
    id: 'space-2',
    ws_id: 'ws-1',
    slug: 'runbooks',
    title: 'Runbooks',
    description: '',
    icon: null,
    visibility: 'restricted',
    has_share_link: false,
    updated_at: '2026-01-01T00:00:00Z',
    access: { canRead: true, canEdit: false, canManage: false },
  },
];

const PAGES = [
  { id: 'p-1', path: 'guides', title: 'Guides', position: 1000, revision: 1 },
  {
    id: 'p-2',
    path: 'guides/setup',
    title: 'Setup',
    position: 1000,
    revision: 1,
  },
  { id: 'p-3', path: 'alpha', title: 'Alpha', position: 2000, revision: 1 },
  { id: 'p-4', path: 'beta', title: 'Beta', position: 3000, revision: 1 },
];

function createClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

function Providers({
  client,
  children,
}: {
  client: QueryClient;
  children: ReactNode;
}) {
  return (
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </NextIntlClientProvider>
  );
}

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pathname = '/ws-1/handbook/alpha';
  mocks.listSpaces.mockResolvedValue({ spaces: SPACES });
  mocks.getSpace.mockResolvedValue({ space: SPACES[0], pages: PAGES });
});

describe('WikiWorkspaceShell actor conflict and root purge', () => {
  it('suppresses the private subtree when the layout actor prop conflicts with the visibility provider', () => {
    const queryClient = createClient();
    const renderView = (providerActor: 'A' | 'B') => (
      <Providers client={queryClient}>
        <WorkspaceVisibilityProvider actorId={providerActor}>
          <WikiWorkspaceShell
            actorId="A"
            actions={null}
            defaultCollapsed={false}
            initialSpaces={SPACES}
            notificationPopover={null}
            userPopover={null}
            workspace={{
              id: 'ws-1',
              name: 'Synth',
              personal: false,
              tier: 'PRO',
            }}
            ws="ws-1"
            wsId="ws-1"
          >
            <WikiSpaceShellFrame
              data={{
                wsId: 'ws-1',
                space: SPACES[0]!,
                pages: PAGES,
                canEdit: true,
              }}
              ws="ws-1"
            >
              <article>old payload</article>
            </WikiSpaceShellFrame>
          </WikiWorkspaceShell>
        </WorkspaceVisibilityProvider>
      </Providers>
    );

    const { rerender } = render(renderView('A'));
    expect(screen.getByText('Runbooks')).toBeTruthy();

    rerender(renderView('B'));
    expect(screen.queryByText('Runbooks')).toBeNull();
    expect(screen.queryByText('Alpha')).toBeNull();
    expect(screen.queryByText('New page')).toBeNull();
    expect(screen.queryByText('old payload')).toBeNull();
  });

  it('suppresses stale actor data on B first commit when actorId prop lags behind provider B', async () => {
    const queryClient = createClient();
    const commits: string[] = [];
    const renderView = (providerActor: 'A' | 'B', propActor: 'A' | 'B') => (
      <Providers client={queryClient}>
        <WorkspaceVisibilityProvider actorId={providerActor}>
          <Profiler
            id="stale-actor-prop"
            onRender={() => {
              commits.push(
                `${providerActor}:${document.querySelector('aside')?.textContent ?? ''}`
              );
            }}
          >
            <WikiWorkspaceShell
              actorId={propActor}
              actions={null}
              defaultCollapsed={false}
              initialSpaces={
                providerActor === 'A' ? SPACES : SPACES.slice(0, 1)
              }
              notificationPopover={null}
              userPopover={null}
              workspace={{
                id: 'ws-1',
                name: 'Synth',
                personal: false,
                tier: 'PRO',
              }}
              ws="ws-1"
              wsId="ws-1"
            >
              <WikiSpaceShellFrame
                data={{
                  wsId: 'ws-1',
                  space: SPACES[0]!,
                  pages: providerActor === 'A' ? PAGES : PAGES.slice(-1),
                  canEdit: providerActor === 'A',
                }}
                ws="ws-1"
              >
                <article>{providerActor}</article>
              </WikiSpaceShellFrame>
            </WikiWorkspaceShell>
          </Profiler>
        </WorkspaceVisibilityProvider>
      </Providers>
    );

    const { rerender } = render(renderView('A', 'A'));
    await waitFor(() =>
      expect(
        queryClient.getQueryData(wikiKeys.space('ws-1', 'handbook', 'A'))
      ).toBeTruthy()
    );

    mocks.getSpace.mockReturnValue(new Promise(() => {}));
    rerender(renderView('B', 'A'));

    const actorBCommits = commits.filter((entry) => entry.startsWith('B:'));
    expect(actorBCommits.length).toBeGreaterThan(0);
    expect(
      actorBCommits.filter((entry) => /Alpha|Runbooks|New page/.test(entry))
    ).toEqual([]);

    // Once the layout prop aligns with provider B, B renders cleanly with zero A leaks.
    rerender(renderView('B', 'B'));
    expect(screen.queryByText('Runbooks')).toBeNull();
    expect(screen.queryByText('Alpha')).toBeNull();
    expect(screen.getByText('Beta')).toBeTruthy();
  });

  it.each(['ws-1', 'ws-2'] as const)(
    'synchronously purges root Wiki queries before descendant first render across actor switch to %s',
    async (nextWs) => {
      const queryClient = createClient();
      const commits: string[] = [];
      const firstRenderReads: unknown[] = [];
      const recentKey = wikiKeys.recent('ws-1');

      function RecentDescendantProbe({ actor }: { actor: 'A' | 'B' }) {
        if (actor === 'B') {
          firstRenderReads.push(queryClient.getQueryData(recentKey));
        }
        return null;
      }

      const renderView = (actor: 'A' | 'B', wsId: string) => (
        <Providers client={queryClient}>
          <WorkspaceVisibilityProvider actorId={actor}>
            <Profiler
              id="sync-root-purge"
              onRender={() => {
                commits.push(
                  `${actor}:${document.querySelector('aside')?.textContent ?? ''}`
                );
              }}
            >
              <WikiWorkspaceShell
                actorId={actor}
                actions={null}
                defaultCollapsed={false}
                initialSpaces={actor === 'A' ? SPACES : SPACES.slice(0, 1)}
                notificationPopover={null}
                userPopover={null}
                workspace={{
                  id: wsId,
                  name: 'Synth',
                  personal: false,
                  tier: 'PRO',
                }}
                ws={wsId}
                wsId={wsId}
              >
                <RecentDescendantProbe actor={actor} />
                <WikiSpaceShellFrame
                  data={{
                    wsId,
                    space: SPACES[0]!,
                    pages: actor === 'A' ? PAGES : PAGES.slice(-1),
                    canEdit: actor === 'A',
                  }}
                  ws={wsId}
                >
                  <article>{actor}</article>
                </WikiSpaceShellFrame>
              </WikiWorkspaceShell>
            </Profiler>
          </WorkspaceVisibilityProvider>
        </Providers>
      );

      const { rerender } = render(renderView('A', 'ws-1'));
      queryClient.setQueryData(recentKey, ['restricted']);

      let finishLate!: (value: { spaces: WikiSpaceSummary[] }) => void;
      const lateRefetchPromise = new Promise<{ spaces: WikiSpaceSummary[] }>(
        (resolve) => {
          finishLate = resolve;
        }
      );
      mocks.listSpaces.mockReturnValueOnce(lateRefetchPromise);
      const refetch = queryClient.refetchQueries({
        queryKey: wikiKeys.spaces('ws-1', 'A'),
      });
      expect(mocks.listSpaces).toHaveBeenCalled();

      mocks.getSpace.mockReturnValue(new Promise(() => {}));
      mocks.pathname = `/${nextWs}/handbook/beta`;
      rerender(renderView('B', nextWs));

      finishLate({ spaces: SPACES });
      await refetch;

      expect(firstRenderReads.length).toBeGreaterThan(0);
      expect(firstRenderReads.every((value) => value === undefined)).toBe(true);
      expect(
        queryClient.getQueryData(wikiKeys.spaces('ws-1', 'A'))
      ).toBeUndefined();
      expect(
        commits.filter(
          (entry) =>
            entry.startsWith('B:') && /Alpha|Runbooks|New page/.test(entry)
        )
      ).toEqual([]);
    }
  );
});
