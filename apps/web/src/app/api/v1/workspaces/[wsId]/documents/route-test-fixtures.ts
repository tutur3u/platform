import { mockIsolatedClient } from '@/lib/app-session-actor.test-fixtures';
import { beforeEach, vi } from 'vitest';

export const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001';
export const DOCUMENT_ID = '00000000-0000-4000-8000-000000000002';

const mocks = vi.hoisted(() => ({
  WorkspaceNotFoundError: class WorkspaceNotFoundError extends Error {},
  normalizeWorkspaceId: vi.fn(
    async (_ws: string) => '00000000-0000-4000-8000-000000000001'
  ),
  member: true,
  permission: true,
  enabled: false,
  user: true,
  suspended: false,
  currentSuspension: vi.fn(),
  verifyMembership: vi.fn(),
  permissions: vi.fn(),
  query: {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    range: vi.fn(),
    ilike: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    single: vi.fn(),
    maybeSingle: vi.fn(),
  },
  from: vi.fn(),
  schema: vi.fn(),
  privateFrom: vi.fn(),
  privateQuery: { select: vi.fn(), in: vi.fn() },
  viewerFrom: vi.fn(),
  viewerQuery: {
    select: vi.fn(),
    in: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(),
  },
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', async (original) => ({
  ...(await original<
    typeof import('@tuturuuu/supabase/next/auth-session-user')
  >()),
  resolveAuthenticatedSessionUser: async ({
    anonymous,
  }: {
    anonymous: boolean;
  }) => ({
    user: mocks.user && !anonymous ? { id: 'actor' } : null,
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', async (original) => ({
  ...(await original<typeof import('@tuturuuu/supabase/next/server')>()),
  createClient: async (request?: Request) => ({
    anonymous: mockIsolatedClient(request),
    from: mocks.viewerFrom,
  }),
  createAdminClient: async () => ({ from: mocks.from, schema: mocks.schema }),
}));
vi.mock(
  '@tuturuuu/utils/abuse-protection/user-suspension',
  async (original) => ({
    ...(await original<
      typeof import('@tuturuuu/utils/abuse-protection/user-suspension')
    >()),
    isUserCurrentlySuspended: mocks.currentSuspension,
  })
);
vi.mock('@tuturuuu/utils/workspace-helper', async (original) => ({
  ...(await original<typeof import('@tuturuuu/utils/workspace-helper')>()),
  WorkspaceNotFoundError: mocks.WorkspaceNotFoundError,
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
  verifyWorkspaceMembershipType: mocks.verifyMembership,
  getPermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/utils/feature-flags/core', () => ({
  getFeatureFlag: async () => mocks.enabled,
}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: async () => {},
}));
export const params = {
  params: Promise.resolve({ wsId: 'workspace', documentId: DOCUMENT_ID }),
};
export function request(body: unknown, method = 'PATCH') {
  return new Request(
    'https://example.test/api/v1/workspaces/workspace/documents',
    {
      method,
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.member = true;
  mocks.permission = true;
  mocks.enabled = false;
  mocks.user = true;
  mocks.suspended = false;
  mocks.currentSuspension.mockImplementation(async () => mocks.suspended);
  mocks.verifyMembership.mockImplementation(async () => ({ ok: mocks.member }));
  mocks.permissions.mockImplementation(async () => ({
    withoutPermission: () => !mocks.permission,
  }));
  mocks.from.mockReturnValue(mocks.query);
  mocks.schema.mockReturnValue({ from: mocks.privateFrom });
  mocks.privateFrom.mockReturnValue(mocks.privateQuery);
  mocks.privateQuery.select.mockReturnValue(mocks.privateQuery);
  mocks.privateQuery.in.mockResolvedValue({ data: [], error: null });
  mocks.viewerFrom.mockReturnValue(mocks.viewerQuery);
  mocks.viewerQuery.select.mockReturnValue(mocks.viewerQuery);
  mocks.viewerQuery.eq.mockReturnValue(mocks.viewerQuery);
  mocks.viewerQuery.in.mockResolvedValue({ data: [], error: null });
  mocks.viewerQuery.maybeSingle.mockResolvedValue({ data: null, error: null });
  for (const key of [
    'select',
    'eq',
    'order',
    'ilike',
    'insert',
    'update',
    'delete',
  ] as const) {
    mocks.query[key].mockReturnValue(mocks.query);
  }
  mocks.query.range.mockResolvedValue({ data: [], count: 0 });
  mocks.query.single.mockResolvedValue({ data: { id: 'document' } });
  mocks.query.maybeSingle.mockResolvedValue({ data: { id: 'document' } });
});

export { mocks };
