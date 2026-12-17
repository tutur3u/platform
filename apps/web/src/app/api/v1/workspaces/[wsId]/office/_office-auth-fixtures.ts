import { mockIsolatedClient } from '@/lib/app-session-actor.test-fixtures';
import { beforeEach, vi } from 'vitest';

export const wsId = 'f4000000-0000-4000-8000-000000000010';
export const otherWs = 'f4000000-0000-4000-8000-000000000020';
export const sheetId = 'f4000000-0000-4000-8000-000000000011';
export const slidesId = 'f4000000-0000-4000-8000-000000000012';
export const actorId = 'f4000000-0000-4000-8000-000000000001';
export const targetUserId = 'f4000000-0000-4000-8000-000000000002';
export const shareToken = 't'.repeat(43);

const { mocks, MockWorkspaceAuthError, MockWorkspaceNotFoundError } =
  vi.hoisted(() => ({
    MockWorkspaceAuthError: class extends Error {},
    MockWorkspaceNotFoundError: class extends Error {},
    mocks: {
      adminSchema: vi.fn(),
      from: vi.fn(),
      rpc: vi.fn(),
      getFlag: vi.fn(),
      user: vi.fn(),
      viewer: vi.fn(),
      normalizeWs: vi.fn(),
      generate: vi.fn(),
      consent: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
      del: vi.fn(),
    },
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
  createAdminClient: async () => ({ schema: mocks.adminSchema }),
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', async (original) => ({
  ...(await original<
    typeof import('@tuturuuu/supabase/next/auth-session-user')
  >()),
  resolveAuthenticatedSessionUser: mocks.user,
}));
vi.mock('@/lib/wiki/access', () => ({ loadWikiWorkspaceViewer: mocks.viewer }));
vi.mock('@tuturuuu/utils/feature-flags/core', () => ({
  getFeatureFlag: mocks.getFlag,
}));
vi.mock('@tuturuuu/utils/workspace-helper', async (original) => ({
  ...(await original<typeof import('@tuturuuu/utils/workspace-helper')>()),
  normalizeWorkspaceId: mocks.normalizeWs,
  verifyWorkspaceMembershipType: vi.fn(),
  getPermissions: vi.fn(),
  WorkspaceAuthError: MockWorkspaceAuthError,
  WorkspaceNotFoundError: MockWorkspaceNotFoundError,
}));
vi.mock(
  '@tuturuuu/utils/abuse-protection/user-suspension',
  async (original) => ({
    ...(await original<
      typeof import('@tuturuuu/utils/abuse-protection/user-suspension')
    >()),
    isUserCurrentlySuspended: async () => false,
  })
);
vi.mock('./assist/generate-office-suggestion', () => ({
  generateOfficeSuggestion: mocks.generate,
}));
vi.mock('@tuturuuu/ai/chat/ai-data-consent', () => ({
  enforceAiDataConsent: mocks.consent,
}));

