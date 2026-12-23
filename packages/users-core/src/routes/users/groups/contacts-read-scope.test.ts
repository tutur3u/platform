import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as group } from '../../user-groups/[groupId]/route';
import { DELETE as removeMember } from '../../user-groups/[groupId]/members/[userId]/route';
import {
  POST as addMembers,
  GET as members,
} from '../../user-groups/[groupId]/members/route';
import { GET as sessions } from '../../user-groups/sessions/route';
import { GET as rawGroups } from '../../user-groups/route';
import { GET as groups } from './route';

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  attendance: vi.fn((rows: unknown) => rows),
  actor: vi.fn(),
  groupExists: vi.fn(),
  link: vi.fn(),
  members: vi.fn(),
  sessions: vi.fn(),
  permissions: vi.fn(),
  verifySession: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/auth/app-session-core', () => ({
  verifyAppSessionRequest: mocks.verifySession,
}));
vi.mock('@tuturuuu/internal-api/workspace-configs', () => ({
  DATABASE_AUTO_ADD_NEW_GROUPS_TO_DEFAULT_INCLUDED_GROUPS_CONFIG_ID: 'fixture',
}));
vi.mock('@tuturuuu/users-core/lib/workspace-default-included-groups', () => ({
  appendWorkspaceDefaultIncludedGroupId: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/utils/workspace-user-link', () => ({
  getWorkspaceUserLinkForUser: mocks.link,
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-auth', () => ({
  getUserGroupRoutePermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-helpers', () => ({
  hasUserGroupInWorkspace: mocks.groupExists,
  resolveRequestActorAuthUid: mocks.actor,
  resolveUserGroupRouteWorkspaceId: () => 'workspace-a',
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/groups-utils', () => ({
  applyAttendanceMemberCounts: mocks.attendance,
  fetchManagersForGroups: vi.fn(),
  getShouldCountManagersInAttendance: vi.fn(),
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/revalidate', () => ({
  revalidateUserGroupCache: vi.fn(),
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/server-data', () => ({
  getGroupMembersPage: mocks.members,
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/session-schedule', () => ({
  listUserGroupSessionDates: async () => [],
  listUserGroupSessions: mocks.sessions,
}));

const assignments = [
  { id: 'teacher-a', user: 'profile-a', role: 'TEACHER', ws: 'workspace-a' },
  { id: 'teacher-b', user: 'profile-a', role: 'TEACHER', ws: 'workspace-a' },
  { id: 'student-a', user: 'profile-a', role: 'STUDENT', ws: 'workspace-a' },
  {
    id: 'student-a',
    user: 'student-profile',
    role: 'STUDENT',
    ws: 'workspace-a',
  },
  { id: 'foreign', user: 'profile-a', role: 'TEACHER', ws: 'workspace-b' },
  { id: 'other-a', user: 'profile-b', role: 'TEACHER', ws: 'workspace-a' },
  { id: 'raw-id', user: 'actor-a', role: 'TEACHER', ws: 'workspace-a' },
];

function fixtureClient() {
  const rows = assignments
    .filter(({ ws }) => ws === 'workspace-a')
    .map(({ id }) => id);
  const groups = Array.from(new Set(rows)).map((id) => ({ id, name: id }));
  const rpc = vi.fn(
    (
      name: string,
      args: { p_group_ids?: string[]; p_limit?: number; p_offset?: number }
    ) => {
      const ids = args.p_group_ids;
      const filtered = ids
        ? groups.filter(({ id }) => ids.includes(id))
        : groups;
      const offset = args.p_offset ?? 0;
      return {
        data: name.startsWith('count')
          ? filtered.length
          : filtered.slice(offset, offset + (args.p_limit ?? groups.length)),
      };
    }
  );
  const from = vi.fn((table: string) => {
    const filters = new Map<string, string>();
    let ids: string[] | undefined;
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn((key: string, value: string) => {
        filters.set(key, value);
        return query;
      }),
      in: vi.fn((_key: string, values: string[]) => {
        ids = values;
        return query;
      }),
      maybeSingle: async () => ({
        data: groups.find(({ id }) => id === filters.get('id')),
      }),
      then(resolve: (value: { data: unknown }) => unknown) {
        return resolve({
          data:
            table === 'workspace_user_groups_users'
              ? assignments
                  .filter(
                    (row) =>
                      row.user === filters.get('user_id') &&
                      row.role === filters.get('role') &&
                      row.ws === filters.get('workspace_user_groups.ws_id')
                  )
                  .map(({ id }) => ({ group_id: id }))
              : groups.filter(({ id }) => !ids || ids.includes(id)),
        });
      },
    };
    return query;
  });
  return { from, rpc, schema: () => ({ rpc }) };
}

