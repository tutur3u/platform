import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE } from './[userId]/route';
import { POST } from './route';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const GROUP_ID = '22222222-2222-4222-8222-222222222222';
const USER_1 = '33333333-3333-4333-8333-333333333333';
const USER_2 = '44444444-4444-4444-8444-444444444444';
const ACTOR_ID = '55555555-5555-4555-8555-555555555555';

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  admin: vi.fn(),
  permissions: vi.fn(),
  revalidate: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-auth', () => ({
  getUserGroupRoutePermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-helpers', () => ({
  hasUserGroupInWorkspace: vi.fn(),
  resolveRequestActorAuthUid: mocks.actor,
  resolveUserGroupRouteWorkspaceId: async () => WS_ID,
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/revalidate', () => ({
  revalidateUserGroupCache: mocks.revalidate,
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/server-data', () => ({
  getGroupMembersPage: vi.fn(),
}));
vi.mock(
  '@tuturuuu/users-core/lib/user-groups/contacts-route-read-scope',
  () => ({
    // Group reach has its own tests in users/groups/contacts-read-scope.test.ts.
    canReachGroupForMemberChange: async () => true,
    getGroupRouteReadScope: vi.fn(),
  })
);

function makePermissions(...granted: string[]) {
  const set = new Set(granted);
  return {
    containsPermission: (perm: string) => set.has(perm),
    withoutPermission: (perm: string) => !set.has(perm),
  };
}

