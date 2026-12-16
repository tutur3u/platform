// @vitest-environment node
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { isNavLinkActive } from '@tuturuuu/ui/custom/nav-link-matching';
import {
  getSidebarCategory,
  getSidebarCategoryLabels,
} from '@tuturuuu/ui/custom/sidebar-categories';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceNavigationLinks } from './navigation';
import type { DashboardNavigationLink } from './navigation-icon-descriptor';
import { filterDashboardNavigationLinks } from './navigation-visibility';
import { applySidebarNavigationPreferences } from './sidebar-navigation-preferences';

const WS_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '11111111-1111-4111-8111-111111111111';

const mocks = vi.hoisted(() => ({
  permissions: vi.fn(),
  secrets: vi.fn(),
  getSecret: vi.fn(),
  guestShares: vi.fn(),
  guestSummary: vi.fn(),
  sessionUser: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({}),
  createAdminClient: async () => ({}),
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.sessionUser,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  getSecrets: mocks.secrets,
  getSecret: mocks.getSecret,
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not_found');
  },
}));
vi.mock('@tuturuuu/tasks-api/server/board-access', () => ({
  loadTaskBoardGuestSharesForWorkspace: mocks.guestShares,
  summarizeTaskBoardGuestShares: mocks.guestSummary,
}));

function setupMember({
  secrets = [
    { name: 'ENABLE_WIKI', value: 'true' },
    { name: 'ENABLE_SLIDES', value: 'true' },
    { name: 'ENABLE_SHEETS', value: 'true' },
    { name: 'ENABLE_AI', value: 'true' },
    { name: 'ENABLE_LINK_SHORTENER', value: 'true' },
    { name: 'research_app', value: 'true' },
  ],
}: {
  secrets?: Array<{ name: string; value: string }>;
} = {}) {
  mocks.secrets.mockResolvedValue(secrets);
  mocks.getSecret.mockImplementation(
    (name: string, rows: Array<{ name: string; value: string }>) =>
      rows.find((entry) => entry.name === name)
  );
  mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
  mocks.guestShares.mockResolvedValue([]);
  mocks.guestSummary.mockReturnValue({ boardCount: 0 });
  mocks.sessionUser.mockResolvedValue({
    user: { id: USER_ID, email: 'staff@tuturuuu.com' },
  });
}

afterEach(() => vi.resetAllMocks());

describe('Minimal main web dashboard sidebar', () => {
  it('returns only Dashboard and Mira with no per-app sections for workspace members', async () => {
    setupMember();
    const raw = await WorkspaceNavigationLinks({
      wsId: ROOT_WORKSPACE_ID,
      personalOrWsId: 'internal',
      isPersonal: false,
      isTuturuuuUser: true,
      user: { id: USER_ID, email: 'staff@tuturuuu.com' },
    });

    const visible = filterDashboardNavigationLinks(raw, {
      currentWsId: ROOT_WORKSPACE_ID,
      prodMode: true,
      userEmail: 'staff@tuturuuu.com',
      workspaceTier: 'PRO',
    }).filter((link): link is DashboardNavigationLink => Boolean(link));

    expect(visible.map((link) => link.id)).toEqual(['dashboard', 'mira']);
    expect(visible[0]).toMatchObject({
      id: 'dashboard',
      href: '/internal',
      matchExact: true,
      preferenceLocked: true,
      preferencePlacement: 'root',
    });
    expect(visible[1]).toMatchObject({
      id: 'mira',
      title: 'command_launcher.app_names.rewise',
      href: '/personal',
      matchExact: true,
      preferenceLocked: true,
      preferencePlacement: 'root',
      icon: {
        kind: 'dashboard-navigation-icon',
        name: 'Sparkles',
      },
    });

    for (const removedId of [
      'tasks',
      'calendar',
      'time_tracker',
      'forms',
      'documents',
      'slides',
      'sheets',
      'wiki',
      'mail',
      'chat',
      'meet',
      'contacts',
      'finance',
      'inventory',
      'drive',
      'whiteboards',
      'mind',
      'hive',
      'ai_lab',
      'qr_generator',
      'link_shortener',
      'research',
      'worlds',
      'edufest-2026',
      'product-feedback',
      'chat-reports',
    ]) {
      expect(visible.find((link) => link.id === removedId)).toBeUndefined();
    }
  });

  it('places both Dashboard and Mira in the header-less overview section', async () => {
    expect(getSidebarCategory('dashboard')).toBe('overview');
    expect(getSidebarCategory('mira')).toBe('overview');

    setupMember();
    const raw = await WorkspaceNavigationLinks({
      wsId: WS_ID,
      personalOrWsId: 'team-ws',
      isPersonal: false,
      isTuturuuuUser: false,
      user: { id: USER_ID, email: 'member@example.test' },
    });

    const laidOut = applySidebarNavigationPreferences(
      raw as unknown as NavLink[],
      null,
      {
        categoryLabels: getSidebarCategoryLabels((id) => id),
      }
    );

    expect(laidOut.links.map((link) => link?.id)).toEqual([
      'dashboard',
      'mira',
    ]);
    for (const link of laidOut.links) {
      expect(link?.sectionId).toBe('overview');
      expect(link?.sectionLabel).toBeUndefined();
      expect(link?.sectionCollapsible).toBe(false);
    }
  });

  it('avoids duplicating Mira alongside Dashboard on the personal workspace home', async () => {
    setupMember();
    const raw = await WorkspaceNavigationLinks({
      wsId: WS_ID,
      personalOrWsId: 'personal',
      isPersonal: true,
      user: { id: USER_ID, email: 'member@example.test' },
    });

    expect(raw.map((link) => link.id)).toEqual(['dashboard']);
    const dashboard = raw.find((link) => link.id === 'dashboard') as NavLink;

    expect(isNavLinkActive(dashboard, '/personal')).toBe(true);
    expect(isNavLinkActive(dashboard, '/personal/documents/doc-1')).toBe(false);
  });

  it('keeps Mira navigable from team workspaces without marking it active on team home', async () => {
    setupMember();
    const raw = await WorkspaceNavigationLinks({
      wsId: WS_ID,
      personalOrWsId: 'team-ws',
      isPersonal: false,
      isTuturuuuUser: false,
      user: { id: USER_ID, email: 'member@example.test' },
    });

    const dashboard = raw.find((link) => link.id === 'dashboard') as NavLink;
    const mira = raw.find((link) => link.id === 'mira') as NavLink;

    expect(isNavLinkActive(dashboard, '/team-ws')).toBe(true);
    expect(isNavLinkActive(mira, '/team-ws')).toBe(false);
    expect(mira.href).toBe('/personal');
  });
});
