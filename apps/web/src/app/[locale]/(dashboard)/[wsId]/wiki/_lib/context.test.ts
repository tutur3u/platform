// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const WS_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const SPACE_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_SPACE_ID = '44444444-4444-4444-8444-444444444444';

const mocks = vi.hoisted(() => ({
  getWorkspace: vi.fn(),
  featureFlag: vi.fn(),
  currentUser: vi.fn(),
  membership: vi.fn(),
  permissions: vi.fn(),
  listPages: vi.fn(),
  spaces: new Map<string, Record<string, unknown>>(),
  roles: [] as { space_id: string; role: string }[],
  dbTables: [] as string[],
}));

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  // Request memoization is irrelevant to the access decision under test.
  cache: <T>(fn: T) => fn,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not_found');
  },
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({}),
  createAdminClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/feature-flags/core', () => ({
  getFeatureFlag: mocks.featureFlag,
}));
vi.mock('@tuturuuu/utils/user-helper', () => ({
  getCurrentSupabaseUser: mocks.currentUser,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspace: mocks.getWorkspace,
  getPermissions: mocks.permissions,
  verifyWorkspaceMembershipType: mocks.membership,
}));
vi.mock('@/lib/wiki/pages', () => ({ listWikiPages: mocks.listPages }));
vi.mock('@/lib/wiki/db', () => ({
  wikiDb: async () => ({
    from: (table: string) => {
      mocks.dbTables.push(table);
      const filters: Record<string, unknown> = {};
      const builder = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return builder;
        },
        in: async (column: string, values: readonly unknown[]) => {
          if (table !== 'wiki_space_members' || column !== 'space_id')
            throw new Error(`unexpected ${table}.${column}`);
          return {
            data: mocks.roles.filter((row) => values.includes(row.space_id)),
            error: null,
          };
        },
        maybeSingle: async () => {
          if (table !== 'wiki_spaces') throw new Error(`unexpected ${table}`);
          const space = mocks.spaces.get(String(filters.slug));
          return {
            data: space && space.ws_id === filters.ws_id ? space : null,
            error: null,
          };
        },
      };
      return builder;
    },
  }),
}));

const { loadWikiSpace, loadWikiWorkspace } = await import('./context');
const { WikiAccessError } = await import('@/lib/wiki/access');

function space(slug: string, visibility: string) {
  mocks.spaces.set(slug, {
    id: SPACE_ID,
    ws_id: WS_ID,
    slug,
    title: slug,
    description: '',
    icon: null,
    visibility,
    share_token: null,
    created_by: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    archived_at: null,
  });
}

/**
 * The dashboard layout admits a signed-in non-member who holds a task-board
 * guest share (`workspace.joined === false`, `isGuestWorkspace`). The wiki
 * section must still 404 for that viewer.
 */
function taskBoardGuest() {
  mocks.getWorkspace.mockResolvedValue({ id: WS_ID, joined: false });
  mocks.membership.mockResolvedValue({
    ok: false,
    error: 'membership_missing',
  });
}

/**
 * A `workspace_members.type === 'GUEST'` row: the workspace reports it as
 * joined, but the membership-type check only admits full members.
 */
function guestMemberRow() {
  mocks.getWorkspace.mockResolvedValue({ id: WS_ID, joined: true });
  mocks.membership.mockResolvedValue({
    ok: false,
    error: 'membership_type_mismatch',
  });
}

