// @vitest-environment node
import {
  getLaunchableApp,
  resolveLaunchableAppUrl,
} from '@tuturuuu/utils/launchable-apps';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getWorldsExploreUrl,
  getWorldsLabsUrl,
  getWorldsMindUrl,
} from '@/lib/worlds-app-url';
import type { DashboardNavigationLink } from './navigation-icon-descriptor';
import { WorkspaceNavigationLinks } from './navigation';

const wsId = '22222222-2222-4222-8222-222222222222';
const personalOrWsId = 'workspace';
const mocks = vi.hoisted(() => ({
  permissions: vi.fn(),
  from: vi.fn(),
  staff: vi.fn(),
  edufest: vi.fn(),
  worlds: vi.fn(),
  getSecret: vi.fn(),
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
  loadTaskBoardGuestSharesForWorkspace: async () => [],
  summarizeTaskBoardGuestShares: () => ({ boardCount: 0 }),
}));

function preferences() {
  const pending = Promise.withResolvers<{ data: null }>();
  const query = {
    select: () => query,
    eq: () => query,
    in: () => pending.promise,
    maybeSingle: () => pending.promise,
  };
  mocks.from.mockReturnValue(query);
  return pending;
}

const user = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'staff@tuturuuu.com',
};
const input = {
  wsId,
  personalOrWsId,
  isPersonal: false,
  isTuturuuuUser: true,
  user,
};
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

function registryHref(slug: 'mind' | 'hive') {
  const app = getLaunchableApp(slug);
  if (!app) throw new Error(`Missing launchable app: ${slug}`);

  return resolveLaunchableAppUrl({
    app,
    workspace: { id: wsId, personal: false },
  });
}

function findLink(links: DashboardNavigationLink[], id: string) {
  return links.find((link) => link.id === id);
}

const lacksWorkspaceSettings = (permission: string) =>
  permission === 'manage_workspace_settings';

async function loadNavigation({
  active,
  withoutPermission,
  aiOnly = false,
}: {
  active: boolean;
  withoutPermission: (permission: string) => boolean;
  aiOnly?: boolean;
}) {
  mocks.permissions.mockResolvedValue({ withoutPermission });
  mocks.getSecret.mockImplementation((name: string) =>
    aiOnly && name === 'ENABLE_AI_ONLY' ? { value: 'true' } : undefined
  );
  mocks.worlds.mockResolvedValue(active);
  preferences().resolve({ data: null });
  return WorkspaceNavigationLinks(input);
}

describe('Worlds consolidation navigation', () => {
  it('leaves mind and hive on registry URLs and omits worlds for non-admins when the flag is off', async () => {
    const navigation = await loadNavigation({
      active: false,
      withoutPermission: lacksWorkspaceSettings,
    });

    expect(mocks.worlds).toHaveBeenCalledWith(wsId);
    expect(findLink(navigation, 'mind')?.href).toBe(registryHref('mind'));
    expect(findLink(navigation, 'hive')?.href).toBe(registryHref('hive'));
    expect(findLink(navigation, 'mind')?.external).toBe(true);
    expect(findLink(navigation, 'hive')?.external).toBe(true);
    expect(findLink(navigation, 'worlds')).toBeUndefined();
  });

  it('keeps the admin worlds editor when the flag is off', async () => {
    const navigation = await loadNavigation({
      active: false,
      withoutPermission: () => false,
    });

    expect(findLink(navigation, 'worlds')).toMatchObject({
      href: `/${personalOrWsId}/worlds`,
      aliases: [`/${wsId}/worlds`],
      matchExact: true,
      children: [],
    });
    expect(findLink(navigation, 'worlds')?.external).toBeUndefined();
    expect(findLink(navigation, 'mind')?.href).toBe(registryHref('mind'));
    expect(findLink(navigation, 'hive')?.href).toBe(registryHref('hive'));
  });

  it('routes mind and hive into Worlds and keeps the admin editor when the flag is on', async () => {
    const navigation = await loadNavigation({
      active: true,
      withoutPermission: () => false,
    });

    expect(findLink(navigation, 'mind')).toMatchObject({
      href: getWorldsMindUrl(wsId),
      external: true,
    });
    expect(findLink(navigation, 'hive')).toMatchObject({
      href: getWorldsLabsUrl(),
      external: true,
    });
    expect(findLink(navigation, 'worlds')).toMatchObject({
      href: `/${personalOrWsId}/worlds`,
      aliases: [`/${wsId}/worlds`],
      matchExact: true,
    });
    expect(findLink(navigation, 'worlds')?.external).toBeUndefined();
  });

  it('adds an external Worlds Explore link for flagged non-admin members', async () => {
    const navigation = await loadNavigation({
      active: true,
      withoutPermission: lacksWorkspaceSettings,
    });

    expect(findLink(navigation, 'mind')?.href).toBe(getWorldsMindUrl(wsId));
    expect(findLink(navigation, 'hive')?.href).toBe(getWorldsLabsUrl());
    expect(findLink(navigation, 'worlds')).toEqual({
      id: 'worlds',
      title: 'worlds.editor.title',
      href: getWorldsExploreUrl(),
      external: true,
      icon: {
        className: 'h-5 w-5',
        kind: 'dashboard-navigation-icon',
        name: 'Globe',
      },
      children: [],
    });
  });

  it('uses the configured Worlds mount for each enabled sidebar destination', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('WORLDS_CONSOLIDATION_URL', 'https://worlds.localhost/preview');
    const navigation = await loadNavigation({
      active: true,
      withoutPermission: lacksWorkspaceSettings,
    });

    expect(findLink(navigation, 'mind')?.href).toBe(
      'https://worlds.localhost/preview/mind/22222222-2222-4222-8222-222222222222'
    );
    expect(findLink(navigation, 'hive')?.href).toBe(
      'https://worlds.localhost/preview/labs'
    );
    expect(findLink(navigation, 'worlds')?.href).toBe(
      'https://worlds.localhost/preview/explore'
    );
  });

  it('hides Worlds Explore when AI-only mode is on', async () => {
    const navigation = await loadNavigation({
      active: true,
      withoutPermission: lacksWorkspaceSettings,
      aiOnly: true,
    });

    expect(findLink(navigation, 'worlds')).toBeUndefined();
    expect(findLink(navigation, 'mind')?.href).toBe(getWorldsMindUrl(wsId));
    expect(findLink(navigation, 'hive')?.href).toBe(getWorldsLabsUrl());
  });

  it('stays on registry URLs when the flag read fails', async () => {
    mocks.permissions.mockResolvedValue({
      withoutPermission: lacksWorkspaceSettings,
    });
    mocks.getSecret.mockReturnValue(undefined);
    mocks.worlds.mockRejectedValue(new Error('flag unavailable'));
    preferences().resolve({ data: null });

    const navigation = await WorkspaceNavigationLinks(input);

    expect(findLink(navigation, 'mind')?.href).toBe(registryHref('mind'));
    expect(findLink(navigation, 'hive')?.href).toBe(registryHref('hive'));
    expect(findLink(navigation, 'worlds')).toBeUndefined();
  });
});
