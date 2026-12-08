import { mockIsolatedClient } from '@/lib/app-session-actor.test-fixtures';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE, GET, PATCH } from './route';

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001';
const DOCUMENT_ID = '00000000-0000-4000-8000-000000000002';

const mocks = vi.hoisted(() => ({
  user: true,
  WorkspaceNotFoundError: class WorkspaceNotFoundError extends Error {},
  normalizeWorkspaceId: vi.fn(),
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
    in: vi.fn(),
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
    user: mocks.user && !anonymous ? { id: 'actor-1' } : null,
    authError: null,
  }),
}));

vi.mock('@tuturuuu/supabase/next/server', async (original) => ({
  ...(await original<typeof import('@tuturuuu/supabase/next/server')>()),
  createClient: async (request?: Request) => ({
    anonymous: mockIsolatedClient(request),
    from: mocks.viewerFrom,
  }),
  createAdminClient: async () => ({
    from: mocks.from,
    // No document in these cases backs a meeting.
    schema: () => ({
      from: () => ({
        select: () => ({ in: async () => ({ data: [], error: null }) }),
      }),
    }),
  }),
}));

vi.mock('@tuturuuu/utils/workspace-helper', async (original) => ({
  ...(await original<typeof import('@tuturuuu/utils/workspace-helper')>()),
  WorkspaceNotFoundError: mocks.WorkspaceNotFoundError,
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
  verifyWorkspaceMembershipType: async () => mocks.membership,
  getPermissions: async () => ({
    withoutPermission: () => !mocks.permission,
  }),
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

vi.mock('@tuturuuu/utils/feature-flags/core', () => ({
  getFeatureFlag: async () => mocks.hierarchyEnabled,
}));

vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: async () => {},
}));

const params = {
  params: Promise.resolve({ wsId: WORKSPACE_ID, documentId: DOCUMENT_ID }),
};

function jsonRequest(body: unknown, method = 'PATCH') {
  return new Request(
    `https://example.test/api/v1/workspaces/${WORKSPACE_ID}/documents/${DOCUMENT_ID}`,
    {
      method,
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.normalizeWorkspaceId.mockResolvedValue(WORKSPACE_ID);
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
    data: { id: DOCUMENT_ID, name: 'Spec', owner_id: 'actor-1' },
    error: null,
  });
  mocks.viewerQuery.select.mockReturnValue(mocks.viewerQuery);
  mocks.viewerQuery.in.mockResolvedValue({
    data: [{ user_id: 'actor-1', full_name: 'Ada' }],
    error: null,
  });
});

