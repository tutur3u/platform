import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { getGroupMembersPage } from './server-data';

const select = vi.fn();
const person = {
  id: 'member-a',
  full_name: 'Synthetic Student',
  archived: false,
  archived_until: null,
  note: 'Private note',
};
const members = [
  person,
  { ...person, id: 'member-b', archived: true },
  { ...person, id: 'member-c', archived_until: '2999-01-01T00:00:00Z' },
  { ...person, id: 'member-d', archived_until: '2020-01-01T00:00:00Z' },
];

const sbAdmin = {
  from: () => {
    const guests = { in: () => guests, eq: async () => ({ data: [] }) };
    const page = {
      eq: () => page,
      order: () => page,
      range: async () => ({
        data: members.map((member) => ({
          workspace_users: member,
          role: 'STUDENT',
          created_at: '2026-10-01T00:00:00Z',
        })),
        error: null,
      }),
    };
    return {
      select: (columns: string) => {
        select(columns);
        return columns.startsWith('user_id') ? guests : page;
      },
    };
  },
  rpc: async () => ({ data: [{ user_id: 'member-b' }], error: null }),
} as unknown as TypedSupabaseClient;

const load = (options: { canViewPersonalInfo: boolean; namesOnly?: boolean }) =>
  getGroupMembersPage({
    sbAdmin,
    wsId: 'workspace-a',
    groupId: 'group-a',
    offset: 0,
    limit: 10,
    canViewPublicInfo: true,
    ...options,
  });

beforeEach(() => {
  select.mockClear();
});

it('returns the note of archived members only', async () => {
  const { data } = await load({ canViewPersonalInfo: true });
  expect(data.map(({ id, note }) => [id, note])).toEqual([
    ['member-a', undefined],
    ['member-b', 'Private note'],
    ['member-c', 'Private note'],
    ['member-d', undefined],
  ]);
  expect(data[1]).toMatchObject({
    full_name: 'Synthetic Student',
    has_require_attention_feedback: true,
    isGuest: false,
    role: 'STUDENT',
  });
});

it('returns no note without the contact details permission', async () => {
  const page = await load({ canViewPersonalInfo: false });
  expect(JSON.stringify(page)).not.toContain('Private note');
  expect(select.mock.calls[0]?.[0]).not.toMatch(/note|email|phone/);
});

it('returns only names and the attention flag for the score table', async () => {
  const page = await load({ canViewPersonalInfo: true, namesOnly: true });
  expect(page.count).toBe(4);
  expect(page.data[1]).toEqual({
    id: 'member-b',
    full_name: 'Synthetic Student',
    has_require_attention_feedback: true,
  });
  expect(JSON.stringify(page)).not.toContain('Private note');
  expect(select.mock.calls).toEqual([
    [
      'workspace_users!workspace_user_roles_users_user_id_fkey!inner(id, full_name), role, created_at',
    ],
  ]);
});

it.each([true, false])(
  'uses an email address as a name only with the permission: %s',
  async (canViewPersonalInfo) => {
    const address = 'synthetic@example.invalid';
    members[0] = { ...person, full_name: address };
    try {
      for (const namesOnly of [true, false]) {
        const { data } = await load({ canViewPersonalInfo, namesOnly });
        expect(data[0]?.full_name).toBe(canViewPersonalInfo ? address : null);
        expect(data[1]?.full_name).toBe('Synthetic Student');
      }
    } finally {
      members[0] = person;
    }
  }
);

it('reads every membership once across ranges even when physical order changes', async () => {
  const ids = Array.from({ length: 205 }, (_, i) => String(i).padStart(3, '0'));
  const calls: number[] = [];
  const client = {
    ...sbAdmin,
    from: () => {
      let ordered = false;
      const query = {
        select: () => query,
        eq: () => query,
        order: (column: string, options: { ascending: boolean }) => {
          ordered = column === 'user_id' && options.ascending;
          return query;
        },
        range: async (from: number, to: number) => {
          calls.push(from);
          const physical = from === 100 ? [...ids].reverse() : [...ids];
          const page = ordered ? physical.sort() : physical;
          return {
            error: null,
            data: page
              .slice(from, to + 1)
              .map((id) => ({ workspace_users: { ...person, id } })),
          };
        },
      };
      return query;
    },
  } as unknown as TypedSupabaseClient;
  const seen: string[] = [];
  let offset: number | undefined = 0;
  while (offset !== undefined && calls.length < 4) {
    const result: Awaited<ReturnType<typeof getGroupMembersPage>> =
      await getGroupMembersPage({
        sbAdmin: client,
        wsId: 'workspace-a',
        groupId: 'group-a',
        offset,
        limit: 100,
        canViewPersonalInfo: false,
        canViewPublicInfo: false,
        namesOnly: true,
      });
    seen.push(...result.data.map((row) => row.id));
    offset = result.next;
  }
  expect(calls).toEqual([0, 100, 200]);
  expect(seen).toEqual(ids);
});
