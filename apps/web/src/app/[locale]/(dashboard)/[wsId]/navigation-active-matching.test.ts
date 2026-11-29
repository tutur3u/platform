// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { NavLink as NavLinkType } from '@tuturuuu/ui/custom/navigation';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NavLink } from './nav-link';
import { WorkspaceNavigationLinks } from './navigation';
import type { DashboardNavigationLink } from './navigation-icon-descriptor';
import { filterDashboardNavigationLinks } from './navigation-visibility';
import { applySidebarNavigationPreferences } from './sidebar-navigation-preferences';

const WS_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '11111111-1111-4111-8111-111111111111';

const state = vi.hoisted(() => ({
  pathname: '/workspace',
  permissions: vi.fn(),
  secrets: vi.fn(),
  getSecret: vi.fn(),
  staff: vi.fn(),
  edufest: vi.fn(),
  worlds: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ prefetch: vi.fn() }),
  notFound: () => {
    throw new Error('not_found');
  },
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getWorkspaceConfigIdList: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({}),
  createAdminClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: state.permissions,
  getSecrets: state.secrets,
  getSecret: state.getSecret,
}));
vi.mock('@/lib/product-feedback-staff', () => ({
  getFeedbackStaffIdentity: state.staff,
}));
vi.mock('@/lib/edufest-2026/staff-access', () => ({
  resolveEdufestStaffAccess: state.edufest,
}));
vi.mock('@/lib/worlds-consolidation-flag', () => ({
  isWorldsConsolidationActive: state.worlds,
}));
vi.mock('@tuturuuu/tasks-api/server/board-access', () => ({
  loadTaskBoardGuestSharesForWorkspace: async () => [],
  summarizeTaskBoardGuestShares: () => ({ boardCount: 0 }),
}));

function toRenderableNavLink(link: DashboardNavigationLink): NavLinkType {
  return {
    ...link,
    icon: undefined,
    children: link.children?.map((child) =>
      child ? toRenderableNavLink(child) : null
    ),
    preferenceArchivedItems:
      link.preferenceArchivedItems?.map(toRenderableNavLink),
  };
}

async function buildLinks({
  personalOrWsId = 'workspace',
  isPersonal = false,
  worldsConsolidation = false,
  admin = true,
}: {
  personalOrWsId?: string;
  isPersonal?: boolean;
  worldsConsolidation?: boolean;
  admin?: boolean;
} = {}) {
  const secretRows = [{ name: 'ENABLE_WIKI', value: 'true' }];

  state.secrets.mockResolvedValue(secretRows);
  state.getSecret.mockImplementation(
    (name: string, rows: { name: string; value: string }[]) =>
      rows.find((entry) => entry.name === name)
  );
  state.permissions.mockResolvedValue({
    withoutPermission: (permission: string) =>
      !admin && permission === 'manage_workspace_settings',
  });
  state.staff.mockResolvedValue(null);
  state.edufest.mockResolvedValue({ ok: false, reason: 'not_staff' });
  state.worlds.mockResolvedValue(worldsConsolidation);

  const raw = await WorkspaceNavigationLinks({
    wsId: WS_ID,
    personalOrWsId,
    isPersonal,
    isTuturuuuUser: false,
    user: { id: USER_ID, email: 'member@example.test' },
  });

  return filterDashboardNavigationLinks(raw, {
    currentWsId: WS_ID,
    prodMode: true,
    userEmail: 'member@example.test',
    workspaceTier: 'FREE',
  })
    .filter((link): link is DashboardNavigationLink => Boolean(link))
    .map(toRenderableNavLink);
}

function renderLinks(links: NavLinkType[], pathname: string) {
  state.pathname = pathname;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(
        'nav',
        null,
        links.map((link) =>
          createElement(NavLink, {
            key: link.id ?? link.href ?? link.title,
            wsId: WS_ID,
            link,
            isCollapsed: false,
            onClick: vi.fn(),
            onSubMenuClick: vi.fn(),
          })
        )
      )
    )
  );
}

function isRenderedActive(title: string) {
  return screen
    .getByRole('link', { name: title })
    .classList.contains('bg-accent');
}

afterEach(() => vi.resetAllMocks());

