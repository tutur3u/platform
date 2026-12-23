import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import type { ReactElement } from 'react';
import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), select: vi.fn() }));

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
      permission === 'view_user_groups_scores',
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

it('passes only the fields the score table shows', async () => {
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

  expect(mocks.select).toHaveBeenCalledExactlyOnceWith('id, full_name');
  expect(manager.props.users).toEqual([
    {
      id: 'person-a',
      full_name: 'Synthetic Student',
      has_require_attention_feedback: true,
    },
  ]);
});
