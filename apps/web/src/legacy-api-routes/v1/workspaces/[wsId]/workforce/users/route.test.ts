import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  or: vi.fn(),
  permissions: vi.fn(),
}));

const person = {
  email: 'hidden@example.invalid',
  full_name: 'Synthetic Employee',
  id: 'person-a',
  national_id: 'dummy-id',
  note: 'dummy note',
  phone: '0900000123',
};

vi.mock('@tuturuuu/supabase/next/server', () => ({
  // Contracts are read as the viewer, people with the server client.
  createClient: async () => {
    const query = {
      eq: () => query,
      in: async () => ({ data: [], error: null }),
      select: () => query,
    };
    return { from: () => query };
  },
  createAdminClient: async () => {
    const query = {
      eq: () => query,
      or: (filter: string) => {
        mocks.or(filter);
        return query;
      },
      order: () => query,
      range: () => query,
      select: () => query,
      // biome-ignore lint/suspicious/noThenProperty: mimics a PostgREST builder.
      then: (resolve: (value: unknown) => unknown) =>
        resolve({ count: 1, data: [person], error: null }),
    };
    return { from: () => query };
  },
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({ user: { id: 'actor' } }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  normalizeWorkspaceId: async () => 'workspace-a',
}));

import { GET } from './route';

async function list(q: string, ...allowed: string[]) {
  mocks.permissions.mockResolvedValue({
    containsPermission: (permission: string) =>
      ['view_workforce', ...allowed].includes(permission),
  });
  const response = await GET(
    new NextRequest(
      `https://example.invalid/workforce/users?q=${encodeURIComponent(q)}`
    ),
    { params: Promise.resolve({ wsId: 'workspace-a' }) }
  );
  expect(response.status).toBe(200);
  return (await response.json()).data;
}

describe('workforce people list', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('searches and returns names only without contact details', async () => {
    const [row] = await list('synthetic');
    expect(mocks.or).toHaveBeenCalledExactlyOnceWith(
      'full_name.ilike."%synthetic%"'
    );
    expect(row).toMatchObject({
      contracts_count: 0,
      full_name: 'Synthetic Employee',
      id: 'person-a',
    });
    for (const field of ['email', 'national_id', 'note', 'phone']) {
      expect(row).not.toHaveProperty(field);
    }
  });

  it('also searches and returns email with contact details', async () => {
    const [row] = await list('hidden@', 'view_users_private_info');
    expect(mocks.or).toHaveBeenCalledExactlyOnceWith(
      'full_name.ilike."%hidden@%",email.ilike."%hidden@%"'
    );
    expect(row).toMatchObject({
      email: 'hidden@example.invalid',
      phone: '0900000123',
    });
  });

  it('keeps punctuation in the search text inside one value', async () => {
    await list('a,phone.ilike.*');
    expect(mocks.or).toHaveBeenCalledExactlyOnceWith(
      'full_name.ilike."%a,phone.ilike.*%"'
    );
  });
});
