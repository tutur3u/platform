import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  binding: vi.fn(),
  member: vi.fn(),
  permissions: vi.fn(),
  verify: vi.fn(),
}));
const wsId = '11111111-1111-4111-8111-111111111111';
const entryId = '22222222-2222-4222-8222-222222222222';

vi.mock('@tuturuuu/auth/app-coordination', () => ({
  getBearerAppCoordinationToken: () => null,
  verifyAppCoordinationToken: vi.fn(),
}));
vi.mock('@tuturuuu/auth/app-session', () => ({
  getAppSessionTokenFromRequest: () => 'app-session',
  verifyAppSessionRequest: mocks.verify,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  normalizeWorkspaceId: vi.fn(),
  verifyWorkspaceMembershipType: mocks.member,
}));
vi.mock('@/lib/app-coordination/external-app-bearer');
vi.mock('./binding-state', () => ({
  getDefaultCanonicalExternalProjectId: vi.fn(),
  resolveWorkspaceExternalProjectBinding: mocks.binding,
}));
vi.mock('./store', () => ({}));

import { requireWorkspaceExternalProjectAccess } from './access';

const base = `https://tuturuuu.com/api/v1/workspaces/${wsId}/external-projects`;

function access(path: string, method = 'PATCH') {
  return requireWorkspaceExternalProjectAccess({
    mode: 'manage',
    request: new Request(`${base}${path}`, { method }),
    wsId,
  });
}

function grant(workspace: boolean) {
  mocks.permissions.mockImplementation(async ({ wsId: id }) => ({
    containsPermission: (permission: string) =>
      id === wsId && workspace && permission === 'manage_external_projects',
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verify.mockImplementation((_request, { targetApp }) =>
    targetApp === 'wiki'
      ? {
          claims: { email: 'e@example.com', sub: 'user-1', target_app: 'wiki' },
          ok: true,
        }
      : { ok: false }
  );
  mocks.member.mockResolvedValue({ membershipType: 'MEMBER', ok: true });
  mocks.binding.mockResolvedValue({
    canonical_project: { adapter: 'custom', id: 'site' },
    enabled: true,
  });
  grant(true);
});

describe('Wiki app session on external-project access', () => {
  it('admits a member who may manage the site on a listed operation', async () => {
    const result = await access(`/entries/${entryId}`);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.user).toMatchObject({ app: 'wiki' });
    expect(mocks.member).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', wsId })
    );
  });

  it('refuses a Wiki session from someone outside the workspace', async () => {
    mocks.member.mockResolvedValue({ error: 'not_member', ok: false });

    const result = await access(`/entries/${entryId}`);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
    expect(mocks.binding).not.toHaveBeenCalled();
  });

  it('refuses a member without the manage permission', async () => {
    grant(false);

    const result = await access(`/entries/${entryId}`);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
    expect(mocks.binding).not.toHaveBeenCalled();
  });

  it('refuses a Wiki session on an operation outside the list', async () => {
    const result = await access(`/entries/${entryId}/bundle`, 'PUT');

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
    expect(mocks.member).not.toHaveBeenCalled();
  });
});
