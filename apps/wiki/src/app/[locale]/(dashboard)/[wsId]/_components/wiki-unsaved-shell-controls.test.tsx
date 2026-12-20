// @vitest-environment jsdom
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { WikiSpaceSummary } from '@tuturuuu/internal-api/wiki';
import type { InternalApiWorkspaceSummary } from '@tuturuuu/types';
import { Nav } from '@tuturuuu/ui/custom/nav';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import commandLauncherEn from '@/i18n/shell-messages/en.command_launcher.json';
import common1En from '@/i18n/shell-messages/en.common-1.json';
import common2En from '@/i18n/shell-messages/en.common-2.json';
import common3En from '@/i18n/shell-messages/en.common-3.json';
import navUpgradeDialogEn from '@/i18n/shell-messages/en.nav-upgrade-dialog.json';
import workspaceInvitationEn from '@/i18n/shell-messages/en.workspace-invitation.json';
import type { SitePage } from '@/lib/site/site-model';
import enMessages from '../../../../../../messages/en.json';
import { SitePageEditor } from '../-/site/_components/site-page-editor';
import { WikiPageEditor } from './wiki-page-editor';
import { WikiSpaceShellFrame } from './wiki-space-shell-frame';
import { WikiWorkspaceShell } from './wiki-workspace-shell';

const { WS_ONE_ID, WS_TWO_ID, WORKSPACES, mocks } = vi.hoisted(() => {
  const wsOneId = '00000000-0000-4000-8000-000000000001';
  const wsTwoId = '00000000-0000-4000-8000-000000000002';
  const workspaces = [
    {
      id: wsOneId,
      name: 'Alpha Workspace',
      personal: false,
      tier: 'FREE',
    },
    {
      id: wsTwoId,
      name: 'Beta Workspace',
      personal: false,
      tier: 'FREE',
    },
  ] as InternalApiWorkspaceSummary[];
  return {
    WS_ONE_ID: wsOneId,
    WS_TWO_ID: wsTwoId,
    WORKSPACES: workspaces,
    mocks: {
      pathname: `/${wsOneId}/handbook/alpha/_edit`,
      navigate: vi.fn(),
      push: vi.fn(),
      refresh: vi.fn(),
      replace: vi.fn(),
      prefetch: vi.fn(),
      getSpace: vi.fn(),
      listSpaces: vi.fn(),
      closeOnMobile: vi.fn(),
      fetchWorkspaces: vi.fn(),
      saveSitePage: vi.fn(),
    },
  };
});

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({
    navigate: mocks.navigate,
    preloadRoute: vi.fn().mockResolvedValue(undefined),
    options: { defaultPreload: false },
  }),
}));

