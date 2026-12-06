import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  flagEnabled: vi.fn(),
  readReceived: vi.fn(),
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
  readReceivedResourceGrants: mocks.readReceived,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({
    from: () => ({
      select: () => ({ in: async () => ({ data: [], error: null }) }),
    }),
  })),
}));

import { GET } from './route';

const OWNER = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const WS = '6b3a2d8e-1f4c-4a5b-9c7d-2e8f0a1b3c4d';
const day = 86_400_000;
const grant = (id: string, expiresIn: number) => ({
  id,
  resource_type: 'research_project',
  resource_id: 'lumen',
  owner_ws_id: OWNER,
  grantee_ws_id: WS,
  role: 'viewer',
  expires_at: new Date(Date.now() + expiresIn).toISOString(),
  created_by: null,
  created_at: new Date(Date.now() - 2 * day).toISOString(),
  updated_at: null,
  revoked_at: null,
});
const get = () =>
  GET(new NextRequest('http://localhost/api'), {
    params: Promise.resolve({ wsId: WS }),
  });

function member(membershipType: 'MEMBER' | 'GUEST' = 'MEMBER') {
  mocks.access.mockResolvedValue({
    ok: true,
    user: { id: 'u' },
    permissions: { wsId: WS, membershipType, withoutPermission: () => true },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  member();
  mocks.flagEnabled.mockResolvedValue(true);
  mocks.readReceived.mockResolvedValue({
    available: true,
    data: [grant('live', day), grant('expired', -day)],
    error: null,
  });
});

describe('GET received resource grants', () => {
  it('lists only live grants made to this workspace, read-only', async () => {
    const response = await get();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.canManage).toBe(false);
    expect(body.data.map((g: { id: string }) => g.id)).toEqual(['live']);
    expect(mocks.readReceived).toHaveBeenCalledWith(expect.anything(), {
      granteeWsId: WS,
      resourceTypes: ['research_project'],
    });
  });

  it('answers 404 to guests and while the flag is off', async () => {
    member('GUEST');
    expect((await get()).status).toBe(404);
    member();
    mocks.flagEnabled.mockResolvedValue(false);
    expect((await get()).status).toBe(404);
    expect(mocks.readReceived).not.toHaveBeenCalled();
  });

  it('reports the feature off before the migration', async () => {
    mocks.readReceived.mockResolvedValue({
      available: false,
      data: [],
      error: null,
    });
    const body = await (await get()).json();
    expect(body).toMatchObject({ available: false, data: [] });
  });
});
