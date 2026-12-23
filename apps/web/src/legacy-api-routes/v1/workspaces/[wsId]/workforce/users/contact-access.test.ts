import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const contact = {
  id: 'contact-1',
  ws_id: 'ws-1',
  full_name: 'Synthetic Person',
  display_name: 'Synthetic',
  email: 'person@example.invalid',
  phone: '000',
  national_id: 'synthetic-id',
  balance: 10,
  referred_by: 'contact-2',
};
const contract = {
  id: 'contract-1',
  user_id: 'contact-1',
  employment_status: 'active',
  end_date: null,
};

const state = vi.hoisted(() => ({
  granted: [] as string[],
  linked: false,
  contracts: [] as unknown[],
  admin: [] as string[],
  session: [] as string[],
  filters: [] as [string, unknown[]][],
}));

function client(kind: 'admin' | 'session') {
  return {
    from: (table: string) => {
      state[kind].push(table);
      const rows =
        table === 'workspace_users'
          ? [contact]
          : table === 'workforce_contracts'
            ? state.contracts
            : [];
      const one =
        table === 'workspace_user_linked_users' && state.linked
          ? { virtual_user_id: 'contact-1' }
          : (rows[0] ?? null);
      const query: Record<string, unknown> = {};
      for (const method of [
        'select',
        'eq',
        'in',
        'or',
        'ilike',
        'range',
        'order',
      ]) {
        query[method] = (...args: unknown[]) => {
          state.filters.push([`${table}.${method}`, args]);
          return query;
        };
      }
      query.single = async () => ({ data: one, error: null });
      query.maybeSingle = async () => ({ data: one, error: null });
      query.then = (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: rows, error: null, count: rows.length }).then(
          resolve
        );
      return query;
    },
  };
}

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => client('session'),
  createAdminClient: async () => client('admin'),
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({ user: { id: 'actor-1' } }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (wsId: string) => wsId,
  getPermissions: async () => ({
    containsPermission: (permission: string) =>
      state.granted.includes(permission),
  }),
}));

import { GET as getOne } from './[userId]/route';
import { GET as getList } from './route';

const list = (query = '') =>
  getList(new NextRequest(`https://example.com/users${query}`), {
    params: Promise.resolve({ wsId: 'ws-1' }),
  });
const one = () =>
  getOne(new NextRequest('https://example.com/users/contact-1'), {
    params: Promise.resolve({ wsId: 'ws-1', userId: 'contact-1' }),
  });

describe('workforce contact reads', () => {
  beforeEach(() => {
    state.granted = ['view_workforce'];
    state.linked = false;
    state.contracts = [contract];
    state.admin = [];
    state.session = [];
    state.filters = [];
  });

  it('refuses callers without a workforce permission before any contact read', async () => {
    state.granted = ['view_users_private_info'];
    expect((await list()).status).toBe(403);
    expect((await one()).status).toBe(403);
    expect(state.admin).toEqual([]);
  });

  it('reads contacts as admin and contracts as the caller', async () => {
    const body = await (await list()).json();
    expect(state.admin).toEqual(['workspace_users']);
    expect(state.session).toEqual(['workforce_contracts']);
    expect(state.filters).toContainEqual([
      'workspace_users.eq',
      ['ws_id', 'ws-1'],
    ]);
    expect(body.data[0]).toMatchObject({
      full_name: 'Synthetic Person',
      contracts_count: 1,
      current_contract: { id: 'contract-1' },
    });
  });

  it('shows no contract that the caller cannot read', async () => {
    state.contracts = [];
    const body = await (await list()).json();
    expect(body.data[0]).toMatchObject({
      contracts_count: 0,
      current_contract: null,
    });
    expect(await (await one()).json()).toMatchObject({
      contracts_count: 0,
      workforce_contracts: [],
    });
  });

  it('keeps private contact fields behind the contact permission', async () => {
    for (const body of [
      (await (await list('?q=person')).json()).data[0],
      await (await one()).json(),
    ]) {
      expect(body.full_name).toBe('Synthetic Person');
      for (const field of [
        'email',
        'phone',
        'national_id',
        'balance',
        'referred_by',
      ])
        expect(body).not.toHaveProperty(field);
    }
    expect(
      state.filters.filter(([name]) => name === 'workspace_users.or')
    ).toEqual([['workspace_users.or', ['full_name.ilike."%person%"']]]);

    state.granted = ['view_workforce', 'view_users_private_info'];
    expect((await (await list('?q=person')).json()).data[0].email).toBe(
      contact.email
    );
    expect(await (await one()).json()).toMatchObject({
      email: contact.email,
      phone: contact.phone,
    });
  });

  it('uses no email address as a name without the contact permission', async () => {
    contact.full_name = contact.email;
    try {
      for (const body of [
        (await (await list()).json()).data[0],
        await (await one()).json(),
      ])
        expect(body).toMatchObject({
          display_name: 'Synthetic',
          full_name: null,
        });

      state.granted = ['view_workforce', 'view_users_private_info'];
      expect((await (await list()).json()).data[0].full_name).toBe(
        contact.email
      );
    } finally {
      contact.full_name = 'Synthetic Person';
    }
  });

  it('shows people their own full contact', async () => {
    state.granted = [];
    state.linked = true;
    const response = await one();
    expect(response.status).toBe(200);
    expect((await response.json()).email).toBe(contact.email);
  });
});
