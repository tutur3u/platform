import { beforeEach, describe, expect, it, vi } from 'vitest';

const ids = {
  source: '11111111-1111-4111-8111-111111111111',
  target: '22222222-2222-4222-8222-222222222222',
};
const state = vi.hoisted(() => ({
  missing: ['delete_users'] as string[],
  adminClients: 0,
  reads: [] as [string, string, unknown][],
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({
    from: (table: string) => {
      throw new Error(`${table} must not be read as the member`);
    },
    rpc: async () => {
      throw new Error('no merge may start for a contact that was not found');
    },
  }),
  createAdminClient: async () => {
    state.adminClients += 1;
    return {
      from: (table: string) => {
        const query: Record<string, unknown> = {
          select: () => query,
          eq: (column: string, value: unknown) => {
            state.reads.push([table, column, value]);
            return query;
          },
          in: async () => ({ data: [], error: null }),
          maybeSingle: async () => ({ data: null, error: null }),
        };
        return query;
      },
    };
  },
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({ user: { id: 'actor-1' } }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async () => 'ws-1',
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
  getPermissions: async () => ({
    withoutPermission: (permission: string) =>
      state.missing.includes(permission),
  }),
}));

import { POST as merge } from './merge';
import { POST as mergeBulk } from './merge-bulk';

const pair = { sourceId: ids.source, targetId: ids.target };
const cases = [
  ['merge', merge, pair],
  ['merge-bulk', mergeBulk, { merges: [pair] }],
] as const;
const call = (post: typeof merge | typeof mergeBulk, body: unknown) =>
  post(
    new Request('https://example.com', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ wsId: 'ws-1' }) }
  );

describe('contact checks before a merge', () => {
  beforeEach(() => {
    state.missing = [];
    state.adminClients = 0;
    state.reads = [];
  });

  it.each(cases)(
    '%s refuses without both permissions',
    async (_, post, body) => {
      for (const permission of ['delete_users', 'update_users']) {
        state.missing = [permission];
        expect((await call(post, body)).status).toBe(403);
      }
      expect(state.adminClients).toBe(0);
    }
  );

  it.each(cases)(
    '%s looks contacts up in this workspace only',
    async (_, post, body) => {
      expect((await call(post, body)).status).toBe(404);
      expect(state.reads).toContainEqual(['workspace_users', 'ws_id', 'ws-1']);
    }
  );
});
