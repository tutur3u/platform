import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  session: true,
  member: true,
  granted: [] as string[],
  reads: [] as [string, string, unknown][],
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({
    auth: {
      getSession: async () => ({
        data: { session: state.session ? { user: { id: 'actor-1' } } : null },
      }),
    },
    from: () => {
      throw new Error('contacts must not be read as the member');
    },
  }),
  createAdminClient: async () => ({
    from: (table: string) => ({
      select: () => ({
        eq: async (column: string, value: unknown) => {
          state.reads.push([table, column, value]);
          return { data: [{ email: 'person@example.invalid' }], error: null };
        },
      }),
    }),
  }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: async () => ({ ok: state.member }),
  getPermissions: async () => ({
    containsPermission: (permission: string) =>
      state.granted.includes(permission),
  }),
}));

import { GET } from './route';

const get = () =>
  GET(new Request('https://example.com'), {
    params: Promise.resolve({ wsId: 'ws-1' }),
  });

describe('Mention contact emails', () => {
  beforeEach(() => {
    state.session = true;
    state.member = true;
    state.granted = ['view_users_private_info'];
    state.reads = [];
  });

  it('refuses members without the private contact permission', async () => {
    state.granted = ['view_users_public_info'];
    expect((await get()).status).toBe(403);
    expect(state.reads).toEqual([]);
  });

  it('refuses signed-out callers and other workspaces', async () => {
    state.member = false;
    expect((await get()).status).toBe(403);
    state.session = false;
    expect((await get()).status).toBe(401);
    expect(state.reads).toEqual([]);
  });

  it('returns the emails of that workspace with the permission', async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      email: ['person@example.invalid'],
    });
    expect(state.reads).toEqual([['workspace_users', 'ws_id', 'ws-1']]);
  });
});