describe('dashboard wiki context', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.spaces.clear();
    mocks.roles = [];
    mocks.dbTables = [];
    mocks.featureFlag.mockResolvedValue(true);
    mocks.currentUser.mockResolvedValue({ id: USER_ID });
    mocks.permissions.mockResolvedValue({
      containsPermission: () => false,
    });
    mocks.listPages.mockResolvedValue([{ path: 'secret-runbook' }]);
  });

  it('404s the wiki home for a task-board guest who is not a member', async () => {
    taskBoardGuest();
    await expect(loadWikiWorkspace(WS_ID)).rejects.toThrow('not_found');
  });

  it('404s an authenticated-visibility space for a task-board guest', async () => {
    taskBoardGuest();
    space('handbook', 'authenticated');
    await expect(loadWikiSpace(WS_ID, 'handbook', null)).rejects.toThrow(
      'not_found'
    );
    expect(mocks.listPages).not.toHaveBeenCalled();
  });

  it('404s an outside wiki guest even with an explicit space role', async () => {
    taskBoardGuest();
    space('restricted-notes', 'restricted');
    mocks.roles = [{ space_id: SPACE_ID, role: 'viewer' }];
    await expect(
      loadWikiSpace(WS_ID, 'restricted-notes', null)
    ).rejects.toThrow('not_found');
    expect(mocks.listPages).not.toHaveBeenCalled();
  });

  it('404s a GUEST membership row before any wiki read', async () => {
    guestMemberRow();
    space('handbook', 'workspace');
    mocks.roles = [{ space_id: SPACE_ID, role: 'editor' }];
    await expect(loadWikiSpace(WS_ID, 'handbook', null)).rejects.toThrow(
      'not_found'
    );
    expect(mocks.membership).toHaveBeenCalledWith(
      expect.objectContaining({ wsId: WS_ID, userId: USER_ID })
    );
    expect(mocks.featureFlag).not.toHaveBeenCalled();
    expect(mocks.dbTables).toEqual([]);
    expect(mocks.listPages).not.toHaveBeenCalled();
  });

  it('fails closed when the membership lookup fails', async () => {
    mocks.getWorkspace.mockResolvedValue({ id: WS_ID, joined: true });
    mocks.membership.mockResolvedValue({
      ok: false,
      error: 'membership_lookup_failed',
    });
    space('handbook', 'workspace');

    const error = await loadWikiSpace(WS_ID, 'handbook', null).catch(
      (caught: unknown) => caught
    );

    expect(error).toBeInstanceOf(WikiAccessError);
    expect(error).toMatchObject({ status: 500 });
    expect(mocks.permissions).not.toHaveBeenCalled();
    expect(mocks.featureFlag).not.toHaveBeenCalled();
    expect(mocks.dbTables).toEqual([]);
    expect(mocks.listPages).not.toHaveBeenCalled();
  });

  it('does not read the ENABLE_WIKI flag for a non-member', async () => {
    taskBoardGuest();
    await expect(loadWikiWorkspace(WS_ID)).rejects.toThrow('not_found');
    expect(mocks.membership).toHaveBeenCalled();
    expect(mocks.featureFlag).not.toHaveBeenCalled();
  });

  it('ignores space roles granted on other spaces', async () => {
    mocks.getWorkspace.mockResolvedValue({ id: WS_ID, joined: true });
    mocks.membership.mockResolvedValue({ ok: true });
    space('restricted-notes', 'restricted');
    mocks.roles = [{ space_id: OTHER_SPACE_ID, role: 'viewer' }];
    await expect(
      loadWikiSpace(WS_ID, 'restricted-notes', null)
    ).rejects.toThrow('not_found');
    expect(mocks.listPages).not.toHaveBeenCalled();
  });

  it('404s a signed-out viewer', async () => {
    mocks.currentUser.mockResolvedValue(null);
    mocks.getWorkspace.mockResolvedValue({ id: WS_ID, joined: false });
    await expect(loadWikiWorkspace(WS_ID)).rejects.toThrow('not_found');
    expect(mocks.membership).not.toHaveBeenCalled();
  });

  it('loads a workspace space and its pages for a member', async () => {
    mocks.getWorkspace.mockResolvedValue({ id: WS_ID, joined: true });
    mocks.membership.mockResolvedValue({ ok: true });
    space('handbook', 'workspace');

    const ctx = await loadWikiSpace(WS_ID, 'handbook', null);

    expect(ctx.viewer).toEqual({
      userId: USER_ID,
      workspaceMember: true,
      canManageDocuments: false,
    });
    expect(ctx.access.canRead).toBe(true);
    expect(ctx.pages).toEqual([{ path: 'secret-runbook' }]);
    expect(mocks.listPages).toHaveBeenCalledWith(SPACE_ID);
  });

  it('404s the whole section when ENABLE_WIKI is off, even for members', async () => {
    mocks.getWorkspace.mockResolvedValue({ id: WS_ID, joined: true });
    mocks.membership.mockResolvedValue({ ok: true });
    mocks.featureFlag.mockResolvedValue(false);
    await expect(loadWikiWorkspace(WS_ID)).rejects.toThrow('not_found');
    expect(mocks.featureFlag).toHaveBeenCalledWith(WS_ID, 'ENABLE_WIKI');
  });
});
