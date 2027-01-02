import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  missing: [] as string[],
  rows: [] as { cluster_id: number; user_id: string }[],
  referrals: [] as { ws: string; referred_by: string }[],
  readFails: false,
  adminClients: 0,
  chunks: [] as string[][],
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({
    rpc: async () => ({ data: state.rows, error: null }),
  }),
  createAdminClient: async () => {
    state.adminClients += 1;
    return {
      from: () => ({
        select: () => ({
          eq: (_: string, ws: string) => ({
            in: async (_column: string, ids: string[]) => {
              state.chunks.push(ids);
              if (state.readFails)
                return { data: null, error: new Error('read failed') };
              return {
                data: state.referrals.filter(
                  (row) => row.ws === ws && ids.includes(row.referred_by)
                ),
                error: null,
              };
            },
          }),
        }),
      }),
    };
  },
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async () => 'ws-1',
  getPermissions: async () => ({
    withoutPermission: (permission: string) =>
      state.missing.includes(permission),
  }),
}));

import { POST } from './duplicates-detect';

const call = () =>
  POST(new Request('https://example.com', { method: 'POST' }), {
    params: Promise.resolve({ wsId: 'ws-1' }),
  });
const row = (cluster_id: number, user_id: string) => ({ cluster_id, user_id });
const link = (referred_by: string, ws = 'ws-1') => ({ ws, referred_by });

describe('duplicate contacts', () => {
  beforeEach(() => {
    state.missing = [];
    state.rows = [];
    state.referrals = [];
    state.readFails = false;
    state.adminClients = 0;
    state.chunks = [];
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('counts referrals of this workspace for each person', async () => {
    state.rows = [row(1, 'a'), row(1, 'b')];
    state.referrals = [link('b'), link('b'), link('a', 'ws-2')];

    const body = await (await call()).json();

    expect(body.totalDuplicates).toBe(2);
    expect(body.clusters).toHaveLength(1);
    expect(body.clusters[0].users).toMatchObject([
      { id: 'a', referralCount: 0 },
      { id: 'b', referralCount: 2 },
    ]);
  });

  it('counts referrals in every part of a long list', async () => {
    state.rows = Array.from({ length: 120 }, (_, i) => row(i >> 1, `u${i}`));
    state.referrals = [link('u0'), link('u50'), link('u119')];

    const body = await (await call()).json();
    const users: { id: string; referralCount: number }[] =
      body.clusters.flatMap((cluster: { users: unknown }) => cluster.users);

    expect(users).toHaveLength(120);
    expect(
      users.filter((user) => user.referralCount > 0).map((user) => user.id)
    ).toEqual(['u0', 'u50', 'u119']);
    expect(state.chunks.map((ids) => ids.length)).toEqual([50, 50, 20]);
  });

  it('gives no list when the referrals cannot be read', async () => {
    state.rows = [row(1, 'a'), row(1, 'b')];
    state.readFails = true;
    expect((await call()).status).toBe(500);
  });

  it('reads no referrals without the permission or without duplicates', async () => {
    expect((await call()).status).toBe(200);
    state.missing = ['view_users_private_info'];
    state.rows = [row(1, 'a'), row(1, 'b')];
    expect((await call()).status).toBe(403);
    expect(state.adminClients).toBe(0);
  });
});