function makePostRequest(body: unknown) {
  return new Request(
    `https://tuturuuu.com/api/v1/workspaces/${WS_ID}/user-groups/${GROUP_ID}/members`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
}

function makeDeleteRequest() {
  return new Request(
    `https://tuturuuu.com/api/v1/workspaces/${WS_ID}/user-groups/${GROUP_ID}/members/${USER_1}`,
    { method: 'DELETE' }
  );
}

describe('user-groups/[groupId]/members routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.actor.mockResolvedValue(ACTOR_ID);
    mocks.rpc.mockResolvedValue({ data: { user_id: USER_1 }, error: null });
    mocks.admin.mockResolvedValue({
      schema: () => ({ rpc: mocks.rpc }),
    });
  });

  describe('POST', () => {
    it('allows update_user_groups without manage_courses to add STUDENT members', async () => {
      mocks.permissions.mockResolvedValue(
        makePermissions('update_user_groups')
      );

      const response = await POST(
        makePostRequest({ memberIds: [USER_1, USER_2], role: 'STUDENT' }),
        { params: Promise.resolve({ wsId: WS_ID, groupId: GROUP_ID }) }
      );

      expect(response.status).toBe(200);
      expect(mocks.rpc).toHaveBeenCalledWith(
        'admin_upsert_workspace_user_group_members_with_audit_actor',
        {
          p_ws_id: WS_ID,
          p_group_id: GROUP_ID,
          p_user_ids: [USER_1, USER_2],
          p_role: 'STUDENT',
          p_actor_auth_uid: ACTOR_ID,
        }
      );
      expect(mocks.revalidate).toHaveBeenCalledWith(GROUP_ID);
    });

    it('leaves the decision about managers to the database', async () => {
      mocks.permissions.mockResolvedValue(
        makePermissions('update_user_groups')
      );

      const response = await POST(
        makePostRequest({ memberIds: [USER_1], role: 'TEACHER' }),
        { params: Promise.resolve({ wsId: WS_ID, groupId: GROUP_ID }) }
      );

      expect(response.status).toBe(200);
      expect(mocks.rpc).toHaveBeenCalledWith(
        'admin_upsert_workspace_user_group_members_with_audit_actor',
        {
          p_ws_id: WS_ID,
          p_group_id: GROUP_ID,
          p_user_ids: [USER_1],
          p_role: 'TEACHER',
          p_actor_auth_uid: ACTOR_ID,
        }
      );
    });

    it('denies a new manager without any right to change groups', async () => {
      mocks.permissions.mockResolvedValue(
        makePermissions('view_user_groups', 'manage_payroll')
      );

      const response = await POST(
        makePostRequest({ memberIds: [USER_1], role: 'TEACHER' }),
        { params: Promise.resolve({ wsId: WS_ID, groupId: GROUP_ID }) }
      );

      expect(response.status).toBe(403);
      expect((await response.json()).code).toBe(
        'GROUP_UPDATE_PERMISSION_REQUIRED'
      );
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('allows manage_courses holder to assign TEACHER members', async () => {
      mocks.permissions.mockResolvedValue(makePermissions('manage_courses'));

      const response = await POST(
        makePostRequest({ memberIds: [USER_1], role: 'TEACHER' }),
        { params: Promise.resolve({ wsId: WS_ID, groupId: GROUP_ID }) }
      );

      expect(response.status).toBe(200);
      expect(mocks.rpc).toHaveBeenCalledWith(
        'admin_upsert_workspace_user_group_members_with_audit_actor',
        expect.objectContaining({ p_role: 'TEACHER' })
      );
    });

    it('denies members with neither update_user_groups nor manage_courses', async () => {
      mocks.permissions.mockResolvedValue(makePermissions('view_user_groups'));

      const response = await POST(
        makePostRequest({ memberIds: [USER_1], role: 'STUDENT' }),
        { params: Promise.resolve({ wsId: WS_ID, groupId: GROUP_ID }) }
      );

      expect(response.status).toBe(403);
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('maps DB 42501 course-permission denial to HTTP 403 with a clear message, never 500', async () => {
      mocks.permissions.mockResolvedValue(
        makePermissions('update_user_groups')
      );
      mocks.rpc.mockResolvedValue({
        data: null,
        error: {
          code: '42501',
          message: 'course membership requires manage_courses',
        },
      });

      const response = await POST(
        makePostRequest({ memberIds: [USER_1], role: 'STUDENT' }),
        { params: Promise.resolve({ wsId: WS_ID, groupId: GROUP_ID }) }
      );
      const json = await response.json();

      expect(response.status).toBe(403);
      expect(json.message).toMatch(/course management permission/i);
      expect(json.message).not.toBe('Error adding new members to group');
    });

    it('maps DB 42501 workspace mismatch to HTTP 403 with a clear message', async () => {
      mocks.permissions.mockResolvedValue(
        makePermissions('update_user_groups')
      );
      mocks.rpc.mockResolvedValue({
        data: null,
        error: {
          code: '42501',
          message: 'user_group_member_workspace_mismatch',
        },
      });

      const response = await POST(
        makePostRequest({ memberIds: [USER_1], role: 'STUDENT' }),
        { params: Promise.resolve({ wsId: WS_ID, groupId: GROUP_ID }) }
      );
      const json = await response.json();

      expect(response.status).toBe(403);
      expect(json.message).toMatch(/not in this workspace/i);
    });

    it('returns HTTP 500 only for unexpected non-42501 database errors', async () => {
      mocks.permissions.mockResolvedValue(
        makePermissions('update_user_groups')
      );
      mocks.rpc.mockResolvedValue({
        data: null,
        error: { code: 'XX000', message: 'internal failure' },
      });

      const response = await POST(
        makePostRequest({ memberIds: [USER_1], role: 'STUDENT' }),
        { params: Promise.resolve({ wsId: WS_ID, groupId: GROUP_ID }) }
      );

      expect(response.status).toBe(500);
    });

    it('defaults omitted role to STUDENT and maps user_group_not_found 42501 to HTTP 403', async () => {
      mocks.permissions.mockResolvedValue(
        makePermissions('update_user_groups')
      );
      mocks.rpc.mockResolvedValue({
        data: null,
        error: { code: '42501', message: 'user_group_not_found' },
      });

      const response = await POST(makePostRequest({ memberIds: [USER_1] }), {
        params: Promise.resolve({ wsId: WS_ID, groupId: GROUP_ID }),
      });
      const json = await response.json();

      expect(mocks.rpc).toHaveBeenCalledWith(
        'admin_upsert_workspace_user_group_members_with_audit_actor',
        expect.objectContaining({ p_role: 'STUDENT' })
      );
      expect(response.status).toBe(403);
      expect(json.message).toMatch(/not found or inaccessible/i);
    });
  });

  describe('DELETE', () => {
    it('allows update_user_groups without manage_courses to invoke student removal', async () => {
      mocks.permissions.mockResolvedValue(
        makePermissions('update_user_groups')
      );

      const response = await DELETE(makeDeleteRequest(), {
        params: Promise.resolve({
          wsId: WS_ID,
          groupId: GROUP_ID,
          userId: USER_1,
        }),
      });

      expect(response.status).toBe(200);
      expect(mocks.rpc).toHaveBeenCalledWith(
        'admin_delete_workspace_user_group_member_with_audit_actor',
        {
          p_ws_id: WS_ID,
          p_group_id: GROUP_ID,
          p_user_id: USER_1,
          p_actor_auth_uid: ACTOR_ID,
        }
      );
    });

    it('denies members with neither update_user_groups nor manage_courses', async () => {
      mocks.permissions.mockResolvedValue(makePermissions('view_user_groups'));

      const response = await DELETE(makeDeleteRequest(), {
        params: Promise.resolve({
          wsId: WS_ID,
          groupId: GROUP_ID,
          userId: USER_1,
        }),
      });

      expect(response.status).toBe(403);
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('maps DB 42501 published-course or teacher removal denial to HTTP 403 with a clear message', async () => {
      mocks.permissions.mockResolvedValue(
        makePermissions('update_user_groups')
      );
      mocks.rpc.mockResolvedValue({
        data: null,
        error: {
          code: '42501',
          message: 'course membership requires manage_courses',
        },
      });

      const response = await DELETE(makeDeleteRequest(), {
        params: Promise.resolve({
          wsId: WS_ID,
          groupId: GROUP_ID,
          userId: USER_1,
        }),
      });
      const json = await response.json();

      expect(response.status).toBe(403);
      expect(json.message).toMatch(/course management permission/i);
    });

    it('maps DB 42501 workspace mismatch and missing group on DELETE to HTTP 403, missing row to 404, and non-42501 to 500', async () => {
      mocks.permissions.mockResolvedValue(
        makePermissions('update_user_groups')
      );

      mocks.rpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: '42501',
          message: 'user_group_member_workspace_mismatch',
        },
      });
      const mismatchRes = await DELETE(makeDeleteRequest(), {
        params: Promise.resolve({
          wsId: WS_ID,
          groupId: GROUP_ID,
          userId: USER_1,
        }),
      });
      expect(mismatchRes.status).toBe(403);
      expect((await mismatchRes.json()).message).toMatch(
        /not in this workspace/i
      );

      mocks.rpc.mockResolvedValueOnce({
        data: null,
        error: { code: '42501', message: 'user_group_not_found' },
      });
      const notFoundGroupRes = await DELETE(makeDeleteRequest(), {
        params: Promise.resolve({
          wsId: WS_ID,
          groupId: GROUP_ID,
          userId: USER_1,
        }),
      });
      expect(notFoundGroupRes.status).toBe(403);
      expect((await notFoundGroupRes.json()).message).toMatch(
        /not found or inaccessible/i
      );

      mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
      const missingMemberRes = await DELETE(makeDeleteRequest(), {
        params: Promise.resolve({
          wsId: WS_ID,
          groupId: GROUP_ID,
          userId: USER_1,
        }),
      });
      expect(missingMemberRes.status).toBe(404);

      mocks.rpc.mockResolvedValueOnce({
        data: null,
        error: { code: 'XX000', message: 'unexpected error' },
      });
      const serverErrRes = await DELETE(makeDeleteRequest(), {
        params: Promise.resolve({
          wsId: WS_ID,
          groupId: GROUP_ID,
          userId: USER_1,
        }),
      });
      expect(serverErrRes.status).toBe(500);
    });
  });

  describe.each([
    [
      'POST',
      () =>
        POST(makePostRequest({ memberIds: [USER_1], role: 'TEACHER' }), {
          params: Promise.resolve({ wsId: WS_ID, groupId: GROUP_ID }),
        }),
    ],
    [
      'DELETE',
      () =>
        DELETE(makeDeleteRequest(), {
          params: Promise.resolve({
            wsId: WS_ID,
            groupId: GROUP_ID,
            userId: USER_1,
          }),
        }),
    ],
  ])('a manager change that the database refuses: %s', (_, send) => {
    it.each([
      [
        'course membership requires manage_courses',
        'COURSE_MANAGEMENT_REQUIRED',
      ],
      ['permission denied for function example', 'GROUP_MEMBER_CHANGE_REFUSED'],
      ['user_group_not_found', 'GROUP_UNAVAILABLE'],
      [
        'user_group_member_workspace_mismatch',
        'GROUP_MEMBER_WORKSPACE_MISMATCH',
      ],
      ['user_group_manager_protected_principal', 'GROUP_MANAGER_PROTECTED'],
      ['user_group_manager_scope_required', 'GROUP_MANAGER_SCOPE_REQUIRED'],
      [
        'user_group_manager_scope_exceeds_actor',
        'GROUP_MANAGER_SCOPE_EXCEEDS_ACTOR',
      ],
      [
        'user_group_manager_scope_exceeds_actor',
        'GROUP_MANAGER_CREDIT_REQUIRES_PAYROLL',
        'manager_credit_requires_payroll',
      ],
    ])('answers %s with %s', async (message, code, details = '') => {
      mocks.permissions.mockResolvedValue(
        makePermissions('update_user_groups')
      );
      mocks.rpc.mockResolvedValue({
        data: null,
        error: { code: '42501', message, details },
      });

      const response = await send();
      const answer = await response.json();

      expect(response.status).toBe(403);
      expect(answer.code).toBe(code);
      expect(answer.message).not.toContain('user_group_');
      expect(mocks.revalidate).not.toHaveBeenCalled();
    });
  });
});
