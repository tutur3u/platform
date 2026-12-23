import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  linked: null as unknown,
  permissions: vi.fn(),
  select: vi.fn(),
}));

const person = {
  email: 'hidden@example.invalid',
  full_name: 'Synthetic Employee',
  id: 'person-a',
  phone: '0900000123',
};
const contracts = [{ end_date: null, id: 'contract-a' }];

vi.mock('@tuturuuu/supabase/next/server', () => {
  const client = (kind: string) => async () => ({
    from: (table: string) => {
      const query = {
        eq: () => query,
        maybeSingle: async () => ({ data: mocks.linked, error: null }),
        select: (columns: string) => {
          mocks.select(kind, table, columns);
          return query;
        },
        single: async () => ({
          data: table === 'workspace_users' ? person : null,
          error: null,
        }),
        // biome-ignore lint/suspicious/noThenProperty: mimics a PostgREST builder.
        then: (resolve: (value: unknown) => unknown) =>
          resolve({
            data: table === 'workforce_contracts' ? contracts : [],
            error: null,
          }),
      };
      return query;
    },
  });
  return {
    createAdminClient: client('server'),
    createClient: client('viewer'),
  };
});
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({ user: { id: 'actor' } }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
  normalizeWorkspaceId: async () => 'workspace-a',
}));

import { GET } from './route';

function read(...allowed: string[]) {
  mocks.permissions.mockResolvedValue({
    containsPermission: (permission: string) => allowed.includes(permission),
  });
  return GET(
    new NextRequest('https://example.invalid/workforce/users/person-a'),
    { params: Promise.resolve({ userId: 'person-a', wsId: 'workspace-a' }) }
  );
}

describe('workforce person', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.linked = null;
  });

  it('returns the name and contracts without contact details', async () => {
    const response = await read('view_workforce');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      contracts_count: 1,
      current_contract: { id: 'contract-a' },
      full_name: 'Synthetic Employee',
      id: 'person-a',
    });
    expect(body).not.toHaveProperty('email');
    expect(body).not.toHaveProperty('phone');
  });

  it('adds email and phone with the contact details permission', async () => {
    const response = await read('view_workforce', 'view_users_private_info');
    await expect(response.json()).resolves.toMatchObject({
      email: 'hidden@example.invalid',
      phone: '0900000123',
    });
  });

  it('shows people their own email and phone', async () => {
    mocks.linked = { virtual_user_id: 'person-a' };
    const response = await read();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      email: 'hidden@example.invalid',
      full_name: 'Synthetic Employee',
      phone: '0900000123',
    });
  });

  it('reads only named columns', async () => {
    await read('manage_workforce');
    expect(mocks.select).toHaveBeenCalledWith(
      'server',
      'workspace_users',
      expect.stringContaining('full_name')
    );
    expect(mocks.select).toHaveBeenCalledWith(
      'viewer',
      'workforce_contracts',
      expect.stringContaining('job_title')
    );
    for (const [, , columns] of mocks.select.mock.calls) {
      expect(columns).not.toMatch(/\*|national_id|note|compensation|benefits/);
    }
  });

  it('refuses other people without a workforce permission', async () => {
    const response = await read('view_users_private_info');
    expect(response.status).toBe(403);
  });
});
