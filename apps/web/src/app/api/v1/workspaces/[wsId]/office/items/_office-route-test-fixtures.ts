import { mockIsolatedClient } from '@/lib/app-session-actor.test-fixtures';
import { beforeEach, vi } from 'vitest';

const wsId = 'f2000000-0000-4000-8000-000000000010';
const otherWs = 'f2000000-0000-4000-8000-000000000020';
const id = 'f2000000-0000-4000-8000-000000000011';
const folder = 'f2000000-0000-4000-8000-000000000012';
const actor = 'f2000000-0000-4000-8000-000000000001';
const token = 'r'.repeat(43);

const {
  rpc,
  from,
  adminSchema,
  getFlag,
  user,
  viewer,
  verifyMembership,
  getPermissions,
  currentSuspension,
} = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  adminSchema: vi.fn(),
  getFlag: vi.fn(),
  user: vi.fn(),
  viewer: vi.fn(),
  verifyMembership: vi.fn(),
  getPermissions: vi.fn(),
  currentSuspension: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (code: string) => code,
}));
vi.mock('@tuturuuu/supabase/next/server', async (original) => ({
  ...(await original<typeof import('@tuturuuu/supabase/next/server')>()),
  createClient: async (request?: Request) => ({
    anonymous: mockIsolatedClient(request),
  }),
  createAdminClient: async () => ({ schema: adminSchema }),
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', async (original) => ({
  ...(await original<
    typeof import('@tuturuuu/supabase/next/auth-session-user')
  >()),
  resolveAuthenticatedSessionUser: user,
}));
vi.mock('@/lib/wiki/access', () => ({ loadWikiWorkspaceViewer: viewer }));
vi.mock(
  '@tuturuuu/utils/abuse-protection/user-suspension',
  async (original) => ({
    ...(await original<
      typeof import('@tuturuuu/utils/abuse-protection/user-suspension')
    >()),
    isUserCurrentlySuspended: currentSuspension,
  })
);
vi.mock('@tuturuuu/utils/feature-flags/core', () => ({
  getFeatureFlag: getFlag,
}));
vi.mock('@tuturuuu/utils/workspace-helper', async (original) => ({
  ...(await original<typeof import('@tuturuuu/utils/workspace-helper')>()),
  normalizeWorkspaceId: async (workspace: string) => workspace,
  WorkspaceAuthError: class extends Error {},
  WorkspaceNotFoundError: class extends Error {},
  verifyWorkspaceMembershipType: verifyMembership,
  getPermissions,
}));

type ItemFixture = {
  id: string;
  ws_id: string;
  kind: 'doc' | 'folder' | 'slides' | 'sheet';
  visibility: 'workspace' | 'restricted' | 'authenticated' | 'public';
  share_token: string | null;
  title: string;
  archived_at: string | null;
  updated_at: string;
  revision: number;
  content: { text: string } | null;
  created_by: string;
  updated_by: string;
};

const item: ItemFixture = {
  id,
  ws_id: wsId,
  kind: 'doc',
  visibility: 'restricted',
  share_token: null,
  title: 'Private title',
  archived_at: null,
  updated_at: '2026-11-29T00:00:00Z',
  revision: 4,
  content: { text: 'Private content' },
  created_by: actor,
  updated_by: actor,
};
const rows = new Map<string, ItemFixture>();
const roles = new Map<string, 'viewer' | 'editor' | 'admin'>();
const update = vi.fn();
const lookups: Record<string, unknown>[] = [];

function member(workspaceMember: boolean, canManageDocuments = false) {
  viewer.mockImplementation(async ({ userId }: { userId: string | null }) => ({
    userId,
    workspaceMember,
    canManageDocuments,
  }));
}

function call(method: string, path = '', body?: unknown, shareToken?: string) {
  return new Request(
    `https://example.test/api/v1/workspaces/${wsId}/office/items${path}`,
    {
      method,
      headers: {
        ...(shareToken && { 'X-Office-Share-Token': shareToken }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }
  );
}

function context(workspace = wsId, itemId = id) {
  return { params: Promise.resolve({ wsId: workspace, id: itemId }) };
}

const baseSave = {
  content: { text: 'New' },
  content_schema_version: 2,
  base_revision: 4,
};

beforeEach(() => {
  vi.resetAllMocks();
  rows.clear();
  roles.clear();
  lookups.length = 0;
  rows.set(id, item);
  rows.set(folder, { ...item, id: folder, kind: 'folder', content: null });
  user.mockImplementation(async ({ anonymous }: { anonymous: boolean }) => ({
    user: anonymous ? null : { id: actor },
    authError: null,
  }));
  currentSuspension.mockResolvedValue(false);
  member(false);
  // A fresh workspace sets no Office flags; Office must not depend on one.
  getFlag.mockResolvedValue(false);
  adminSchema.mockReturnValue({ rpc, from });
  from.mockImplementation((table: string) => {
    const filters: Record<string, unknown> = {};
    let values: unknown;
    const query = {
      select: () => query,
      eq: (name: string, value: unknown) => {
        filters[name] = value;
        return query;
      },
      is: (name: string, value: null) => query.eq(name, value),
      update: (input: unknown) => {
        values = input;
        return query;
      },
      maybeSingle: async () => {
        if (table === 'office_item_members') {
          const role = roles.get(String(filters.item_id));
          return { data: role && { role }, error: null };
        }
        lookups.push(filters);
        const row = rows.get(String(filters.id));
        const data =
          row &&
          Object.entries(filters).every(
            ([key, value]) => row[key as keyof ItemFixture] === value
          )
            ? row
            : null;
        if (values) return update(values, data);
        return { data, error: null };
      },
    };
    return query;
  });
});

export {
  actor,
  baseSave,
  call,
  context,
  currentSuspension,
  folder,
  from,
  getFlag,
  getPermissions,
  id,
  item,
  lookups,
  member,
  otherWs,
  roles,
  rows,
  rpc,
  token,
  update,
  user,
  verifyMembership,
  viewer,
  wsId,
};