describe('Dashboard navigation active-item matching', () => {
  it.each([
    '/workspace/wiki',
    '/workspace/wiki/engineering',
    '/workspace/wiki/engineering/runbooks/deploy/checklist',
  ])('highlights only wiki for %s', async (pathname) => {
    const links = await buildLinks();
    const subset = links.filter((link) =>
      ['dashboard', 'documents', 'wiki', 'worlds'].includes(link.id ?? '')
    );

    renderLinks(subset, pathname);

    expect(isRenderedActive('wiki.nav_title')).toBe(true);
    expect(isRenderedActive('common.dashboard')).toBe(false);
    expect(isRenderedActive('command_launcher.app_names.documents')).toBe(
      false
    );
    expect(isRenderedActive('worlds.editor.title')).toBe(false);
  });

  it('does not highlight wiki on sibling prefix paths', async () => {
    const links = await buildLinks();
    const wiki = links.find((link) => link.id === 'wiki')!;

    renderLinks([wiki], '/workspace/wikipedia');

    expect(isRenderedActive('wiki.nav_title')).toBe(false);
  });

  it.each([
    {
      pathname: '/personal/documents/doc-42',
      activeChild: 'command_launcher.app_names.documents',
    },
    {
      pathname: '/personal/notes/note-7',
      activeChild: 'sidebar_tabs.notes',
    },
    {
      pathname: '/personal/personal-journal/2026-11-29',
      activeChild: 'personal_journal.title',
    },
  ])(
    'highlights documents parent and matching child for $pathname',
    async ({ pathname, activeChild }) => {
      const links = await buildLinks({
        personalOrWsId: 'personal',
        isPersonal: true,
      });
      const documents = links.find((link) => link.id === 'documents')!;
      const wiki = links.find((link) => link.id === 'wiki')!;

      renderLinks([documents, wiki], pathname);
      expect(isRenderedActive('command_launcher.app_names.documents')).toBe(
        true
      );
      expect(isRenderedActive('wiki.nav_title')).toBe(false);

      const children = (documents.children ?? []).filter(
        (child): child is NavLinkType => Boolean(child)
      );
      renderLinks(children, pathname);

      for (const child of children) {
        const matches = screen
          .getAllByRole('link', { name: child.title })
          .at(-1)!
          .classList.contains('bg-accent');
        expect(matches, child.title).toBe(child.title === activeChild);
      }
    }
  );

  it('matches admin worlds editor on slug and UUID alias, and never activates external explore', async () => {
    const adminLinks = await buildLinks({ admin: true });
    const editor = adminLinks.find((link) => link.id === 'worlds')!;

    renderLinks([editor], '/workspace/worlds');
    expect(isRenderedActive('worlds.editor.title')).toBe(true);

    const aliasRender = renderLinks([editor], `/${WS_ID}/worlds`);
    expect(
      aliasRender.container.querySelector('a')?.classList.contains('bg-accent')
    ).toBe(true);

    const subrouteRender = renderLinks([editor], '/workspace/worlds/draft-1');
    expect(
      subrouteRender.container
        .querySelector('a')
        ?.classList.contains('bg-accent')
    ).toBe(false);

    const memberLinks = await buildLinks({
      admin: false,
      worldsConsolidation: true,
    });
    const explore = memberLinks.find((link) => link.id === 'worlds')!;
    const exploreRender = renderLinks([explore], '/workspace/worlds');
    expect(
      exploreRender.container
        .querySelector('a')
        ?.classList.contains('bg-accent')
    ).toBe(false);
  });

  it('reveals archived wiki and documents entries when visiting deep nested routes', async () => {
    const links = await buildLinks({
      personalOrWsId: 'personal',
      isPersonal: true,
    });

    const deepWiki = applySidebarNavigationPreferences(
      links,
      { hidden: ['wiki'] },
      { pathname: '/personal/wiki/eng/guides/runbook' }
    );
    expect(deepWiki.links.find((link) => link?.id === 'wiki')).toMatchObject({
      id: 'wiki',
      preferenceHiddenActive: true,
    });

    const siblingWiki = applySidebarNavigationPreferences(
      links,
      { hidden: ['wiki'] },
      { pathname: '/personal/wikipedia' }
    );
    expect(
      siblingWiki.links.find((link) => link?.id === 'wiki')
    ).toBeUndefined();

    const deepDoc = applySidebarNavigationPreferences(
      links,
      { hidden: ['documents'] },
      { pathname: '/personal/documents/doc-42' }
    );
    expect(
      deepDoc.links.find((link) => link?.id === 'documents')
    ).toMatchObject({
      id: 'documents',
      preferenceHiddenActive: true,
    });
  });
});
