// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceNavigationLinks } from './navigation';

const wsId = '22222222-2222-4222-8222-222222222222';
const personalOrWsId = 'labs';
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
  getSecrets: async () => mocks.secrets(),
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

describe('Research sidebar omission', () => {
  it('keeps research out of the minimal main dashboard sidebar even when research_app is on', async () => {
    mocks.secrets.mockReturnValue([{ name: 'research_app', value: 'true' }]);
    mocks.permissions.mockResolvedValue({ withoutPermission: () => false });

    const links = await WorkspaceNavigationLinks({
      wsId,
      personalOrWsId,
      isPersonal: false,
      isTuturuuuUser: true,
      user: { id: '11111111-1111-4111-8111-111111111111' },
    });

    expect(links.map((link) => link.id)).toEqual(['dashboard', 'mira']);
  });
});
