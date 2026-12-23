import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import type { ReactElement } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  allowed: ['view_user_groups_scores'],
  rpc: vi.fn(),
  select: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => {
  const rows = () => {
    const result = { data: [], error: null };
    const query = Object.assign(Promise.resolve(result), {
      select: (): unknown => query,
      eq: (): unknown => query,
      order: (): unknown => query,
    });
    return query;
  };
  const client = {
    from: rows,
    rpc: mocks.rpc,
    schema: () => ({ from: rows }),
  };
  return { createAdminClient: async () => client };
});
vi.mock('@tuturuuu/users-core/lib/user-groups/server-data', () => ({
  getGroupRow: async () => ({ id: 'group-a', name: 'Synthetic group' }),
}));
vi.mock('@/lib/workspace', () => ({
  getContactsWorkspacePermissions: async () => ({
    containsPermission: (permission: string) =>
      mocks.allowed.includes(permission),
  }),
}));
vi.mock('@/components/workspace-wrapper', () => ({ default: () => null }));
vi.mock('./group-indicators-manager', () => ({ default: () => null }));

import UserGroupIndicatorsPage from './page';

const person: Record<string, unknown> = {
  id: 'person-a',
  full_name: 'Synthetic Student',
  display_name: 'Sam',
  email: 'sam@example.invalid',
  phone: '0900000123',
  birthday: '2010-01-01',
  address: 'Synthetic address',
  national_id: 'synthetic-id',
  guardian: 'Synthetic guardian',
  note: 'Synthetic note',
  balance: 0,
};

/** Returns whole rows unless the page names columns, as the database does. */
function peopleQuery() {
  let columns = Object.keys(person);
  const query = {
    select: (list = '*'): unknown => {
      mocks.select(list);
      columns =
        list.trim() === '*'
          ? Object.keys(person)
          : list.split(',').map((column) => column.trim());
      return query;
    },
    order: async () => ({
      count: 1,
      data: [
        Object.fromEntries(columns.map((column) => [column, person[column]])),
      ],
      error: null,
    }),
  };
  return query;
}

type Wrapper = ReactElement<{
  children: (props: {
    groupId: string;
    wsId: string;
  }) => Promise<ReactElement<{ users: WorkspaceUser[] }>>;
}>;

async function loadUsers() {
  mocks.rpc.mockImplementation((name: string) =>
    name === 'get_workspace_users'
      ? peopleQuery()
      : Promise.resolve({ data: [{ user_id: 'person-a' }], error: null })
  );

  const wrapper = (await UserGroupIndicatorsPage({
    params: Promise.resolve({
      groupId: 'group-a',
      locale: 'en',
      wsId: 'workspace-a',
    }),
  })) as Wrapper;
  const manager = await wrapper.props.children({
    groupId: 'group-a',
    wsId: 'workspace-a',
  });

  return manager.props.users;
}

beforeEach(() => {
  mocks.allowed = ['view_user_groups_scores'];
  mocks.select.mockClear();
  person.full_name = 'Synthetic Student';
});

it('passes only the fields the score table shows', async () => {
  const users = await loadUsers();

  expect(mocks.select).toHaveBeenCalledExactlyOnceWith('id, full_name');
  expect(users).toEqual([
    {
      id: 'person-a',
      full_name: 'Synthetic Student',
      has_require_attention_feedback: true,
    },
  ]);
});

it('uses an email address as a name only with the permission', async () => {
  person.full_name = 'sam@example.invalid';
  expect((await loadUsers())[0]?.full_name).toBeNull();

  mocks.allowed.push('view_users_private_info');
  expect((await loadUsers())[0]?.full_name).toBe('sam@example.invalid');
});
