// @vitest-environment node
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { SIDEBAR_CATEGORIES } from '@tuturuuu/ui/custom/sidebar-categories';
import { afterEach, describe, expect, it, vi } from 'vitest';
import enMessages from '../../../../../messages/en.json';
import viMessages from '../../../../../messages/vi.json';
import { buildCommandActions } from '@/components/command/utils/command-actions';
import { flattenNavigation } from '@/components/command/utils/use-navigation-data';
import { WorkspaceNavigationLinks } from './navigation';
import {
  type DashboardNavigationLink,
  isDashboardNavigationIconDescriptor,
} from './navigation-icon-descriptor';
import { filterDashboardNavigationLinks } from './navigation-visibility';

const wsId = '33333333-3333-4333-8333-333333333333';
const personalOrWsId = 'workspace';

const mocks = vi.hoisted(() => ({
  permissions: vi.fn(),
  from: vi.fn(),
  staff: vi.fn(),
  edufest: vi.fn(),
  worlds: vi.fn(),
  getSecret: vi.fn(),
  guestShares: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({ from: mocks.from }),
  createAdminClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  getSecrets: async () => [],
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
  summarizeTaskBoardGuestShares: (shares: unknown[]) => ({
    boardCount: shares.length,
  }),
}));

const user = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'member@example.com',
};

afterEach(() => vi.resetAllMocks());

function toNavLink(link: DashboardNavigationLink): NavLink {
  const { icon, children, preferenceArchivedItems, ...rest } = link;
  return {
    ...rest,
    ...(icon !== undefined &&
      !isDashboardNavigationIconDescriptor(icon) && { icon }),
    ...(children && {
      children: children.map((child) => (child ? toNavLink(child) : null)),
    }),
    ...(preferenceArchivedItems && {
      preferenceArchivedItems: preferenceArchivedItems.map(toNavLink),
    }),
  };
}

function findLink(links: DashboardNavigationLink[], id: string) {
  return links.find((link) => link.id === id);
}

async function loadNavigation({
  secrets = {},
  slug = personalOrWsId,
  isPersonal = false,
  workspaceMember = true,
  guestBoardCount = 0,
}: {
  secrets?: Record<string, string>;
  slug?: string;
  isPersonal?: boolean;
  workspaceMember?: boolean;
  guestBoardCount?: number;
} = {}) {
  mocks.permissions.mockResolvedValue(
    workspaceMember ? { withoutPermission: () => false } : null
  );
  mocks.getSecret.mockImplementation((name: string) =>
    name in secrets ? { value: secrets[name] } : undefined
  );
  mocks.worlds.mockResolvedValue(false);
  mocks.guestShares.mockResolvedValue(
    Array.from({ length: guestBoardCount }, (_, index) => ({ id: `${index}` }))
  );
  return WorkspaceNavigationLinks({
    wsId,
    personalOrWsId: slug,
    isPersonal,
    isTuturuuuUser: false,
    user,
  });
}

