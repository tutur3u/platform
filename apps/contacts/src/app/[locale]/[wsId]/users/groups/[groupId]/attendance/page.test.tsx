import type { AttendanceMember } from '@tuturuuu/users-ui/components/group-attendance-member-card';
import type { ReactElement } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  allowed: [] as string[],
  marksError: null as Error | null,
  person: {} as Record<string, unknown>,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: (table: string) => {
      const result = {
        data:
          table === 'workspace_user_groups_users'
            ? [{ role: 'STUDENT', workspace_users: mocks.person }]
            : [],
        error: table === 'user_group_attendance' ? mocks.marksError : null,
      };
      const query = Object.assign(Promise.resolve(result), {
        eq: (): unknown => query,
        is: (): unknown => query,
        maybeSingle: async () => ({ data: null, error: null }),
        select: (): unknown => query,
      });
      return query;
    },
  }),
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/server-data', () => ({
  getGroupGuestUserIds: async () => new Set<string>(),
  getGroupRow: async () => ({ ending_date: null, starting_date: null }),
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/session-schedule', () => ({
  listUserGroupSessions: async () => ({ data: [] }),
}));
vi.mock('@tuturuuu/users-ui/components/group-attendance-client', () => ({
  default: () => null,
}));
vi.mock('@tuturuuu/users-ui/components/group-attendance-utils', () => ({
  buildAttendanceMap: () => ({}),
}));
vi.mock('../../../attendance/attendance-no-access', () => ({
  default: () => null,
}));
vi.mock('@/components/workspace-wrapper', () => ({ default: () => null }));
vi.mock('@/lib/attendance-today', () => ({
  getTodayIn: vi.fn(),
  getWorkspaceTimezone: async () => 'America/New_York',
}));
vi.mock('@/lib/workspace', () => ({
  getContactsWorkspacePermissions: async () => ({
    containsPermission: (permission: string) =>
      mocks.allowed.includes(permission),
  }),
}));
vi.mock('next/server', () => ({ connection: async () => undefined }));

import AttendanceNoAccess from '../../../attendance/attendance-no-access';
import UserGroupAttendancePage from './page';

const address = 'student@example.invalid';

type Wrapper = ReactElement<{
  children: (props: { groupId: string; wsId: string }) => Promise<
    ReactElement<{
      initialAttendance: unknown;
      initialMembers: AttendanceMember[];
      workspaceTimezone: string;
    }>
  >;
}>;

async function render() {
  const wrapper = (await UserGroupAttendancePage({
    params: Promise.resolve({ groupId: 'group-a', locale: 'en', wsId: 'ws-a' }),
    searchParams: Promise.resolve({ date: '2026-12-01' }),
  })) as Wrapper;
  return wrapper.props.children({
    groupId: 'group-a',
    wsId: 'ws-a',
  });
}

const loadPage = async () => (await render()).props;
const loadMember = async () => (await loadPage()).initialMembers[0];

beforeEach(() => {
  mocks.allowed = ['check_user_attendance'];
  mocks.marksError = null;
  mocks.person = {
    archived: false,
    archived_until: null,
    avatar_url: null,
    display_name: 'An',
    email: address,
    full_name: 'Minh An',
    id: 'person-a',
    phone: '0900000123',
  };
});

it("passes on the workspace's time zone", async () => {
  expect((await loadPage()).workspaceTimezone).toBe('America/New_York');
});

it('does not pass on a failed read as a day without marks', async () => {
  expect((await loadPage()).initialAttendance).toEqual({});
  mocks.marksError = new Error('offline');
  expect((await loadPage()).initialAttendance).toBeNull();
});

it('leaves out the email and keeps the name and the phone number', async () => {
  const member = await loadMember();

  expect(member).toMatchObject({
    display_name: 'An',
    full_name: 'Minh An',
    phone: '0900000123',
  });
  expect(JSON.stringify(member)).not.toContain('@');
});

it('uses no email address as a name without the permission', async () => {
  Object.assign(mocks.person, { display_name: address, full_name: address });

  expect(await loadMember()).toMatchObject({
    display_name: null,
    full_name: null,
  });
});

it('returns the email and the names as stored with the permission', async () => {
  mocks.allowed.push('view_users_private_info');
  mocks.person.full_name = address;

  expect(await loadMember()).toMatchObject({
    display_name: 'An',
    email: address,
    full_name: address,
  });
});

it('says so when a member may not check attendance', async () => {
  mocks.allowed = ['update_user_attendance'];
  const page = await render();
  expect(page.type).toBe(AttendanceNoAccess);
  expect(page.props).toEqual({});
});
