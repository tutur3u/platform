// @vitest-environment node
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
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

const categoryLabels = {
  ai: 'AI',
  communication: 'Communication',
  files_content: 'Files & Content',
  knowledge: 'Knowledge Base',
  office: 'Office',
  operations: 'Operations',
  overview: 'Overview',
  productivity: 'Productivity',
  utilities: 'Utilities',
};

type MatrixOptions = {
  wsId?: string;
  personalOrWsId?: string;
  isPersonal?: boolean;
  email?: string;
  secrets?: Record<string, string> | null;
  deniedPermissions?: string[];
  member?: boolean;
  guestBoardCount?: number;
  workspaceTier?: 'FREE' | 'PLUS' | 'PRO';
  user?: { id: string; email?: string } | null;
};

async function loadRawNavigation(options: MatrixOptions = {}) {
  const {
    wsId = WS_ID,
    personalOrWsId = 'workspace',
    isPersonal = false,
    email = 'member@example.test',
    secrets = {},
    deniedPermissions = [],
    member = true,
    guestBoardCount = 0,
    user = { id: USER_ID, email },
  } = options;

  mocks.secrets.mockResolvedValue(
    secrets === null
      ? null
      : Object.entries(secrets).map(([name, value]) => ({ name, value }))
  );
  mocks.getSecret.mockImplementation(
    (name: string, rows: { name: string; value: string }[]) =>
      rows.find((entry) => entry.name === name)
  );
  mocks.permissions.mockResolvedValue(
    member
      ? { withoutPermission: (p: string) => deniedPermissions.includes(p) }
      : null
  );
  mocks.guestShares.mockResolvedValue([]);
  mocks.guestSummary.mockReturnValue({ boardCount: guestBoardCount });
  mocks.sessionUser.mockResolvedValue({ user });

  return WorkspaceNavigationLinks({
    wsId,
    personalOrWsId,
    isPersonal,
    isTuturuuuUser: email.endsWith('@tuturuuu.com'),
    user,
  });
}

async function loadVisibleNavigation(options: MatrixOptions = {}) {
  const raw = await loadRawNavigation(options);
  return filterDashboardNavigationLinks(raw, {
    currentWsId: options.wsId ?? WS_ID,
    prodMode: true,
    userEmail: options.email ?? 'member@example.test',
    workspaceTier: options.workspaceTier ?? 'FREE',
  }).filter((link): link is DashboardNavigationLink => Boolean(link));
}

afterEach(() => vi.resetAllMocks());

describe('Dashboard navigation flag and permission matrix', () => {
  describe('Minimal workspace sidebar', () => {
    it.each<[string, MatrixOptions]>([
      ['default member workspace', {}],
      [
        'personal workspace with all app flags on',
        {
          personalOrWsId: 'personal',
          isPersonal: true,
          secrets: {
            ENABLE_WIKI: 'true',
            ENABLE_AI: 'true',
            ENABLE_SLIDES: 'true',
            ENABLE_SHEETS: 'true',
            ENABLE_LINK_SHORTENER: 'true',
            research_app: 'true',
          },
          workspaceTier: 'PRO',
        },
      ],
      [
        'root workspace with staff email',
        {
          wsId: ROOT_WORKSPACE_ID,
          personalOrWsId: 'internal',
          email: 'staff@tuturuuu.com',
          secrets: { ENABLE_WIKI: 'true', ENABLE_AI: 'true' },
          workspaceTier: 'PRO',
        },
      ],
      [
        'AI-only workspace with restricted permissions',
        {
          secrets: { ENABLE_AI_ONLY: 'true' },
          deniedPermissions: ['manage_documents', 'manage_workspace_settings'],
        },
      ],
    ])(
      'keeps the sidebar minimal (Dashboard and Mira only) for %s',
      async (_label, options) => {
        const links = await loadVisibleNavigation(options);
        expect(links.map((link) => link.id)).toEqual(
          options.isPersonal ? ['dashboard'] : ['dashboard', 'mira']
        );

        const laidOut = applySidebarNavigationPreferences(
          links as unknown as NavLink[],
          null,
          { categoryLabels }
        );
        expect(
          laidOut.links.every((link) => link?.sectionId === 'overview')
        ).toBe(true);
        expect(
          laidOut.links.every((link) => link?.sectionLabel === undefined)
        ).toBe(true);
      }
    );
  });

  describe('Non-member and guest isolation', () => {
    it.each<[string, MatrixOptions]>([
      ['missing secrets', { secrets: null }],
      [
        'unauthenticated caller',
        {
          member: false,
          user: null,
          secrets: { ENABLE_WIKI: 'true' },
        },
      ],
      [
        'non-member without guest shares',
        {
          member: false,
          guestBoardCount: 0,
          secrets: { ENABLE_WIKI: 'true' },
        },
      ],
    ])('rejects %s', async (_label, options) => {
      await expect(loadRawNavigation(options)).rejects.toThrow('not_found');
    });

    it('exposes only tasks to a task-board guest, hiding dashboard and mira', async () => {
      const links = await loadVisibleNavigation({
        member: false,
        guestBoardCount: 2,
        email: 'staff@tuturuuu.com',
        secrets: {
          ENABLE_WIKI: 'true',
          ENABLE_AI: 'true',
          ENABLE_LINK_SHORTENER: 'true',
        },
      });

      expect(links.map((link) => link.id)).toEqual(['tasks']);
    });
  });
});