describe('Office navigation entries (Slides and Sheets)', () => {
  it('omits slides and sheets when neither feature flag is true', async () => {
    const offByAbsence = await loadNavigation();
    expect(findLink(offByAbsence, 'slides')).toBeUndefined();
    expect(findLink(offByAbsence, 'sheets')).toBeUndefined();

    const offByValue = await loadNavigation({
      secrets: { ENABLE_SLIDES: 'false', ENABLE_SHEETS: 'false' },
    });
    expect(findLink(offByValue, 'slides')).toBeUndefined();
    expect(findLink(offByValue, 'sheets')).toBeUndefined();
  });

  it('registers slides independently when only ENABLE_SLIDES is true', async () => {
    const links = await loadNavigation({
      secrets: { ENABLE_SLIDES: 'true' },
    });

    expect(findLink(links, 'slides')).toEqual({
      id: 'slides',
      title: 'office-workspace.slides.title',
      href: `/${personalOrWsId}/office/slides`,
      aliases: [
        `/${personalOrWsId}/office/slides/*`,
        `/slides/${personalOrWsId}/*`,
      ],
      appSlug: 'slides',
      external: false,
      icon: {
        kind: 'dashboard-navigation-icon',
        name: 'ScreenShare',
        className: 'h-5 w-5',
      },
      children: [],
      experimental: 'beta',
    });
    expect(findLink(links, 'sheets')).toBeUndefined();
  });

  it('registers sheets independently when only ENABLE_SHEETS is true', async () => {
    const links = await loadNavigation({
      secrets: { ENABLE_SHEETS: 'true' },
    });

    expect(findLink(links, 'sheets')).toEqual({
      id: 'sheets',
      title: 'office-workspace.sheet.title',
      href: `/${personalOrWsId}/office/sheets`,
      aliases: [
        `/${personalOrWsId}/office/sheets/*`,
        `/sheets/${personalOrWsId}/*`,
      ],
      appSlug: 'sheets',
      external: false,
      icon: {
        kind: 'dashboard-navigation-icon',
        name: 'LayoutList',
        className: 'h-5 w-5',
      },
      children: [],
      experimental: 'beta',
    });
    expect(findLink(links, 'slides')).toBeUndefined();
  });

  it('uses personalOrWsId for personal workspace routes and hides both under ENABLE_AI_ONLY', async () => {
    const personal = await loadNavigation({
      slug: 'personal',
      isPersonal: true,
      secrets: { ENABLE_SLIDES: 'true', ENABLE_SHEETS: 'true' },
    });
    expect(findLink(personal, 'slides')).toMatchObject({
      href: '/personal/office/slides',
      aliases: ['/personal/office/slides/*', '/slides/personal/*'],
    });
    expect(findLink(personal, 'sheets')).toMatchObject({
      href: '/personal/office/sheets',
      aliases: ['/personal/office/sheets/*', '/sheets/personal/*'],
    });

    const aiOnly = await loadNavigation({
      secrets: {
        ENABLE_AI_ONLY: 'true',
        ENABLE_SLIDES: 'true',
        ENABLE_SHEETS: 'true',
      },
    });
    expect(findLink(aiOnly, 'slides')).toBeUndefined();
    expect(findLink(aiOnly, 'sheets')).toBeUndefined();
  });

  it('omits Office links for task-board guest viewers without workspace permissions', async () => {
    const guestLinks = await loadNavigation({
      workspaceMember: false,
      guestBoardCount: 1,
      secrets: { ENABLE_SLIDES: 'true', ENABLE_SHEETS: 'true' },
    });
    expect(guestLinks.map((link) => link.id)).toEqual(['tasks']);
    expect(findLink(guestLinks, 'slides')).toBeUndefined();
    expect(findLink(guestLinks, 'sheets')).toBeUndefined();
  });

  it('places slides and sheets in the office sidebar category, keeps them visible in production, and has en/vi titles', async () => {
    const officeCategory = SIDEBAR_CATEGORIES.find(
      (category) => category.id === 'office'
    );
    expect(officeCategory?.itemIds).toEqual(['documents', 'slides', 'sheets']);

    const links = await loadNavigation({
      secrets: { ENABLE_SLIDES: 'true', ENABLE_SHEETS: 'true' },
    });
    const visible = filterDashboardNavigationLinks(links, {
      currentWsId: wsId,
      prodMode: true,
      userEmail: user.email,
      workspaceTier: 'FREE',
    }).map((link) => (link ? toNavLink(link) : null));
    const targetHrefs = buildCommandActions(flattenNavigation(visible)).map(
      (action) => action.targetHref
    );
    expect(targetHrefs).toContain(`/${personalOrWsId}/office/slides`);
    expect(targetHrefs).toContain(`/${personalOrWsId}/office/sheets`);

    expect(
      enMessages['office-workspace'].slides.title.trim().length
    ).toBeGreaterThan(0);
    expect(
      enMessages['office-workspace'].sheet.title.trim().length
    ).toBeGreaterThan(0);
    expect(
      viMessages['office-workspace'].slides.title.trim().length
    ).toBeGreaterThan(0);
    expect(
      viMessages['office-workspace'].sheet.title.trim().length
    ).toBeGreaterThan(0);
  });
});