export type FixtureItem = {
  id: string;
  ws_id: string;
  kind: 'sheet' | 'slides';
  parent_id: null;
  title: string;
  content: Record<string, unknown>;
  content_schema: 'sheet' | 'slides';
  content_schema_version: number;
  revision: number;
  visibility: 'workspace' | 'restricted' | 'authenticated' | 'public';
  share_token: string | null;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export const rows = new Map<string, FixtureItem>();
export const roles = new Map<string, 'viewer' | 'editor' | 'admin'>();
export const lookups: Record<string, unknown>[] = [];

export function setMember(
  workspaceMember: boolean,
  canManageDocuments = false
) {
  mocks.viewer.mockImplementation(
    async ({ userId }: { userId: string | null }) => ({
      userId,
      workspaceMember,
      canManageDocuments,
    })
  );
}

export function req(
  method: string,
  path: string,
  body?: unknown,
  token?: string
) {
  return new Request(
    `https://example.test/api/v1/workspaces/${wsId}/office${path}`,
    {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { 'X-Office-Share-Token': token }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }
  );
}

export function itemCtx(id: string, workspace = wsId) {
  return { params: Promise.resolve({ wsId: workspace, id }) };
}

export function revCtx(id: string, rev = '1', workspace = wsId) {
  return { params: Promise.resolve({ wsId: workspace, id, rev }) };
}

export function wsCtx(workspace = wsId) {
  return { params: Promise.resolve({ wsId: workspace }) };
}

beforeEach(() => {
  vi.resetAllMocks();
  rows.clear();
  roles.clear();
  lookups.length = 0;

  rows.set(sheetId, {
    id: sheetId,
    ws_id: wsId,
    kind: 'sheet',
    parent_id: null,
    title: 'Budget Sheet',
    content: { sheets: [], activeSheetId: 's1' },
    content_schema: 'sheet',
    content_schema_version: 1,
    revision: 2,
    visibility: 'workspace',
    share_token: null,
    created_by: actorId,
    updated_by: actorId,
    created_at: '2026-11-29T00:00:00Z',
    updated_at: '2026-11-29T00:00:00Z',
    archived_at: null,
  });
  rows.set(slidesId, {
    id: slidesId,
    ws_id: wsId,
    kind: 'slides',
    parent_id: null,
    title: 'Quarterly Deck',
    content: { markdown: '# Q4' },
    content_schema: 'slides',
    content_schema_version: 1,
    revision: 2,
    visibility: 'workspace',
    share_token: null,
    created_by: actorId,
    updated_by: actorId,
    created_at: '2026-11-29T00:00:00Z',
    updated_at: '2026-11-29T00:00:00Z',
    archived_at: null,
  });

  mocks.user.mockImplementation(
    async ({ anonymous }: { anonymous: boolean }) => ({
      user: anonymous ? null : { id: actorId },
      authError: null,
    })
  );
  mocks.normalizeWs.mockImplementation(async (workspace: string) => workspace);
  // A fresh workspace sets no Office flags; Office must not depend on one.
  mocks.getFlag.mockResolvedValue(false);
  setMember(false, false);
  mocks.consent.mockResolvedValue(null);
  mocks.generate.mockResolvedValue(Response.json({ applied: false }));
  mocks.rpc.mockReturnValue({
    single: async () => ({
      data: { status: 'saved', revision: 3 },
      error: null,
    }),
  });
  mocks.update.mockResolvedValue({
    data: { ...rows.get(sheetId) },
    error: null,
  });
  mocks.upsert.mockResolvedValue({
    data: { user_id: targetUserId, role: 'editor' },
    error: null,
  });
  mocks.del.mockResolvedValue({ error: null });
  mocks.adminSchema.mockReturnValue({ from: mocks.from, rpc: mocks.rpc });

  mocks.from.mockImplementation((table: string) => {
    const filters: Record<string, unknown> = {};
    let updateValues: unknown;
    let isDelete = false;
    const query = {
      select: () => query,
      eq: (col: string, val: unknown) => {
        filters[col] = val;
        if (isDelete && table === 'office_item_members' && col === 'user_id') {
          return mocks.del(filters);
        }
        return query;
      },
      is: (col: string, val: null) => query.eq(col, val),
      lt: () => query,
      order: () => {
        if (table === 'office_item_members') {
          return Promise.resolve({
            data: [{ user_id: actorId, role: 'admin' }],
            error: null,
          });
        }
        return query;
      },
      limit: async () => ({
        data: [
          {
            item_id: filters.item_id,
            revision: 1,
            title: 'Rev 1',
            content_schema_version: 1,
            message: null,
            created_by: actorId,
            created_at: '2026-11-29T00:00:00Z',
            is_checkpoint: true,
          },
        ],
        error: null,
      }),
      update: (values: unknown) => {
        updateValues = values;
        return query;
      },
      upsert: (values: unknown) => ({
        select: () => ({ single: () => mocks.upsert(values) }),
      }),
      delete: () => {
        isDelete = true;
        return query;
      },
      maybeSingle: async () => {
        if (table === 'office_item_members') {
          const role = roles.get(String(filters.item_id));
          return { data: role ? { role } : null, error: null };
        }
        if (table === 'office_item_revisions') {
          return {
            data: {
              item_id: filters.item_id,
              revision: Number(filters.revision),
              content: {},
            },
            error: null,
          };
        }
        lookups.push({ ...filters });
        const row = rows.get(String(filters.id));
        const matched =
          row &&
          Object.entries(filters).every(
            ([key, val]) => row[key as keyof FixtureItem] === val
          )
            ? row
            : null;
        if (updateValues) return mocks.update(updateValues, matched);
        return { data: matched, error: null };
      },
    };
    return query;
  });
});

export { mocks, MockWorkspaceAuthError, MockWorkspaceNotFoundError };
