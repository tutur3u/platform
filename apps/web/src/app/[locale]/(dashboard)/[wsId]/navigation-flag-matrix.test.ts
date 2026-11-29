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
  staff: vi.fn(),
  edufest: vi.fn(),
  worlds: vi.fn(),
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
vi.mock('@/lib/product-feedback-staff', () => ({
  getFeedbackStaffIdentity: mocks.staff,
}));
vi.mock('@/lib/edufest-2026/staff-access', () => ({
  resolveEdufestStaffAccess: mocks.edufest,
}));
vi.mock('@/lib/worlds-consolidation-flag', () => ({
  isWorldsConsolidationActive: mocks.worlds,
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
  worldsConsolidation?: boolean;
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
    worldsConsolidation = false,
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
  mocks.worlds.mockResolvedValue(worldsConsolidation);
  mocks.staff.mockResolvedValue(null);
  mocks.edufest.mockResolvedValue({ ok: false, reason: 'not_staff' });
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

function findById(links: DashboardNavigationLink[], id: string) {
  return links.find((link) => link.id === id);
}

function sectionItems(
  links: DashboardNavigationLink[],
  sectionId: 'office' | 'knowledge'
) {
  const laidOut = applySidebarNavigationPreferences(
    links as unknown as NavLink[],
    null,
    { categoryLabels }
  );
  return laidOut.links.filter(
    (link): link is NavLink => link?.sectionId === sectionId
  );
}

afterEach(() => vi.resetAllMocks());

describe('Dashboard navigation flag and permission matrix', () => {
  describe('Wiki (ENABLE_WIKI)', () => {
    it.each<[string, Record<string, string>]>([
      ['missing', {}],
      ['false', { ENABLE_WIKI: 'false' }],
      ['non-boolean truthy string', { ENABLE_WIKI: '1' }],
    ])('hides wiki when ENABLE_WIKI is %s', async (_label, secrets) => {
      expect(
        findById(await loadVisibleNavigation({ secrets }), 'wiki')
      ).toBeUndefined();
    });

    it('shows wiki with aliases and icon when ENABLE_WIKI is true for any workspace member', async () => {
      const links = await loadVisibleNavigation({
        personalOrWsId: 'team-slug',
        secrets: { ENABLE_WIKI: 'true' },
        deniedPermissions: ['manage_documents', 'manage_workspace_settings'],
      });

      expect(findById(links, 'wiki')).toEqual({
        id: 'wiki',
        title: 'wiki.nav_title',
        href: '/team-slug/wiki',
        aliases: ['/team-slug/wiki/*', '/wiki/team-slug/*'],
        appSlug: 'wiki',
        external: false,
        icon: {
          className: 'h-5 w-5',
          kind: 'dashboard-navigation-icon',
          name: 'BookOpenCheck',
        },
        children: [],
        experimental: 'beta',
      });
    });

    it('hides wiki when ENABLE_AI_ONLY is true even if ENABLE_WIKI is true', async () => {
      const links = await loadVisibleNavigation({
        secrets: { ENABLE_WIKI: 'true', ENABLE_AI_ONLY: 'true' },
      });
      expect(findById(links, 'wiki')).toBeUndefined();
    });
  });

  describe('Documents hierarchy', () => {
    it('shows documents with notes and personal journal in a personal workspace', async () => {
      const links = await loadVisibleNavigation({
        personalOrWsId: 'personal',
        isPersonal: true,
      });
      const documents = findById(links, 'documents');

      expect(documents).toMatchObject({
        id: 'documents',
        href: '/personal/documents',
        aliases: [
          '/personal/documents/*',
          '/docs/personal/*',
          '/personal/notes/*',
          '/personal/personal-journal/*',
        ],
        icon: { kind: 'dashboard-navigation-icon', name: 'FileText' },
      });
      expect(documents?.children?.map((child) => child?.href)).toEqual([
        '/personal/documents',
        '/personal/notes',
        '/personal/personal-journal',
      ]);
    });

    it('filters disabled personal-journal out of documents children in team workspaces', async () => {
      const links = await loadVisibleNavigation({
        personalOrWsId: 'team-ws',
        isPersonal: false,
      });
      const documents = findById(links, 'documents');

      expect(documents?.children?.map((child) => child?.href)).toEqual([
        '/team-ws/documents',
        '/team-ws/notes',
      ]);
      expect(
        documents?.children?.some((child) =>
          child?.href?.endsWith('/personal-journal')
        )
      ).toBe(false);
    });

    it.each<[string, MatrixOptions]>([
      ['missing manage_documents', { deniedPermissions: ['manage_documents'] }],
      ['ENABLE_AI_ONLY enabled', { secrets: { ENABLE_AI_ONLY: 'true' } }],
    ])('hides documents when %s', async (_label, options) => {
      expect(
        findById(await loadVisibleNavigation(options), 'documents')
      ).toBeUndefined();
    });
  });

  describe('Worlds AI-only and uniqueness matrix', () => {
    it.each([false, true])(
      'hides admin worlds editor when ENABLE_AI_ONLY is true (consolidation=%s)',
      async (worldsConsolidation) => {
        const links = await loadVisibleNavigation({
          secrets: { ENABLE_AI_ONLY: 'true' },
          worldsConsolidation,
        });
        expect(findById(links, 'worlds')).toBeUndefined();
      }
    );

    it.each([
      { worldsConsolidation: false, admin: false, expectedCount: 0 },
      { worldsConsolidation: false, admin: true, expectedCount: 1 },
      { worldsConsolidation: true, admin: false, expectedCount: 1 },
      { worldsConsolidation: true, admin: true, expectedCount: 1 },
    ])(
      'emits at most one worlds entry (consolidation=$worldsConsolidation, admin=$admin)',
      async ({ worldsConsolidation, admin, expectedCount }) => {
        const links = await loadVisibleNavigation({
          worldsConsolidation,
          deniedPermissions: admin ? [] : ['manage_workspace_settings'],
        });
        expect(links.filter((link) => link.id === 'worlds')).toHaveLength(
          expectedCount
        );
      }
    );
  });

  describe('Office sidebar section', () => {
    it('groups Docs under Office and Wiki under Knowledge Base', async () => {
      const links = await loadVisibleNavigation({
        secrets: { ENABLE_WIKI: 'true' },
      });
      const office = sectionItems(links, 'office');
      const knowledge = sectionItems(links, 'knowledge');
      expect(office.map((item) => item.id)).toEqual(['documents']);
      expect(office[0]?.sectionLabel).toBe('Office');
      expect(knowledge.map((item) => item.id)).toEqual(['wiki']);
      expect(knowledge[0]?.sectionLabel).toBe('Knowledge Base');
    });

    it.each<[string, MatrixOptions, string[]]>([
      [
        'only documents when ENABLE_WIKI is off',
        { secrets: {} },
        ['documents'],
      ],
      [
        'no Office links when manage_documents is denied',
        {
          secrets: { ENABLE_WIKI: 'true' },
          deniedPermissions: ['manage_documents'],
        },
        [],
      ],
      [
        'no office section when ENABLE_AI_ONLY is true',
        { secrets: { ENABLE_WIKI: 'true', ENABLE_AI_ONLY: 'true' } },
        [],
      ],
    ])('renders %s', async (_label, options, expectedIds) => {
      const office = sectionItems(
        await loadVisibleNavigation(options),
        'office'
      );
      expect(office.map((item) => item.id)).toEqual(expectedIds);
    });
  });

  describe('Additional secret-gated entries', () => {
    it.each<[string, Record<string, string>, string[], boolean]>([
      ['missing ENABLE_AI', {}, [], false],
      ['missing ai_lab permission', { ENABLE_AI: 'true' }, ['ai_lab'], false],
      ['ENABLE_AI and ai_lab granted', { ENABLE_AI: 'true' }, [], true],
    ])('ai_lab when %s', async (_label, secrets, deniedPermissions, shown) => {
      const links = await loadVisibleNavigation({
        secrets,
        deniedPermissions,
        workspaceTier: 'PRO',
      });
      expect(Boolean(findById(links, 'ai_lab'))).toBe(shown);
    });

    it.each<[string, string, string, Record<string, string>, boolean]>([
      ['team without secret', WS_ID, 'workspace', {}, false],
      [
        'team with secret',
        WS_ID,
        'workspace',
        { ENABLE_LINK_SHORTENER: 'true' },
        true,
      ],
      ['root without secret', ROOT_WORKSPACE_ID, 'internal', {}, true],
    ])(
      'link_shortener on %s',
      async (_label, wsId, personalOrWsId, secrets, shown) => {
        const links = await loadVisibleNavigation({
          wsId,
          personalOrWsId,
          secrets,
        });
        expect(Boolean(findById(links, 'link_shortener'))).toBe(shown);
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
          worldsConsolidation: true,
        },
      ],
      [
        'non-member without guest shares',
        {
          member: false,
          guestBoardCount: 0,
          secrets: { ENABLE_WIKI: 'true' },
          worldsConsolidation: true,
        },
      ],
    ])('rejects %s', async (_label, options) => {
      await expect(loadRawNavigation(options)).rejects.toThrow('not_found');
    });

    it('exposes only tasks to a task-board guest, hiding wiki, worlds, documents, and staff entries', async () => {
      const links = await loadVisibleNavigation({
        member: false,
        guestBoardCount: 2,
        email: 'staff@tuturuuu.com',
        secrets: {
          ENABLE_WIKI: 'true',
          ENABLE_AI: 'true',
          ENABLE_LINK_SHORTENER: 'true',
        },
        worldsConsolidation: true,
      });

      expect(links.map((link) => link.id)).toEqual(['tasks']);
    });
  });
});