vi.mock('next/link', async () => ({
  default: (await import('@tuturuuu/start-bridge/next/link')).default,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({
    push: mocks.push,
    refresh: mocks.refresh,
    replace: mocks.replace,
    prefetch: mocks.prefetch,
  }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/i18n/routing', async () => ({
  Link: (await import('@tuturuuu/start-bridge/next/link')).default,
  usePathname: () => mocks.pathname,
  useRouter: () => ({
    push: mocks.push,
    refresh: mocks.refresh,
  }),
}));

vi.mock('@tuturuuu/satellite/workspace-actions', () => ({
  fetchSatelliteWorkspaces: (...args: unknown[]) =>
    mocks.fetchWorkspaces(...args),
}));

vi.mock('@tuturuuu/internal-api/workspaces', () => ({
  acceptWorkspaceInvite: vi.fn(),
  createTeamWorkspace: vi.fn(),
  declineWorkspaceInvite: vi.fn(),
  getWorkspace: vi.fn().mockResolvedValue(WORKSPACES[0]),
  listWorkspaceInvitations: vi.fn().mockResolvedValue({ invitations: [] }),
}));

vi.mock('@tuturuuu/internal-api/users', () => ({
  getCurrentUserHiddenWorkspaces: vi.fn().mockResolvedValue({
    hiddenWorkspaceIds: [],
  }),
  getCurrentUserProfile: vi.fn().mockResolvedValue({
    id: 'actor-1',
    default_workspace_id: WS_ONE_ID,
  }),
  updateCurrentUserDefaultWorkspace: vi.fn().mockResolvedValue(undefined),
  updateCurrentUserHiddenWorkspace: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@tuturuuu/satellite/sidebar-structure', () => ({
  SidebarStructure: ({
    children,
    links,
    sidebarContentAfter,
    workspaceSelect,
    wsId,
  }: {
    children: ReactNode;
    links?: ComponentProps<typeof Nav>['links'];
    sidebarContentAfter?: (opts: {
      isCollapsed: boolean;
      closeOnMobile: () => void;
      expandSidebar: () => void;
      setIsCollapsed: () => void;
    }) => ReactNode;
    workspaceSelect?: (opts: {
      isCollapsed: boolean;
      standalone: boolean;
    }) => ReactNode;
    wsId: string;
  }) => (
    <div data-testid="real-controls-shell">
      <aside>
        {workspaceSelect?.({ isCollapsed: false, standalone: false })}
        <Nav
          isCollapsed={false}
          links={links ?? []}
          onClick={mocks.closeOnMobile}
          onSubMenuClick={vi.fn()}
          wsId={wsId}
        />
        {sidebarContentAfter?.({
          isCollapsed: false,
          closeOnMobile: mocks.closeOnMobile,
          expandSidebar: vi.fn(),
          setIsCollapsed: vi.fn(),
        })}
      </aside>
      <main>{children}</main>
    </div>
  ),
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

vi.mock('@tuturuuu/ui/wiki/wiki-markdown-editor', () => ({
  WikiMarkdownEditor: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (next: string) => void;
  }) => (
    <textarea
      aria-label="Body"
      data-testid="wiki-editor-body"
      onChange={(event) => onChange(event.target.value)}
      value={value}
    />
  ),
}));

vi.mock('./wiki-queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./wiki-queries')>();
  return {
    ...actual,
    wikiClient: () => ({
      listSpaces: mocks.listSpaces,
      getSpace: mocks.getSpace,
      createPage: vi.fn(),
      updatePage: vi.fn(),
      archivePage: vi.fn(),
      reorderPages: vi.fn(),
      movePage: vi.fn(),
      uploadAsset: vi.fn(),
    }),
  };
});

vi.mock('../-/site/_components/site-actions', () => ({
  addSitePageImage: vi.fn(),
  publishSitePage: vi.fn(),
  saveSitePage: (...args: unknown[]) => mocks.saveSitePage(...args),
  setSitePageCover: vi.fn(),
}));

const SPACES: WikiSpaceSummary[] = [
  {
    id: 'sp-1',
    ws_id: WS_ONE_ID,
    slug: 'handbook',
    title: 'Handbook',
    description: null,
    visibility: 'workspace',
    public_token: null,
    position: 0,
    page_count: 1,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  },
  {
    id: 'sp-2',
    ws_id: WS_ONE_ID,
    slug: 'runbooks',
    title: 'Runbooks',
    description: null,
    visibility: 'workspace',
    public_token: null,
    position: 1,
    page_count: 1,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  },
];

const SITE_PAGE: SitePage = {
  id: 'entry-1',
  sectionId: 'characters',
  title: 'Kyrian',
  slug: 'kyrian',
  summary: '',
  status: 'published',
  sortOrder: 0,
  updatedAt: '2026-12-19T00:00:00Z',
};

const TEST_MESSAGES = {
  ...enMessages,
  command_launcher: commandLauncherEn,
  common: {
    ...common1En,
    ...common2En,
    ...common3En,
  },
  'nav-upgrade-dialog': navUpgradeDialogEn,
  'workspace-invitation': workspaceInvitationEn,
};

const requireFromUi = createRequire(
  resolve(__dirname, '../../../../../../../../packages/ui/package.json')
);
const { AppRouterContext: UiAppRouterContext } = requireFromUi(
  'next/dist/shared/lib/app-router-context.shared-runtime'
) as { AppRouterContext: typeof AppRouterContext };
const { PathnameContext: UiPathnameContext } = requireFromUi(
  'next/dist/shared/lib/hooks-client-context.shared-runtime'
) as { PathnameContext: typeof PathnameContext };

