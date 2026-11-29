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
  viewerFrom: vi.fn(),
  viewerQuery: {
    select: vi.fn(),
    in: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(),
  },
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    user: mocks.user ? { id: 'actor' } : null,
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({ from: mocks.viewerFrom }),
  createAdminClient: async () => ({ from: mocks.from }),
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  checkUserSuspension: async () => ({ suspended: mocks.suspended }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  WorkspaceNotFoundError: mocks.WorkspaceNotFoundError,
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
  verifyWorkspaceMembershipType: async () => ({ ok: mocks.member }),
  getPermissions: async () => ({ withoutPermission: () => !mocks.permission }),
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
  mocks.from.mockReturnValue(mocks.query);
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