function permissions(
  broad = false,
  membershipType = 'MEMBER',
  canViewPrivateInfo = false
) {
  return {
    containsPermission: (permission: string) =>
      (broad && permission === 'view_user_groups') ||
      (canViewPrivateInfo && permission === 'view_users_private_info'),
    withoutPermission: (permission: string) =>
      !broad || permission !== 'view_user_groups',
    membershipType,
    wsId: 'workspace-a',
  };
}

const listParams = { params: Promise.resolve({ wsId: 'workspace-a' }) };
const groupParams = (groupId: string) => ({
  params: Promise.resolve({ wsId: 'workspace-a', groupId }),
});
const request = (search = '') =>
  new Request(`https://contacts.example.invalid/api?${search}`);

describe('Contacts group read policy', () => {
  let client: ReturnType<typeof fixtureClient>;

  beforeEach(() => {
    vi.resetAllMocks();
    client = fixtureClient();
    mocks.admin.mockResolvedValue(client);
    mocks.actor.mockResolvedValue('actor-a');
    mocks.verifySession.mockReturnValue({
      ok: true,
      claims: { sub: 'actor-a' },
    });
    mocks.permissions.mockResolvedValue(permissions());
    mocks.link.mockResolvedValue({
      virtual_user_id: 'profile-a',
      workspace_users: { ws_id: 'workspace-a' },
    });
    mocks.groupExists.mockResolvedValue(true);
    mocks.members.mockResolvedValue({ data: [] });
    mocks.sessions.mockResolvedValue({
      groups: [{ id: 'teacher-a' }, { id: 'other-a' }],
      data: [],
    });
  });

  it.each([false, true])(
    'gates manager email with private-info grant %s',
    async (canViewPrivateInfo) => {
      const manager = { id: 'manager-a', email: 'manager@example.invalid' };
      mocks.permissions.mockResolvedValue(
        permissions(false, 'MEMBER', canViewPrivateInfo)
      );
      mocks.attendance.mockReturnValueOnce([
        { id: 'teacher-a', managers: [manager], attendance_amount: 2 },
      ]);

      const response = await groups(request('ids=teacher-a'), listParams);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        data: [
          {
            id: 'teacher-a',
            managers: [
              { ...manager, email: canViewPrivateInfo ? manager.email : null },
            ],
            attendance_amount: 2,
          },
        ],
        count: 1,
      });
    }
  );

  it('intersects teacher scope with list filters before applying pagination', async () => {
    const response = await groups(
      request(
        'ids=teacher-a,student-a,teacher-b,foreign,other-a,raw-id&page=2&pageSize=1&q=teacher&status=archived'
      ),
      listParams
    );
    expect(await response.json()).toEqual({
      data: [{ id: 'teacher-b', name: 'teacher-b' }],
      count: 2,
    });
    expect(mocks.link).toHaveBeenCalledWith('workspace-a', 'actor-a', {
      authorizationClient: client,
      autoRepair: false,
    });
    expect(mocks.verifySession).toHaveBeenCalledWith(expect.any(Request), {
      targetApp: 'contacts',
    });
    const filters = {
      p_group_ids: ['teacher-a', 'teacher-b'],
      p_search: 'teacher',
      p_status: 'archived',
      p_ws_id: 'workspace-a',
    };
    expect(client.rpc).toHaveBeenCalledWith(
      'list_workspace_user_groups_for_table',
      { ...filters, p_limit: 1, p_offset: 1 }
    );
    expect(client.rpc).toHaveBeenCalledWith(
      'count_workspace_user_groups_for_table',
      filters
    );
    client.rpc.mockClear();
    const excluded = await groups(request('ids=student-a,foreign'), listParams);
    expect(await excluded.json()).toEqual({ data: [], count: 0 });
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('returns all workspace groups to a broad viewer without manage_users', async () => {
    mocks.permissions.mockResolvedValue(permissions(true));
    const response = await groups(request('status=all'), listParams);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ count: 5 });
    expect(mocks.link).not.toHaveBeenCalled();
  });

  it.each([
    'student',
    'guest',
    'nonmember',
    'unlinked',
    'foreign profile',
    'other app',
    'different actor',
  ])('denies fallback group access for %s', async (actor) => {
    if (actor === 'student') {
      mocks.link.mockResolvedValue({
        virtual_user_id: 'student-profile',
        workspace_users: { ws_id: 'workspace-a' },
      });
    }
    if (actor === 'guest')
      mocks.permissions.mockResolvedValue(permissions(false, 'GUEST'));
    if (actor === 'nonmember') mocks.permissions.mockResolvedValue(null);
    if (actor === 'unlinked') mocks.link.mockResolvedValue(null);
    if (actor === 'foreign profile') {
      mocks.link.mockResolvedValue({
        virtual_user_id: 'profile-a',
        workspace_users: { ws_id: 'workspace-b' },
      });
    }
    if (actor === 'different actor') mocks.actor.mockResolvedValue('actor-b');
    if (actor === 'other app')
      mocks.verifySession.mockReturnValue({ ok: false });

    const response = await groups(request(), listParams);
    expect(response.status).toBe(actor === 'nonmember' ? 404 : 403);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('requires an assigned group for the teacher schedule read', async () => {
    expect((await sessions(request(), listParams)).status).toBe(403);
    expect(
      (await sessions(request('groupId=student-a'), listParams)).status
    ).toBe(403);
    expect(mocks.sessions).not.toHaveBeenCalled();

    const allowed = await sessions(request('groupId=teacher-a'), listParams);
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({
      groups: [{ id: 'teacher-a' }],
      data: [],
    });
    expect(mocks.sessions).toHaveBeenCalledWith(
      expect.objectContaining({ groupId: 'teacher-a', wsId: 'workspace-a' })
    );
  });

  it('limits the raw list, detail, and member reads and preserves member field gates', async () => {
    const list = await rawGroups(request(), listParams);
    expect(await list.json()).toEqual([
      { id: 'teacher-a', name: 'teacher-a' },
      { id: 'teacher-b', name: 'teacher-b' },
    ]);
    expect((await group(request(), groupParams('teacher-a'))).status).toBe(200);
    expect((await group(request(), groupParams('student-a'))).status).toBe(404);
    expect((await members(request(), groupParams('foreign'))).status).toBe(404);
    expect(mocks.members).not.toHaveBeenCalled();

    const response = await members(
      request('offset=10&limit=5'),
      groupParams('teacher-b')
    );
    expect(response.status).toBe(200);
    expect(mocks.members).toHaveBeenCalledWith({
      sbAdmin: client,
      wsId: 'workspace-a',
      groupId: 'teacher-b',
      offset: 10,
      limit: 5,
      canViewPersonalInfo: false,
      canViewPublicInfo: false,
      namesOnly: false,
    });

    await members(request('fields=names'), groupParams('teacher-b'));
    expect(mocks.members).toHaveBeenLastCalledWith(
      expect.objectContaining({ groupId: 'teacher-b', namesOnly: true })
    );
  });

  describe('member changes', () => {
    const memberId = '33333333-3333-4333-8333-333333333333';
    const grant = (...granted: string[]) =>
      mocks.permissions.mockResolvedValue({
        containsPermission: (name: string) => granted.includes(name),
        withoutPermission: (name: string) => !granted.includes(name),
        membershipType: 'MEMBER',
        wsId: 'workspace-a',
      });
    const add = (groupId: string) =>
      addMembers(
        new Request('https://contacts.example.invalid/api', {
          method: 'POST',
          body: JSON.stringify({ memberIds: [memberId] }),
        }),
        groupParams(groupId)
      );
    const remove = (groupId: string) =>
      removeMember(
        new Request('https://contacts.example.invalid/api', {
          method: 'DELETE',
        }),
        {
          params: Promise.resolve({
            wsId: 'workspace-a',
            groupId,
            userId: memberId,
          }),
        }
      );

    it.each([
      ['a group they are a student in', 'student-a'],
      ['a group someone else manages', 'other-a'],
      ['a group in another workspace', 'foreign'],
    ])('refuses update_user_groups alone on %s', async (_name, groupId) => {
      grant('update_user_groups');

      expect((await add(groupId)).status).toBe(404);
      expect((await remove(groupId)).status).toBe(404);
      expect(client.rpc).not.toHaveBeenCalled();
    });

    it('refuses update_user_groups alone outside a Contacts session', async () => {
      grant('update_user_groups');
      mocks.verifySession.mockReturnValue({ ok: false });

      expect((await add('teacher-a')).status).toBe(404);
      expect((await remove('teacher-a')).status).toBe(404);
      expect(client.rpc).not.toHaveBeenCalled();
    });

    it.each([
      ['the manager of the group', ['update_user_groups'], 'teacher-a'],
      [
        'staff who can view every group',
        ['update_user_groups', 'view_user_groups'],
        'other-a',
      ],
      ['a course manager', ['manage_courses'], 'other-a'],
    ])('lets %s change members', async (_name, granted, groupId) => {
      grant(...granted);

      expect((await add(groupId)).status).toBe(200);
      expect((await remove(groupId)).status).toBe(200);
      expect(client.rpc.mock.calls.map(([name]) => name)).toEqual([
        'admin_upsert_workspace_user_group_members_with_audit_actor',
        'admin_delete_workspace_user_group_member_with_audit_actor',
      ]);
    });
  });
});
