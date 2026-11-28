// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceNavigationLinks } from './navigation';

const mocks = vi.hoisted(() => ({
  permissions: vi.fn(),
  from: vi.fn(),
  staff: vi.fn(),
  edufest: vi.fn(),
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
vi.mock('@/lib/product-feedback-staff', () => ({
  getFeedbackStaffIdentity: mocks.staff,
}));
vi.mock('@/lib/edufest-2026/staff-access', () => ({
  resolveEdufestStaffAccess: mocks.edufest,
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
  wsId: 'internal',
  personalOrWsId: 'workspace',
  isPersonal: false,
  isTuturuuuUser: true,
  user,
};
afterEach(() => vi.resetAllMocks());
const edufestLink = expect.objectContaining({ id: 'edufest-2026' });
describe('EduFest 2026 navigation entry', () => {
  it('shows the entry in the root workspace when the staff gate allows', async () => {
    mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
    mocks.edufest.mockResolvedValue({ ok: true, userId: user.id });
    preferences().resolve({ data: null });
    const navigation = await WorkspaceNavigationLinks(input);
    expect(mocks.edufest).toHaveBeenCalledOnce();
    expect(navigation).toContainEqual(edufestLink);
  });
  it('hides the entry when the staff gate denies (QA or non-member)', async () => {
    mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
    mocks.edufest.mockResolvedValue({ ok: false, reason: 'not_staff' });
    preferences().resolve({ data: null });
    expect(await WorkspaceNavigationLinks(input)).not.toContainEqual(
      edufestLink
    );
  });
  it('never checks the gate outside the root workspace or for non-staff email', async () => {
    mocks.permissions.mockResolvedValue({ withoutPermission: () => false });
    preferences().resolve({ data: null });
    const other = await WorkspaceNavigationLinks({
      ...input,
      wsId: '22222222-2222-4222-8222-222222222222',
    });
    preferences().resolve({ data: null });
    const outsider = await WorkspaceNavigationLinks({
      ...input,
      user: { ...user, email: 'user@example.test' },
    });
    expect(mocks.edufest).not.toHaveBeenCalled();
    expect(other).not.toContainEqual(edufestLink);
    expect(outsider).not.toContainEqual(edufestLink);
  });
});
