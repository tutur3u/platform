import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE, GET, PATCH } from './route';

const mocks = vi.hoisted(() => ({
  user: true,
  membership: { ok: true as boolean, error: undefined as string | undefined },
  permission: true,
  hierarchyEnabled: false,
  from: vi.fn(),
  viewerFrom: vi.fn(),
  query: {
    select: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(),
  },
  viewerQuery: {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(),
  },
}));

vi.mock('server-only', () => ({}));

vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    user: mocks.user ? { id: 'actor-1' } : null,
    authError: null,
  }),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({ from: mocks.viewerFrom }),
  createAdminClient: async () => ({ from: mocks.from }),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async () => 'ws-1',
  verifyWorkspaceMembershipType: async () => mocks.membership,
  getPermissions: async () => ({
    withoutPermission: () => !mocks.permission,
  }),
}));

vi.mock('@tuturuuu/utils/feature-flags/core', () => ({
  getFeatureFlag: async () => mocks.hierarchyEnabled,
}));

vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: async () => {},
}));

const params = {
  params: Promise.resolve({ wsId: 'ws-1', documentId: 'doc-1' }),
};

function jsonRequest(body: unknown, method = 'PATCH') {
  return new Request(
    'https://example.test/api/v1/workspaces/ws-1/documents/doc-1',
    {
      method,
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

describe('workspace document detail API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = true;
    mocks.membership = { ok: true, error: undefined };
    mocks.permission = true;
    mocks.hierarchyEnabled = false;
    mocks.from.mockReturnValue(mocks.query);
    mocks.viewerFrom.mockReturnValue(mocks.viewerQuery);
    for (const key of ['select', 'update', 'delete', 'eq'] as const) {
      mocks.query[key].mockReturnValue(mocks.query);
    }
    mocks.query.maybeSingle.mockResolvedValue({
      data: { id: 'doc-1', name: 'Spec', owner_id: 'actor-1' },
      error: null,
    });
    mocks.viewerQuery.select.mockReturnValue(mocks.viewerQuery);
    mocks.viewerQuery.eq.mockReturnValue(mocks.viewerQuery);
    mocks.viewerQuery.maybeSingle.mockResolvedValue({
      data: { user_id: 'actor-1', full_name: 'Ada' },
      error: null,
    });
  });

  it('enforces authentication, membership, lookup failure, and manage_documents on DELETE', async () => {
    const req = () =>
      new Request(
        'https://example.test/api/v1/workspaces/ws-1/documents/doc-1',
        { method: 'DELETE' }
      );

    mocks.user = false;
    expect((await DELETE(req(), params)).status).toBe(401);

    mocks.user = true;
    mocks.membership = { ok: false, error: undefined };
    expect((await DELETE(req(), params)).status).toBe(403);

    mocks.membership = { ok: false, error: 'membership_lookup_failed' };
    expect((await DELETE(req(), params)).status).toBe(500);

    mocks.membership = { ok: true, error: undefined };
    mocks.permission = false;
    expect((await DELETE(req(), params)).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('deletes a workspace-scoped document and maps missing rows and DB errors', async () => {
    const req = () =>
      new Request(
        'https://example.test/api/v1/workspaces/ws-1/documents/doc-1',
        { method: 'DELETE' }
      );

    const ok = await DELETE(req(), params);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      message: 'Document deleted successfully',
    });
    expect(mocks.query.delete).toHaveBeenCalledTimes(1);
    expect(mocks.query.eq).toHaveBeenCalledWith('id', 'doc-1');
    expect(mocks.query.eq).toHaveBeenCalledWith('ws_id', 'ws-1');

    mocks.query.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect((await DELETE(req(), params)).status).toBe(404);

    mocks.query.maybeSingle.mockResolvedValueOnce({
      data: null,
      error: { message: 'constraint failed' },
    });
    expect((await DELETE(req(), params)).status).toBe(400);
  });

  it('maps not-found, DB, membership, and owner lookup errors on GET and PATCH', async () => {
    mocks.query.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect(
      (await GET(new Request('https://example.test'), params)).status
    ).toBe(404);

    mocks.viewerQuery.maybeSingle.mockResolvedValueOnce({
      data: null,
      error: { message: 'rls failed' },
    });
    expect(
      (await GET(new Request('https://example.test'), params)).status
    ).toBe(500);

    mocks.query.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect((await PATCH(jsonRequest({ name: 'Missing' }), params)).status).toBe(
      404
    );

    mocks.query.maybeSingle.mockResolvedValueOnce({
      data: null,
      error: { message: 'update rejected' },
    });
    expect((await PATCH(jsonRequest({ name: 'Broken' }), params)).status).toBe(
      400
    );

    mocks.membership = { ok: false, error: 'membership_lookup_failed' };
    expect((await PATCH(jsonRequest({ name: 'Err' }), params)).status).toBe(
      500
    );
  });
});