function renderWithRealControls(content: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const appRouter = {
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: mocks.prefetch,
    push: mocks.push,
    refresh: mocks.refresh,
    replace: mocks.replace,
  };
  return render(
    <AppRouterContext.Provider value={appRouter as never}>
      <PathnameContext.Provider value={mocks.pathname}>
        <UiAppRouterContext.Provider value={appRouter as never}>
          <UiPathnameContext.Provider value={mocks.pathname}>
            <NextIntlClientProvider
              locale="en"
              messages={TEST_MESSAGES}
              timeZone="UTC"
            >
              <QueryClientProvider client={queryClient}>
                <TooltipProvider>
                  <WorkspaceVisibilityProvider actorId="actor-1">
                    <WikiWorkspaceShell
                      actions={null}
                      actorId="actor-1"
                      defaultCollapsed={false}
                      initialSpaces={SPACES}
                      notificationPopover={null}
                      userPopover={null}
                      workspace={{
                        id: WS_ONE_ID,
                        name: 'Alpha Workspace',
                        personal: false,
                        tier: 'FREE',
                      }}
                      ws={WS_ONE_ID}
                      wsId={WS_ONE_ID}
                    >
                      {content}
                    </WikiWorkspaceShell>
                  </WorkspaceVisibilityProvider>
                </TooltipProvider>
              </QueryClientProvider>
            </NextIntlClientProvider>
          </UiPathnameContext.Provider>
        </UiAppRouterContext.Provider>
      </PathnameContext.Provider>
    </AppRouterContext.Provider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pathname = `/${WS_ONE_ID}/handbook/alpha/_edit`;
  mocks.listSpaces.mockResolvedValue({ spaces: SPACES });
  mocks.getSpace.mockResolvedValue({
    space: SPACES[0],
    pages: [{ id: 'p-1', path: 'alpha', title: 'Alpha', position: 0 }],
  });
  mocks.fetchWorkspaces.mockResolvedValue(WORKSPACES);
  mocks.saveSitePage.mockResolvedValue(undefined);

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

afterEach(() => {
  cleanup();
});

describe('Wiki real shell controls unsaved guard', () => {
  it('guards the real sidebar Wiki home link on cancel, discard once, and clean navigation', async () => {
    renderWithRealControls(
      <WikiSpaceShellFrame
        activePath="alpha"
        data={{
          wsId: WS_ONE_ID,
          space: SPACES[0]!,
          pages: [{ id: 'p-1', path: 'alpha', title: 'Alpha', position: 0 }],
          canEdit: true,
        }}
        ws={WS_ONE_ID}
      >
        <WikiPageEditor
          existingPaths={['alpha']}
          initial={{
            path: 'alpha',
            title: 'Alpha',
            body: 'Original body',
            revision: 1,
          }}
          spaceSlug="handbook"
          ws={WS_ONE_ID}
          wsId={WS_ONE_ID}
        />
      </WikiSpaceShellFrame>
    );

    const homeLink = screen.getByRole('link', { name: 'Wiki' });

    // Clean click proceeds without prompting or preventing anchor navigation.
    expect(homeLink.getAttribute('href')).toBe(`/${WS_ONE_ID}`);
    const cleanAllowed = fireEvent.click(homeLink);
    expect(cleanAllowed).toBe(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.closeOnMobile).toHaveBeenCalledTimes(1);

    mocks.navigate.mockClear();
    mocks.push.mockClear();
    mocks.closeOnMobile.mockClear();

    // Dirty edit blocks home link until confirmed.
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: 'Alpha draft' } });

    const dirtyAllowed = fireEvent.click(homeLink);
    expect(dirtyAllowed).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(mocks.closeOnMobile).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();

    // Cancel keeps draft intact and skips navigation.
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(titleInput.value).toBe('Alpha draft');
    expect(mocks.closeOnMobile).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();

    // Discard navigates once through the guarded home transition.
    expect(fireEvent.click(homeLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith(`/${WS_ONE_ID}`);
    expect(mocks.closeOnMobile).toHaveBeenCalledTimes(1);
  });

  it('guards the real WorkspaceSelect picker on dirty _new drafts and allows clean switches', async () => {
    mocks.pathname = `/${WS_ONE_ID}/handbook/_new`;
    renderWithRealControls(
      <WikiSpaceShellFrame
        data={{
          wsId: WS_ONE_ID,
          space: SPACES[0]!,
          pages: [{ id: 'p-1', path: 'alpha', title: 'Alpha', position: 0 }],
          canEdit: true,
        }}
        ws={WS_ONE_ID}
      >
        <WikiPageEditor
          existingPaths={['alpha']}
          initial={null}
          spaceSlug="handbook"
          ws={WS_ONE_ID}
          wsId={WS_ONE_ID}
        />
      </WikiSpaceShellFrame>
    );

    const openPickerAndPickBeta = async () => {
      const trigger = await screen.findByRole('button', {
        name: /Select workspace/i,
      });
      await waitFor(() => {
        expect(trigger.textContent).toContain('Alpha Workspace');
        expect((trigger as HTMLButtonElement).disabled).toBe(false);
      });
      fireEvent.click(trigger);
      const betaChoice = await screen.findByTitle('Beta Workspace');
      fireEvent.click(betaChoice);
    };

    // Clean workspace switch proceeds without dialog.
    await openPickerAndPickBeta();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith(`/${WS_TWO_ID}`);

    mocks.push.mockClear();

    // Enter unsaved body text on _new, then attempt workspace switch.
    const bodyInput = screen.getByTestId(
      'wiki-editor-body'
    ) as HTMLTextAreaElement;
    fireEvent.change(bodyInput, { target: { value: 'Unsaved _new notes' } });

    await openPickerAndPickBeta();
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();

    // Cancel preserves draft and blocks switch.
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(bodyInput.value).toBe('Unsaved _new notes');
    expect(mocks.push).not.toHaveBeenCalled();

    // Discard once navigates to the chosen workspace.
    await openPickerAndPickBeta();
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith(`/${WS_TWO_ID}`);
  });

  it('guards dirty SitePageEditor drafts against sidebar space selector and real Wiki home link', async () => {
    mocks.pathname = `/${WS_ONE_ID}/-/site/entry-1`;
    renderWithRealControls(
      <SitePageEditor
        body={{ blockId: 'md', markdown: 'Original body', otherBlocks: 0 }}
        collectionType="characters"
        editsBody
        images={[]}
        page={SITE_PAGE}
        section={{ id: 'characters', title: 'Characters' }}
        siteEditorHref={null}
        ws={WS_ONE_ID}
        wsId={WS_ONE_ID}
      />
    );

    const selector = screen.getByTestId('wiki-space-selector');
    const homeLink = screen.getByRole('link', { name: 'Wiki' });

    // Clean space selector change proceeds without dialog.
    fireEvent.change(selector, { target: { value: 'runbooks' } });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.push).toHaveBeenCalledWith(`/${WS_ONE_ID}/runbooks`);

    mocks.push.mockClear();
    mocks.navigate.mockClear();

    // Dirty Website title blocks sidebar space selector change.
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: 'Kyrian draft' } });

    fireEvent.change(selector, { target: { value: 'runbooks' } });
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(titleInput.value).toBe('Kyrian draft');
    expect(mocks.push).not.toHaveBeenCalled();

    // Real Wiki home link is also guarded and navigates once on discard.
    fireEvent.click(homeLink);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith(`/${WS_ONE_ID}`);
  });

  it('guards real shell controls during a pending or failed SitePageEditor save', async () => {
    let resolveSaveA!: () => void;
    mocks.saveSitePage.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveSaveA = resolve;
        })
    );
    mocks.pathname = `/${WS_ONE_ID}/-/site/entry-1`;
    renderWithRealControls(
      <SitePageEditor
        body={{ blockId: 'md', markdown: 'Original body', otherBlocks: 0 }}
        collectionType="characters"
        editsBody
        images={[]}
        page={SITE_PAGE}
        section={{ id: 'characters', title: 'Characters' }}
        siteEditorHref={null}
        ws={WS_ONE_ID}
        wsId={WS_ONE_ID}
      />
    );

    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const selector = screen.getByTestId('wiki-space-selector');
    const homeLink = screen.getByRole('link', { name: 'Wiki' });

    // Start deferred Save A, then type B while A is pending.
    fireEvent.change(titleInput, { target: { value: 'Kyrian A' } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(mocks.saveSitePage).toHaveBeenCalledTimes(1));
    fireEvent.change(titleInput, { target: { value: 'Kyrian B' } });

    // Both Wiki home link and space selector stay guarded during pending save.
    expect(fireEvent.click(homeLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(titleInput.value).toBe('Kyrian B');

    fireEvent.change(selector, { target: { value: 'runbooks' } });
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    // Resolving Save A leaves edit B dirty and guarded.
    resolveSaveA();
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));

    fireEvent.change(selector, { target: { value: 'runbooks' } });
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    // Failed save of B keeps real home link guarded until explicit discard.
    mocks.saveSitePage.mockRejectedValueOnce(new Error('network error'));
    fireEvent.click(saveButton);
    await waitFor(() => expect(mocks.saveSitePage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));

    expect(fireEvent.click(homeLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith(`/${WS_ONE_ID}`);
  });
});