describe('workspace document detail API', () => {
  it('enforces authentication, membership, lookup failure, and manage_documents on DELETE', async () => {
    const req = () =>
      new Request(
        `https://example.test/api/v1/workspaces/${WORKSPACE_ID}/documents/${DOCUMENT_ID}`,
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
        `https://example.test/api/v1/workspaces/${WORKSPACE_ID}/documents/${DOCUMENT_ID}`,
        { method: 'DELETE' }
      );

    const ok = await DELETE(req(), params);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      message: 'Document deleted successfully',
    });
    expect(mocks.query.delete).toHaveBeenCalledTimes(1);
    expect(mocks.query.eq).toHaveBeenCalledWith('id', DOCUMENT_ID);
    expect(mocks.query.eq).toHaveBeenCalledWith('ws_id', WORKSPACE_ID);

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

    mocks.viewerQuery.in.mockResolvedValueOnce({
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

const call = (
  handler: typeof GET,
  wsId: string,
  documentId: string,
  method = 'GET'
) =>
  handler(
    new Request(
      `https://example.test/api/v1/workspaces/${wsId}/documents/${documentId}`,
      { method, body: method === 'PATCH' ? '{}' : undefined }
    ),
    { params: Promise.resolve({ wsId, documentId }) }
  );

describe('Docs document route identifiers', () => {
  it.each([
    ['GET', GET],
    ['PATCH', PATCH],
    ['DELETE', DELETE],
  ] as const)(
    'answers 404 for a non-UUID document id on %s before any read',
    async (method, handler) => {
      const response = await call(handler, 'acme', 'not-a-uuid', method);
      expect(response.status).toBe(404);
      expect(mocks.from).not.toHaveBeenCalled();
    }
  );

  it('answers 404 for an unknown workspace handle', async () => {
    mocks.normalizeWorkspaceId.mockResolvedValueOnce('unknown-slug');
    const response = await call(GET, 'unknown-slug', DOCUMENT_ID);
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      message: 'Workspace not found',
    });
  });

  it('answers 404 when the personal workspace is missing', async () => {
    mocks.normalizeWorkspaceId.mockRejectedValueOnce(
      new mocks.WorkspaceNotFoundError('Personal workspace not found')
    );
    expect((await call(GET, 'personal', DOCUMENT_ID)).status).toBe(404);
  });

  it('keeps other workspace resolution failures as server errors', async () => {
    mocks.normalizeWorkspaceId.mockRejectedValueOnce(new Error('offline'));
    await expect(call(GET, 'acme', DOCUMENT_ID)).rejects.toThrow('offline');
  });

  it('deletes a UUID document inside the resolved workspace', async () => {
    const response = await call(DELETE, 'acme', DOCUMENT_ID, 'DELETE');
    expect(response.status).toBe(200);
    expect(mocks.query.eq).toHaveBeenCalledWith('id', DOCUMENT_ID);
    expect(mocks.query.eq).toHaveBeenCalledWith('ws_id', WORKSPACE_ID);
  });
});

describe('Docs document PATCH version precondition', () => {
  const BASE = '2026-12-08T04:00:00.123456+00:00';
  const NEWER = '2026-12-08T04:00:05.654321+00:00';

  it('writes only while the row still carries the base version', async () => {
    mocks.query.maybeSingle.mockResolvedValueOnce({
      data: { id: DOCUMENT_ID, updated_at: NEWER },
      error: null,
    });

    const response = await PATCH(
      jsonRequest({ content: 'mine', base_updated_at: BASE }),
      params
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      message: 'Document updated successfully',
      updated_at: NEWER,
    });
    expect(mocks.query.update).toHaveBeenCalledWith({ content: 'mine' });
    expect(mocks.query.eq).toHaveBeenCalledWith('updated_at', BASE);
    expect(mocks.query.eq).toHaveBeenCalledWith('ws_id', WORKSPACE_ID);
  });

  it('answers 409 with the current version when another save landed first', async () => {
    mocks.query.maybeSingle
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: { updated_at: NEWER }, error: null });

    const response = await PATCH(
      jsonRequest({ content: 'stale', base_updated_at: BASE }),
      params
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      code: 'DOCUMENT_VERSION_CONFLICT',
      message: 'The document changed after this copy was loaded',
      updated_at: NEWER,
    });
    // The stale body was offered to one conditional UPDATE and nothing else.
    expect(mocks.query.update).toHaveBeenCalledTimes(1);
  });

  it('keeps a missing document a plain 404 when a base version is sent', async () => {
    mocks.query.maybeSingle
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: null });

    const response = await PATCH(
      jsonRequest({ content: 'gone', base_updated_at: BASE }),
      params
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: 'Document not found',
    });
  });

  it('fails closed when the version read errors', async () => {
    mocks.query.maybeSingle
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'offline' } });

    const response = await PATCH(
      jsonRequest({ content: 'x', base_updated_at: BASE }),
      params
    );
    expect(response.status).toBe(500);
  });

  it('leaves writes without a base version unconditional', async () => {
    expect((await PATCH(jsonRequest({ name: 'Plan' }), params)).status).toBe(
      200
    );
    expect(mocks.query.eq).not.toHaveBeenCalledWith(
      'updated_at',
      expect.anything()
    );
  });

  it('rejects a malformed base version and a base with no fields', async () => {
    expect(
      (
        await PATCH(
          jsonRequest({ content: 'x', base_updated_at: 'yesterday' }),
          params
        )
      ).status
    ).toBe(400);
    expect(
      (await PATCH(jsonRequest({ base_updated_at: BASE }), params)).status
    ).toBe(400);
    expect(mocks.query.update).not.toHaveBeenCalled();
  });
});
