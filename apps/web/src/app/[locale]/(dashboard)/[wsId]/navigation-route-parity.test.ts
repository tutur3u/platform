// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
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
  getSecret: vi.fn(),
  staff: vi.fn(),
  edufest: vi.fn(),
  worlds: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({}),
  createAdminClient: async () => ({}),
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

const REQUIRED_SECTIONS = [
  { dir: 'wiki', expectedNavId: 'wiki', routeSegment: 'wiki' },
  { dir: 'documents', expectedNavId: 'documents', routeSegment: 'documents' },
  { dir: 'notes', expectedNavId: 'documents', routeSegment: 'notes' },
  {
    dir: '(dashboard)/personal-journal',
    expectedNavId: 'documents',
    routeSegment: 'personal-journal',
  },
  { dir: 'worlds', expectedNavId: 'worlds', routeSegment: 'worlds' },
  {
    dir: 'edufest-2026',
    expectedNavId: 'edufest-2026',
    routeSegment: 'edufest-2026',
  },
] as const;

const OPTIONAL_SECTIONS = [
  { dir: 'slides', routeSegment: 'slides' },
  { dir: 'sheets', routeSegment: 'sheets' },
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

function pageFileToSamplePaths(pageFilePath: string): string[] {
  const relDir = relative(WS_ROUTE_ROOT, pageFilePath)
    .replace(/\\/gu, '/')
    .replace(/(?:^|\/)page\.tsx$/u, '');
  const segments = relDir
    .split('/')
    .filter((segment) => Boolean(segment) && !/^\(.*\)$/u.test(segment));

  const variants: string[][] = [[]];

  for (const segment of segments) {
    if (/^\[\[\.\.\..+\]\]$/u.test(segment)) {
      const withoutOptional = variants.map((prefix) => [...prefix]);
      const withOptional = variants.map((prefix) => [
        ...prefix,
        'sample-a',
        'sample-b',
      ]);
      variants.splice(0, variants.length, ...withoutOptional, ...withOptional);
    } else if (/^\[\.\.\..+\]$/u.test(segment)) {
      for (const variant of variants) {
        variant.push('guides', 'getting-started');
      }
    } else if (/^\[.+\]$/u.test(segment)) {
      const paramName = segment.slice(1, -1);
      for (const variant of variants) {
        variant.push(`sample-${paramName}`);
      }
    } else {
      for (const variant of variants) {
        variant.push(segment);
      }
    }
  }

  return variants.map((parts) => `/${WS_SLUG}/${parts.join('/')}`);
}

function matchesTarget(
  pathname: string,
  target: string,
  matchExact = false
): boolean {
  if (target.endsWith('/*')) {
    const prefix = target.slice(0, -2).replace(/\/+$/u, '') || '/';
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
  }

  if (matchExact) return pathname === target;
  return pathname === target || pathname.startsWith(`${target}/`);
}

function linkMatchesPathname(
  link: DashboardNavigationLink,
  pathname: string
): boolean {
  if (link.external) return false;

  const targets = [link.href, ...(link.aliases ?? [])].filter(
    (target): target is string =>
      typeof target === 'string' &&
      target.length > 0 &&
      !/^https?:\/\//iu.test(target)
  );
  if (
    targets.some((target) => matchesTarget(pathname, target, link.matchExact))
  ) {
    return true;
  }

  return (
    link.children?.some(
      (child) => Boolean(child) && linkMatchesPathname(child!, pathname)
    ) ?? false
  );
}

async function loadFullNavigation() {
  const secretRows = [
    { name: 'ENABLE_WIKI', value: 'true' },
    { name: 'ENABLE_AI', value: 'true' },
    { name: 'ENABLE_LINK_SHORTENER', value: 'true' },
  ];

  mocks.secrets.mockResolvedValue(secretRows);
  mocks.getSecret.mockImplementation(
    (name: string, rows: { name: string; value: string }[]) =>
      rows.find((entry) => entry.name === name)
  );
  mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
  mocks.staff.mockResolvedValue('11111111-1111-4111-8111-111111111111');
  mocks.edufest.mockResolvedValue({
    ok: true,
    userId: '11111111-1111-4111-8111-111111111111',
  });
  mocks.worlds.mockResolvedValue(false);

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
  it('resolves every page.tsx in audited sections to its navigation entry, registered icon, and route segment', async () => {
    const links = await loadFullNavigation();

    for (const section of REQUIRED_SECTIONS) {
      const pageFiles = scanSectionPages(section.dir);
      expect(
        pageFiles.length,
        `expected page.tsx under ${section.dir}`
      ).toBeGreaterThan(0);
      expect(
        WEB_WORKSPACE_ROUTE_SEGMENTS.has(section.routeSegment),
        `missing multi-account route segment: ${section.routeSegment}`
      ).toBe(true);

      for (const pageFile of pageFiles) {
        const samplePaths = pageFileToSamplePaths(pageFile);
        for (const samplePath of samplePaths) {
          const matches = links.filter((link) =>
            linkMatchesPathname(link, samplePath)
          );
          expect(
            matches.map((link) => link.id),
            `${relative(WS_ROUTE_ROOT, pageFile)} (${samplePath})`
          ).toEqual([section.expectedNavId]);

          const matched = matches[0]!;
          expect(isDashboardNavigationIconDescriptor(matched.icon)).toBe(true);
          if (isDashboardNavigationIconDescriptor(matched.icon)) {
            expect(REGISTERED_ICON_NAMES.has(matched.icon.name)).toBe(true);
          }
        }
      }
    }
  });

  it('requires navigation coverage for any slides or sheets routes once added to the filesystem', async () => {
    const links = await loadFullNavigation();

    for (const section of OPTIONAL_SECTIONS) {
      for (const pageFile of scanSectionPages(section.dir)) {
        for (const samplePath of pageFileToSamplePaths(pageFile)) {
          const matches = links.filter((link) =>
            linkMatchesPathname(link, samplePath)
          );
          expect(
            matches.length,
            `unmapped route ${relative(WS_ROUTE_ROOT, pageFile)} (${samplePath})`
          ).toBeGreaterThan(0);
          expect(
            WEB_WORKSPACE_ROUTE_SEGMENTS.has(section.routeSegment),
            `missing multi-account route segment: ${section.routeSegment}`
          ).toBe(true);
        }
      }
    }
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
