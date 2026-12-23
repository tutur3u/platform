import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  allowed: [] as string[],
  people: [] as object[],
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: (permission: string) =>
      mocks.allowed.includes(permission),
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: () => {
      const result = {
        data: mocks.people.map((user) => ({ user })),
        error: null,
      };
      const query = Object.assign(Promise.resolve(result), {
        eq: (): unknown => query,
        select: (): unknown => query,
      });
      return query;
    },
  }),
}));

import { GET } from './route';

const address = 'teacher@example.invalid';

async function load() {
  const response = await GET(new Request('https://example.invalid/managers'), {
    params: Promise.resolve({ groupId: 'group-a', wsId: 'ws-a' }),
  });
  return response.json();
}

beforeEach(() => {
  mocks.allowed = [];
  mocks.people = [
    { display_name: 'An', full_name: 'Minh An', id: 'a' },
    { display_name: 'Lex', full_name: address, id: 'b' },
    { display_name: address, full_name: address, id: 'c' },
  ];
});

it('uses no email address as a name without the permission', async () => {
  await expect(load()).resolves.toEqual([
    { full_name: 'Minh An', id: 'a' },
    { full_name: 'Lex', id: 'b' },
    { full_name: null, id: 'c' },
  ]);
});

it('returns the names as stored with the permission', async () => {
  mocks.allowed = ['view_users_private_info'];
  mocks.people.push({ display_name: 'Bo', full_name: null, id: 'd' });

  await expect(load()).resolves.toEqual([
    { full_name: 'Minh An', id: 'a' },
    { full_name: address, id: 'b' },
    { full_name: address, id: 'c' },
    { full_name: 'Bo', id: 'd' },
  ]);
});
