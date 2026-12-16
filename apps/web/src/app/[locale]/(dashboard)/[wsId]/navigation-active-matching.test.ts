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

const WS_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '11111111-1111-4111-8111-111111111111';

const state = vi.hoisted(() => ({
  pathname: '/workspace',
  permissions: vi.fn(),
  secrets: vi.fn(),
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
}: {
  personalOrWsId?: string;
  isPersonal?: boolean;
} = {}) {
  state.secrets.mockResolvedValue([]);
  state.permissions.mockResolvedValue({
    withoutPermission: () => false,
  });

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
  it('highlights only Dashboard on team workspace home and leaves Mira inactive', async () => {
    const links = await buildLinks({
      personalOrWsId: 'workspace',
      isPersonal: false,
    });

    renderLinks(links, '/workspace');

    expect(isRenderedActive('common.dashboard')).toBe(true);
    expect(isRenderedActive('command_launcher.app_names.rewise')).toBe(false);
  });

  it('renders only Dashboard on personal workspace home without a duplicate Mira link', async () => {
    const links = await buildLinks({
      personalOrWsId: 'personal',
      isPersonal: true,
    });

    renderLinks(links, '/personal');

    expect(isRenderedActive('common.dashboard')).toBe(true);
    expect(
      screen.queryByRole('link', { name: 'command_launcher.app_names.rewise' })
    ).toBeNull();
  });

  it('highlights Mira on team workspace Mira deep routes', async () => {
    const links = await buildLinks({
      personalOrWsId: 'workspace',
      isPersonal: false,
    });

    renderLinks(links, '/workspace/mira');

    expect(isRenderedActive('common.dashboard')).toBe(false);
    expect(isRenderedActive('command_launcher.app_names.rewise')).toBe(true);
  });

  it.each([
    '/workspace/wiki',
    '/workspace/documents/doc-42',
    '/workspace/worlds',
    '/personal/documents/doc-42',
    '/personal/notes/note-7',
  ])(
    'does not falsely highlight Dashboard or Mira on deep workspace path %s',
    async (pathname) => {
      const isPersonal = pathname.startsWith('/personal');
      const links = await buildLinks({
        personalOrWsId: isPersonal ? 'personal' : 'workspace',
        isPersonal,
      });

      renderLinks(links, pathname);

      expect(isRenderedActive('common.dashboard')).toBe(false);
      if (isPersonal) {
        expect(
          screen.queryByRole('link', {
            name: 'command_launcher.app_names.rewise',
          })
        ).toBeNull();
      } else {
        expect(isRenderedActive('command_launcher.app_names.rewise')).toBe(
          false
        );
      }
    }
  );
});
