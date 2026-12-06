import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  flagEnabled: vi.fn(),
  workspace: vi.fn(),
  lookups: [] as unknown[],
  authOptions: [] as unknown[],
}));

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, connection: vi.fn() };
});
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (
    handler: (
      request: Request,
      context: { user: unknown },
      params: unknown
    ) => Promise<Response>,
    options: unknown
  ) => {
    mocks.authOptions.push(options);
    return async (request: Request, route: { params: Promise<unknown> }) => {
      const access = await mocks.access();
      if (!access.ok) return access.response;
      return handler(request, { user: access.user }, await route.params);
    };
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
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({
    from: () => ({
      select: () => ({
        eq: (_column: string, id: string) => {
          mocks.lookups.push(id);
          return { maybeSingle: () => mocks.workspace(id) };
        },
      }),
    }),
  })),
}));

import { GET } from './route';

const WS = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const PARTNER = '6b3a2d8e-1f4c-4a5b-9c7d-2e8f0a1b3c4d';
const PERSONAL = '9d1c2b3a-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const get = (granteeWsId: string, query = 'resourceType=research_project') =>
  GET(new NextRequest(`http://localhost/api?${query}`), {
    params: Promise.resolve({ wsId: WS, granteeWsId }),
  });

function access(manage = true) {
  mocks.access.mockResolvedValue({
    ok: true,
    user: { id: 'u' },
    permissions: {
      wsId: WS,
      withoutPermission: (permission: string) =>
        !(manage && permission === 'manage_workspace_members'),
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.lookups.length = 0;
  access();
  mocks.flagEnabled.mockResolvedValue(true);
  mocks.workspace.mockImplementation(async (id: string) => {
    if (id === PARTNER)
      return {
        data: { id, name: 'Partner', avatar_url: null, personal: false },
        error: null,
      };
    if (id === PERSONAL)
      return {
        data: { id, name: 'Someone', avatar_url: null, personal: true },
        error: null,
      };
    return { data: null, error: null };
  });
});

describe('GET share target by id', () => {
  it('returns only the display identity of an available workspace', async () => {
    const response = await get(PARTNER);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: { id: PARTNER, name: 'Partner', avatarUrl: null },
    });
  });

  it('answers unknown, personal, owner and malformed ids identically', async () => {
    const responses = await Promise.all(
      [
        '2f3e4d5c-6b7a-4980-8a1b-2c3d4e5f6a7b',
        PERSONAL,
        WS,
        'not-a-workspace',
      ].map((id) => get(id))
    );
    const bodies = await Promise.all(responses.map((r) => r.json()));
    for (const response of responses) expect(response.status).toBe(404);
    for (const body of bodies) expect(body).toEqual(bodies[0]);
    expect(bodies[0].code).toBe('RESOURCE_GRANT_GRANTEE_UNAVAILABLE');
    expect(mocks.lookups).not.toContain('not-a-workspace');
  });

  it('resolves ids only for managers while the flag is on', async () => {
    access(false);
    expect((await get(PARTNER)).status).toBe(403);
    access();
    mocks.flagEnabled.mockResolvedValue(false);
    expect((await get(PARTNER)).status).toBe(404);
    expect((await get(PARTNER, 'resourceType=other')).status).toBe(400);
    expect(mocks.lookups).toEqual([]);
  });

  it('rate-limits lookups', () => {
    expect(mocks.authOptions[0]).toMatchObject({
      rateLimit: { windowMs: 60_000, maxRequests: 30 },
    });
  });
});
