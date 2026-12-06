import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  flagEnabled: vi.fn(),
  members: vi.fn(),
  filters: [] as unknown[][],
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
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => {
    const chain = {
      eq: (...args: unknown[]) => (mocks.filters.push(['eq', ...args]), chain),
      neq: (...args: unknown[]) => (
        mocks.filters.push(['neq', ...args]),
        chain
      ),
      limit: () => mocks.members(),
    };
    return { from: () => ({ select: () => chain }) };
  }),
}));

import { GET } from './route';

const WS = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const USER = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const get = (query = 'resourceType=research_project') =>
  GET(new NextRequest(`http://localhost/api?${query}`), {
    params: Promise.resolve({ wsId: WS }),
  });

function access(manage = true) {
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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.filters.length = 0;
  access();
  mocks.flagEnabled.mockResolvedValue(true);
  mocks.members.mockResolvedValue({
    data: [
      {
        workspaces: {
          id: 'b',
          name: 'Beta',
          avatar_url: null,
          personal: false,
        },
      },
      {
        workspaces: { id: 'p', name: 'Mine', avatar_url: null, personal: true },
      },
      {
        workspaces: {
          id: 'a',
          name: 'Alpha',
          avatar_url: null,
          personal: false,
        },
      },
    ],
    error: null,
  });
});

describe('GET resource grant share targets', () => {
  it('offers the manager their other team workspaces, sorted by name', async () => {
    const response = await get();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.map((w: { id: string }) => w.id)).toEqual(['a', 'b']);
    expect(mocks.filters).toEqual([
      ['eq', 'user_id', USER],
      ['eq', 'type', 'MEMBER'],
      ['neq', 'ws_id', WS],
    ]);
  });

  it('refuses non-managers, unknown types and flag-off workspaces', async () => {
    access(false);
    expect((await get()).status).toBe(403);
    access();
    expect((await get('resourceType=drive_file')).status).toBe(400);
    mocks.flagEnabled.mockResolvedValue(false);
    expect((await get()).status).toBe(404);
    expect(mocks.members).not.toHaveBeenCalled();
  });
});
