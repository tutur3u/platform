import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  flagEnabled: vi.fn(),
  readOne: vi.fn(),
  update: vi.fn(),
  revoke: vi.fn(),
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: Request,
        context: { user: unknown },
        params: unknown
      ) => Promise<Response>
    ) =>
    async (request: Request, route: { params: Promise<unknown> }) => {
      const access = await mocks.access();
      if (!access.ok) return access.response;
      return handler(request, { user: access.user }, await route.params);
    },
}));
vi.mock('@/legacy-api-routes/v1/users/me/session-auth', () => ({
  CURRENT_USER_APP_SESSION_AUTH: {},
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => (await mocks.access()).permissions ?? null,
}));
vi.mock('@tuturuuu/internal-api/resource-grants-server', async (orig) => ({
  ...(await orig<
    typeof import('@tuturuuu/internal-api/resource-grants-server')
  >()),
  isResourceGrantOwnerEnabled: (
    _admin: unknown,
    wsId: string,
    resourceType: string
  ) => mocks.flagEnabled({ wsId, resourceType }),
  readOwnedResourceGrant: mocks.readOne,
  updateResourceGrantRow: mocks.update,
  revokeResourceGrantRow: mocks.revoke,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({
    from: () => ({
      select: () => ({ in: async () => ({ data: [], error: null }) }),
    }),
  })),
}));

import { DELETE, PATCH } from './route';

const WS = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const PARTNER = '6b3a2d8e-1f4c-4a5b-9c7d-2e8f0a1b3c4d';
const USER = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const GRANT = 'a3f0c1d2-0000-4000-8000-000000000001';
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString();
const params = (grantId = GRANT) => ({
  params: Promise.resolve({ wsId: 'personal', grantId }),
});

const row = {
  id: GRANT,
  resource_type: 'research_project',
  resource_id: 'lumen',
  owner_ws_id: WS,
  grantee_ws_id: PARTNER,
  role: 'reviewer',
  expires_at: inDays(30),
  created_by: USER,
  created_at: new Date().toISOString(),
  updated_at: null,
  revoked_at: null,
};

function grantAccess({ manage = true } = {}) {
  mocks.access.mockResolvedValue({
    ok: true,
    user: { id: USER },
    permissions: {
      wsId: WS,
      withoutPermission: (permission: string) =>
        !(manage && permission === 'manage_workspace_members'),
    },
  });
}

const patch = (body: unknown, grantId?: string) =>
  PATCH(
    new NextRequest('http://localhost/api', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
    params(grantId)
  );
const revoke = (grantId?: string) =>
  DELETE(
    new NextRequest('http://localhost/api', { method: 'DELETE' }),
    params(grantId)
  );

beforeEach(() => {
  vi.clearAllMocks();
  grantAccess();
  mocks.flagEnabled.mockResolvedValue(true);
  mocks.readOne.mockResolvedValue({ available: true, data: row, error: null });
  mocks.update.mockResolvedValue({ ok: true, row: { ...row, role: 'editor' } });
  mocks.revoke.mockResolvedValue({
    ok: true,
    row: { ...row, revoked_at: new Date().toISOString() },
  });
});

describe('PATCH resource grant', () => {
  it('changes the role of a grant read through the owner workspace', async () => {
    const response = await patch({ role: 'editor' });
    expect(response.status).toBe(200);
    expect((await response.json()).data.role).toBe('editor');
    expect(mocks.readOne).toHaveBeenCalledWith(expect.anything(), {
      ownerWsId: WS,
      grantId: GRANT,
    });
    expect(mocks.update).toHaveBeenCalledWith(expect.anything(), {
      actorId: USER,
      ownerWsId: WS,
      grantId: GRANT,
      role: 'editor',
      expiresAt: undefined,
    });
  });

  it('answers 404 for a grant of another workspace (IDOR)', async () => {
    mocks.readOne.mockResolvedValue({
      available: true,
      data: null,
      error: null,
    });
    expect((await patch({ role: 'owner' })).status).toBe(404);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('answers 404 for a malformed grant id without a lookup', async () => {
    expect((await patch({ role: 'owner' }, 'not-a-uuid')).status).toBe(404);
    expect(mocks.readOne).not.toHaveBeenCalled();
  });

  it('refuses members without the management permission', async () => {
    grantAccess({ manage: false });
    expect((await patch({ role: 'owner' })).status).toBe(403);
    expect(mocks.readOne).not.toHaveBeenCalled();
  });

  it('refuses changes to a revoked grant', async () => {
    mocks.readOne.mockResolvedValue({
      available: true,
      data: { ...row, revoked_at: new Date().toISOString() },
      error: null,
    });
    const response = await patch({ role: 'owner' });
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe('RESOURCE_GRANT_REVOKED');
  });

  it('keeps partner expiry rules on extension', async () => {
    const cleared = await patch({ expiresAt: null });
    expect((await cleared.json()).code).toBe('RESOURCE_GRANT_EXPIRY_REQUIRED');
    const far = await patch({ expiresAt: inDays(400) });
    expect((await far.json()).code).toBe('RESOURCE_GRANT_EXPIRY_TOO_FAR');
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('rejects immutable fields and empty updates', async () => {
    expect((await patch({ granteeWsId: WS })).status).toBe(400);
    expect((await patch({})).status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('answers 404 while the flag is off and 503 before the migration', async () => {
    mocks.flagEnabled.mockResolvedValueOnce(false);
    expect((await patch({ role: 'owner' })).status).toBe(404);
    mocks.readOne.mockResolvedValueOnce({
      available: false,
      data: null,
      error: null,
    });
    expect((await patch({ role: 'owner' })).status).toBe(503);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

describe('DELETE resource grant', () => {
  it('revokes as the resolved actor', async () => {
    const response = await revoke();
    expect(response.status).toBe(200);
    expect((await response.json()).data.status).toBe('revoked');
    expect(mocks.revoke).toHaveBeenCalledWith(expect.anything(), {
      actorId: USER,
      ownerWsId: WS,
      grantId: GRANT,
    });
  });

  it('refuses members without the management permission', async () => {
    grantAccess({ manage: false });
    expect((await revoke()).status).toBe(403);
    expect(mocks.revoke).not.toHaveBeenCalled();
  });

  it('maps a database actor refusal to 403', async () => {
    mocks.revoke.mockResolvedValue({ ok: false, reason: 'forbidden' });
    expect((await revoke()).status).toBe(403);
  });
});
