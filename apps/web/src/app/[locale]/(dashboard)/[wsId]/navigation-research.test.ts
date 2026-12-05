// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DashboardNavigationLink } from './navigation-icon-descriptor';
import { WorkspaceNavigationLinks } from './navigation';

const wsId = '22222222-2222-4222-8222-222222222222';
const personalOrWsId = 'labs';
const mocks = vi.hoisted(() => ({
  permissions: vi.fn(),
  from: vi.fn(),
  secrets: vi.fn(),
  routing: { enabled: true },
}));
vi.mock('@/lib/research-routing', () => ({
  get RESEARCH_ROUTING_ENABLED() {
    return mocks.routing.enabled;
  },
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({ from: mocks.from }),
  createAdminClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  getSecrets: async () => mocks.secrets(),
  getSecret: (name: string, secrets: Array<{ name: string; value: string }>) =>
    secrets.find((secret) => secret.name === name),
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
  getFeedbackStaffIdentity: async () => null,
}));
vi.mock('@/lib/edufest-2026/staff-access', () => ({
  resolveEdufestStaffAccess: async () => null,
}));
vi.mock('@/lib/worlds-consolidation-flag', () => ({
  isWorldsConsolidationActive: async () => false,
}));
vi.mock('@tuturuuu/tasks-api/server/board-access', () => ({
  loadTaskBoardGuestSharesForWorkspace: async () => [],
  summarizeTaskBoardGuestShares: () => ({ boardCount: 0 }),
}));

function preferences() {
  const query = {
    select: () => query,
    eq: () => query,
    in: async () => ({ data: null }),
    maybeSingle: async () => ({ data: null }),
  };
  mocks.from.mockReturnValue(query);
}

async function researchLink({
  routing = true,
  secrets = [{ name: 'research_app', value: 'true' }],
  withoutPermission = (_permission: string) => false,
}: {
  routing?: boolean;
  secrets?: Array<{ name: string; value: string }>;
  withoutPermission?: (permission: string) => boolean;
} = {}) {
  mocks.routing.enabled = routing;
  mocks.secrets.mockReturnValue(secrets);
  mocks.permissions.mockResolvedValue({ withoutPermission });
  preferences();
  const links: DashboardNavigationLink[] = await WorkspaceNavigationLinks({
    wsId,
    personalOrWsId,
    isPersonal: false,
    isTuturuuuUser: true,
    user: { id: '11111111-1111-4111-8111-111111111111' },
  });
  return links.find((link) => link.id === 'research');
}

afterEach(() => {
  vi.resetAllMocks();
  mocks.routing.enabled = true;
});

describe('Research sidebar link', () => {
  it('points at the Research app for a workspace with research_app on', async () => {
    await expect(researchLink()).resolves.toMatchObject({
      title: 'research.nav_title',
      href: `/research/${personalOrWsId}`,
      aliases: [`/research/${personalOrWsId}/*`],
      external: true,
      children: [],
    });
  });

  it('is hidden while Research routing is off', async () => {
    await expect(researchLink({ routing: false })).resolves.toBeUndefined();
  });

  it.each([
    ['missing', []],
    ['off', [{ name: 'research_app', value: 'false' }]],
    ['not literally true', [{ name: 'research_app', value: 'TRUE' }]],
  ])('is hidden when research_app is %s', async (_case, secrets) => {
    await expect(researchLink({ secrets })).resolves.toBeUndefined();
  });

  it('is hidden in an AI-only workspace', async () => {
    await expect(
      researchLink({
        secrets: [
          { name: 'research_app', value: 'true' },
          { name: 'ENABLE_AI_ONLY', value: 'true' },
        ],
      })
    ).resolves.toBeUndefined();
  });

  it('follows the flag, not workspace permissions: the app gates members', async () => {
    await expect(
      researchLink({ withoutPermission: () => true })
    ).resolves.toMatchObject({ href: `/research/${personalOrWsId}` });
  });
});
