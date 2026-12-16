// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceNavigationLinks } from './navigation';

const wsId = '22222222-2222-4222-8222-222222222222';
const personalOrWsId = 'workspace';
const mocks = vi.hoisted(() => ({
  permissions: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({}),
  createAdminClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  getSecrets: async () => [],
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

afterEach(() => vi.resetAllMocks());

describe('Worlds sidebar omission', () => {
  it('omits worlds, mind, and hive from the minimal main dashboard sidebar', async () => {
    mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
    const navigation = await WorkspaceNavigationLinks({
      wsId,
      personalOrWsId,
      isPersonal: false,
      isTuturuuuUser: true,
      user: {
        id: '11111111-1111-4111-8111-111111111111',
        email: 'staff@tuturuuu.com',
      },
    });

    expect(navigation.map((link) => link.id)).toEqual(['dashboard', 'mira']);
  });
});
