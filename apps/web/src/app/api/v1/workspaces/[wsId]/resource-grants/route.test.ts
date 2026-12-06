import { NextResponse } from 'next/server';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  flagEnabled: vi.fn(),
  readOwned: vi.fn(),
  insert: vi.fn(),
  grantee: vi.fn(),
  workspaces: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, connection: vi.fn() };
});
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
  readOwnedResourceGrants: mocks.readOwned,
  insertResourceGrant: mocks.insert,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({
    from: () => ({
      select: (columns: string) =>
        columns === 'id,name,avatar_url,personal'
          ? { eq: () => ({ maybeSingle: mocks.grantee }) }
          : { in: mocks.workspaces },
    }),
  })),
}));

import { GET, POST } from './route';

const WS = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const PARTNER = '6b3a2d8e-1f4c-4a5b-9c7d-2e8f0a1b3c4d';
const ROOT = '00000000-0000-0000-0000-000000000000';
const USER = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const params = { params: Promise.resolve({ wsId: 'personal' }) };
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString();

const row = {
  id: 'a3f0c1d2-0000-4000-8000-000000000001',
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
      membershipType: 'MEMBER',
      withoutPermission: (permission: string) =>
        !(manage && permission === 'manage_workspace_members'),
    },
  });
}

const list = (query = 'resourceType=research_project&resourceId=lumen') =>
  GET(new NextRequest(`http://localhost/api?${query}`), params);
const create = (body: unknown) =>
  POST(
    new NextRequest('http://localhost/api', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    params
  );
const validBody = {
  resourceType: 'research_project',
  resourceId: 'lumen',
  granteeWsId: PARTNER,
  role: 'reviewer',
  expiresAt: inDays(30),
};

beforeEach(() => {
  vi.clearAllMocks();
  grantAccess();
  mocks.flagEnabled.mockResolvedValue(true);
  mocks.readOwned.mockResolvedValue({
    available: true,
    data: [row],
    error: null,
  });
  mocks.insert.mockResolvedValue({ ok: true, row });
  mocks.grantee.mockResolvedValue({
    data: { id: PARTNER, personal: false },
    error: null,
  });
  mocks.workspaces.mockResolvedValue({
    data: [
      { id: PARTNER, name: 'Partner', avatar_url: null },
      { id: WS, name: 'Owner', avatar_url: null },
    ],
    error: null,
  });
});

describe('GET resource grants', () => {
  it('lists the grants of the resolved owner workspace for a manager', async () => {
    const response = await list();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.available).toBe(true);
    expect(body.canManage).toBe(true);
    expect(body.data[0]).toMatchObject({
      granteeWsId: PARTNER,
      grantee: { name: 'Partner' },
      status: 'active',
    });
    expect(mocks.readOwned).toHaveBeenCalledWith(expect.anything(), {
      ownerWsId: WS,
      resourceType: 'research_project',
      resourceId: 'lumen',
    });
  });

  it('returns the session denial unchanged', async () => {
    const denied = NextResponse.json({}, { status: 401 });
    mocks.access.mockResolvedValue({ ok: false, response: denied });
    expect(await list()).toBe(denied);
    expect(mocks.readOwned).not.toHaveBeenCalled();
  });

  it('answers 403 to users outside the workspace', async () => {
    mocks.access.mockResolvedValue({
      ok: true,
      user: { id: USER },
      permissions: null,
    });
    expect((await list()).status).toBe(403);
    expect((await create(validBody)).status).toBe(403);
    expect(mocks.readOwned).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('hides grants from members without the management permission', async () => {
    grantAccess({ manage: false });
    const response = await list();
    expect(response.status).toBe(403);
    expect(mocks.readOwned).not.toHaveBeenCalled();
  });

  it('answers 404 while the research_app flag is off', async () => {
    mocks.flagEnabled.mockResolvedValue(false);
    expect((await list()).status).toBe(404);
    expect(mocks.flagEnabled).toHaveBeenCalledWith({
      wsId: WS,
      resourceType: 'research_project',
    });
    expect(mocks.readOwned).not.toHaveBeenCalled();
  });

  it('rejects unknown resource types and malformed ids', async () => {
    expect((await list('resourceType=drive_file&resourceId=x')).status).toBe(
      400
    );
    expect(
      (await list('resourceType=research_project&resourceId=../x')).status
    ).toBe(400);
  });

  it('reports the feature off instead of failing before the migration', async () => {
    mocks.readOwned.mockResolvedValue({
      available: false,
      data: [],
      error: null,
    });
    const response = await list();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      available: false,
      canManage: false,
      data: [],
    });
  });
});

describe('POST resource grants', () => {
  it('creates a grant as the resolved actor in the resolved owner workspace', async () => {
    const response = await create(validBody);
    expect(response.status).toBe(201);
    expect(mocks.insert).toHaveBeenCalledWith(expect.anything(), {
      actorId: USER,
      ownerWsId: WS,
      resourceType: 'research_project',
      resourceId: 'lumen',
      granteeWsId: PARTNER,
      role: 'reviewer',
      expiresAt: validBody.expiresAt,
    });
  });

  it('refuses members without the management permission', async () => {
    grantAccess({ manage: false });
    expect((await create(validBody)).status).toBe(403);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('rejects an owner workspace supplied in the body', async () => {
    const response = await create({ ...validBody, ownerWsId: PARTNER });
    expect(response.status).toBe(400);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...validBody, expiresAt: null }, 'RESOURCE_GRANT_EXPIRY_REQUIRED'],
    [{ ...validBody, expiresAt: inDays(-1) }, 'RESOURCE_GRANT_EXPIRY_IN_PAST'],
    [{ ...validBody, expiresAt: inDays(400) }, 'RESOURCE_GRANT_EXPIRY_TOO_FAR'],
    [{ ...validBody, granteeWsId: WS }, 'RESOURCE_GRANT_SELF_GRANT'],
    [{ ...validBody, role: 'admin' }, 'RESOURCE_GRANT_INVALID'],
  ])('rejects %o with %s', async (body, code) => {
    const response = await create(body);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe(code);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('allows an open-ended grant to the internal workspace', async () => {
    mocks.grantee.mockResolvedValue({
      data: { id: ROOT, personal: false },
      error: null,
    });
    const response = await create({
      ...validBody,
      granteeWsId: ROOT,
      expiresAt: null,
    });
    expect(response.status).toBe(201);
  });

  it('refuses unknown and personal grantees with one generic error', async () => {
    mocks.grantee.mockResolvedValueOnce({ data: null, error: null });
    const unknown = await create(validBody);
    mocks.grantee.mockResolvedValueOnce({
      data: { id: PARTNER, personal: true },
      error: null,
    });
    const personal = await create(validBody);
    expect(unknown.status).toBe(404);
    expect(personal.status).toBe(404);
    expect(await unknown.json()).toEqual(await personal.json());
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it.each([
    ['conflict', 409],
    ['forbidden', 403],
    ['invalid', 400],
    ['unavailable', 503],
    ['error', 500],
  ] as const)('maps a %s store failure to %i', async (reason, status) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.insert.mockResolvedValue({ ok: false, reason, error: { code: 'x' } });
    expect((await create(validBody)).status).toBe(status);
  });
});
