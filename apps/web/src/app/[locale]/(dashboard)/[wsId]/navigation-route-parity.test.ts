// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isNavLinkActive } from '@tuturuuu/ui/custom/nav-link-matching';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WEB_WORKSPACE_ROUTE_SEGMENTS } from '@/lib/auth/multi-account/routes';
import { WorkspaceNavigationLinks } from './navigation';
import {
  type DashboardNavigationLink,
  isDashboardNavigationIconDescriptor,
} from './navigation-icon-descriptor';
import { filterDashboardNavigationLinks } from './navigation-visibility';

const WS_SLUG = 'personal';

const mocks = vi.hoisted(() => ({
  permissions: vi.fn(),
  secrets: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({}),
  createAdminClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  getSecrets: mocks.secrets,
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
  loadTaskBoardGuestSharesForWorkspace: async () => [],
  summarizeTaskBoardGuestShares: () => ({ boardCount: 0 }),
}));

const WS_ROUTE_ROOT = join(
  process.cwd(),
  'src/app/[locale]/(dashboard)/[wsId]'
);

const REGISTERED_ICON_NAMES = new Set<string>(
  [
    ...(readFileSync(join(WS_ROUTE_ROOT, 'navigation-icons.tsx'), 'utf8')
      .match(/const NAVIGATION_ICON_NAMES = \[([\s\S]*?)\] as const;/u)?.[1]
      ?.matchAll(/'([^']+)'/gu) ?? []),
  ].map((match) => match[1]!)
);
REGISTERED_ICON_NAMES.add('Hexagons3');

const DEEP_LINK_SECTIONS = [
  { dir: 'wiki', routeSegment: 'wiki' },
  { dir: 'documents', routeSegment: 'documents' },
  { dir: 'notes', routeSegment: 'notes' },
  { dir: '(dashboard)/personal-journal', routeSegment: 'personal-journal' },
  { dir: 'worlds', routeSegment: 'worlds' },
  { dir: 'edufest-2026', routeSegment: 'edufest-2026' },
] as const;

function scanSectionPages(sectionDir: string): string[] {
  const fullRoot = join(WS_ROUTE_ROOT, sectionDir);
  if (!existsSync(fullRoot)) return [];

  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name === 'page.tsx') {
        found.push(fullPath);
      }
    }
  };

  walk(fullRoot);
  return found.sort();
}

function linkMatchesPathname(
  link: DashboardNavigationLink,
  pathname: string
): boolean {
  return isNavLinkActive(link as unknown as NavLink, pathname);
}

async function loadFullNavigation() {
  mocks.secrets.mockResolvedValue([
    { name: 'ENABLE_WIKI', value: 'true' },
    { name: 'ENABLE_AI', value: 'true' },
    { name: 'ENABLE_LINK_SHORTENER', value: 'true' },
  ]);
  mocks.permissions.mockResolvedValue({ withoutPermission: () => false });

  const raw = await WorkspaceNavigationLinks({
    wsId: ROOT_WORKSPACE_ID,
    personalOrWsId: WS_SLUG,
    isPersonal: true,
    isTuturuuuUser: true,
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'staff@tuturuuu.com',
    },
  });

  return filterDashboardNavigationLinks(raw, {
    currentWsId: ROOT_WORKSPACE_ID,
    prodMode: true,
    userEmail: 'staff@tuturuuu.com',
    workspaceTier: 'PRO',
  }).filter((link): link is DashboardNavigationLink => Boolean(link));
}

afterEach(() => vi.resetAllMocks());

describe('Dashboard navigation route inventory parity', () => {
  it('keeps multi-account deep-link route segments registered while keeping the sidebar minimal', async () => {
    const links = await loadFullNavigation();

    expect(links.map((link) => link.id)).toEqual(['dashboard']);
    for (const link of links) {
      expect(isDashboardNavigationIconDescriptor(link.icon)).toBe(true);
      if (isDashboardNavigationIconDescriptor(link.icon)) {
        expect(REGISTERED_ICON_NAMES.has(link.icon.name)).toBe(true);
      }
    }

    for (const section of DEEP_LINK_SECTIONS) {
      const pageFiles = scanSectionPages(section.dir);
      expect(
        pageFiles.length,
        `expected page.tsx under ${section.dir}`
      ).toBeGreaterThan(0);
      expect(
        WEB_WORKSPACE_ROUTE_SEGMENTS.has(section.routeSegment),
        `missing multi-account route segment: ${section.routeSegment}`
      ).toBe(true);
    }
  });

  it('matches query-bearing dashboard hrefs with the production sidebar matcher', async () => {
    const links = await loadFullNavigation();
    const dashboard = links.find((link) => link.id === 'dashboard');

    expect(dashboard).toBeDefined();
    expect(
      linkMatchesPathname(
        { ...dashboard!, href: `${dashboard!.href}?tab=overview` },
        `/${WS_SLUG}`
      )
    ).toBe(true);
  });

  it('does not falsely match unregistered section paths', async () => {
    const links = await loadFullNavigation();

    for (const unknownPath of [
      `/${WS_SLUG}/slides/deck-1`,
      `/${WS_SLUG}/sheets/budget-2026`,
      `/${WS_SLUG}/unregistered-section`,
    ]) {
      expect(
        links.filter((link) => linkMatchesPathname(link, unknownPath)),
        unknownPath
      ).toEqual([]);
    }
  });
});
