import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getPermissions: vi.fn(),
  user: { id: 'member' },
  verifyWorkspaceMembershipType: vi.fn(),
}));

vi.mock('@tuturuuu/auth/cli-session', () => ({ CLI_APP_TARGET_APP: 'cli' }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: async () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: async () => 'ws-1',
  verifyWorkspaceMembershipType: mocks.verifyWorkspaceMembershipType,
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({
    authError: null,
    supabase: null,
    user: mocks.user,
  }),
}));
vi.mock('@/lib/co-member-display-names', () => ({
  resolveCoMemberDisplayNames: async () => new Map(),
  withCoMemberDisplayName: (user: unknown) => user,
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: NextRequest,
        context: { supabase: unknown; user: typeof mocks.user },
        params: Record<string, string>
      ) => Promise<Response>
    ) =>
    async (
      request: NextRequest,
      context: { params: Promise<Record<string, string>> }
    ) =>
      handler(
        request,
        { supabase: {}, user: mocks.user },
        await context.params
      ),
}));

import { DELETE as unlinkProject } from './[initiativeId]/projects/[projectId]/route';
import { POST as linkProject } from './[initiativeId]/projects/route';
import { DELETE as remove, PUT as update } from './[initiativeId]/route';
import { GET as list, POST as create } from './route';

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const params = {
  initiativeId: 'initiative-1',
  projectId: PROJECT_ID,
  wsId: 'team',
};
const initiative = {
  created_at: '2026-12-01T00:00:00.000Z',
  creator: null,
  description: null,
  id: 'initiative-1',
  name: 'Growth',
  status: 'active',
  task_project_initiatives: [],
  ws_id: 'ws-1',
};

type Handler = (
  request: NextRequest,
  context: { params: Promise<typeof params> }
) => Promise<Response>;

const writes: [string, Handler, string, unknown, number][] = [
  ['create', create as Handler, 'POST', { name: 'Growth' }, 201],
  ['update', update, 'PUT', { name: 'Growth', status: 'active' }, 200],
  ['delete', remove, 'DELETE', undefined, 200],
  ['link a project', linkProject, 'POST', { projectId: PROJECT_ID }, 201],
  ['unlink a project', unlinkProject, 'DELETE', undefined, 200],
];

function send(handler: Handler, method: string, body?: unknown) {
  return handler(
    new NextRequest('http://localhost/initiatives', {
      body: body === undefined ? undefined : JSON.stringify(body),
      method,
    }),
    { params: Promise.resolve(params) }
  );
}

function admin() {
  const query: Record<string, unknown> = {
    order: async () => ({ data: [initiative], error: null }),
    maybeSingle: async () => ({ data: initiative, error: null }),
    single: async () => ({ data: initiative, error: null }),
  };
  for (const name of ['delete', 'eq', 'insert', 'select', 'update']) {
    query[name] = () => query;
  }
  return { from: () => query };
}

describe('task initiative access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createAdminClient.mockResolvedValue(admin());
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
  });

  it.each(writes)(
    'lets a member with manage_projects %s',
    async (_name, handler, method, body, status) => {
      mocks.getPermissions.mockResolvedValue({
        containsPermission: (id: string) => id === 'manage_projects',
      });

      expect((await send(handler, method, body)).status).toBe(status);
      expect(mocks.getPermissions).toHaveBeenCalledWith({
        user: mocks.user,
        wsId: 'ws-1',
      });
    }
  );

  it.each(writes)(
    'does not let other members %s',
    async (_name, handler, method, body) => {
      for (const permissions of [
        { containsPermission: (id: string) => id !== 'manage_projects' },
        null,
      ]) {
        mocks.getPermissions.mockResolvedValue(permissions);

        const response = await send(handler, method, body);

        expect(response.status).toBe(403);
        await expect(response.json()).resolves.toEqual({
          error: "You don't have permission to perform this operation",
        });
      }
      expect(mocks.createAdminClient).not.toHaveBeenCalled();
    }
  );

  it('lets every member read the initiatives', async () => {
    mocks.getPermissions.mockResolvedValue(null);

    const response = await send(list as Handler, 'GET');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject([
      { id: 'initiative-1' },
    ]);
  });
});
