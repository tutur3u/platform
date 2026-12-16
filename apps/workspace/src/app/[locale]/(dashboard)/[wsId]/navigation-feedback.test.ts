// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceNavigationLinks } from './navigation';

const mocks = vi.hoisted(() => ({
  permissions: vi.fn(),
  from: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({ from: mocks.from }),
  createAdminClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  getSecrets: async () => [],
  getSecret: () => undefined,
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

const user = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'staff@tuturuuu.com',
};
const input = {
  wsId: '22222222-2222-4222-8222-222222222222',
  personalOrWsId: 'workspace',
  isPersonal: false,
  user,
};

afterEach(() => vi.resetAllMocks());

describe('feedback navigation removal and workspace admission', () => {
  it('omits product-feedback from the minimal sidebar even for staff members', async () => {
    mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
    const navigation = await WorkspaceNavigationLinks(input);
    expect(navigation.map((item) => item.id)).toEqual(['dashboard', 'mira']);
  });

  it('throws not_found for a denied workspace', async () => {
    mocks.permissions.mockResolvedValue(null);
    await expect(WorkspaceNavigationLinks(input)).rejects.toThrow('not_found');
  });
});
