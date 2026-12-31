import { beforeEach, describe, expect, it, vi } from 'vitest';

const ids = {
  source: '11111111-1111-4111-8111-111111111111',
  target: '22222222-2222-4222-8222-222222222222',
};
const memberRpc = vi.hoisted(() => vi.fn());
const adminRpc = vi.hoisted(() => vi.fn());
const update = vi.hoisted(() => vi.fn());
const links = vi.hoisted(() => ({
  answer: {} as { data: unknown; error: unknown },
  filters: [] as [string, unknown][],
}));

// Finds every contact, with one row to move in every table.
const lookup = vi.hoisted(() => (table: string) => {
  const isLinks = table === 'workspace_user_linked_users';
  const query: Record<string, unknown> = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      if (isLinks) links.filters.push([column, value]);
      return query;
    },
    in: (column: string, value: unknown) => {
      if (isLinks) links.filters.push([column, value]);
      return query;
    },
    update: (values: unknown) => {
      update(table, values);
      return query;
    },
    maybeSingle: async () => ({ data: { id: 'found' }, error: null }),
    // biome-ignore lint/suspicious/noThenProperty: a query can be awaited
    then: (done: (result: unknown) => unknown) =>
      Promise.resolve(isLinks ? links.answer : { count: 1, error: null }).then(
        done
      ),
  };
  return query;
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({ rpc: memberRpc, from: lookup }),
  createAdminClient: async () => ({
    schema: () => ({ rpc: adminRpc, from: lookup }),
    from: lookup,
  }),
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({ user: { id: 'actor-1' } }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async () => 'ws-1',
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
  getPermissions: async () => ({ withoutPermission: () => false }),
}));

import { POST as merge } from './merge';

const link = (contact: string, account: string) => ({
  platform_user_id: account,
  virtual_user_id: contact,
});
const call = async (body: Record<string, unknown> = {}) => {
  const response = await merge(
    new Request('https://example.com', {
      method: 'POST',
      body: JSON.stringify({
        sourceId: ids.source,
        targetId: ids.target,
        ...body,
      }),
    }),
    { params: Promise.resolve({ wsId: 'ws-1' }) }
  );
  return { status: response.status, answer: await response.json() };
};
const expectNothingChanged = () => {
  expect(adminRpc).not.toHaveBeenCalled();
  expect(memberRpc).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
};

describe('the accounts of two contacts before a merge', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    links.answer = { data: [], error: null };
    links.filters = [];
    update.mockReset();
    adminRpc.mockReset().mockResolvedValue({ data: null, error: null });
    memberRpc.mockReset().mockResolvedValue({
      data: { success: true },
      error: null,
    });
  });

  it('refuses different accounts before any write', async () => {
    links.answer.data = [link(ids.source, 'a'), link(ids.target, 'b')];
    const { status, answer } = await call();
    expect(status).toBe(409);
    expect(answer).toMatchObject({
      success: false,
      code: 'CONTACT_MERGE_BLOCKED:different_accounts',
      blockedBy: ['different_accounts'],
    });
    expect(answer.message).toContain('unlink one of them first');
    expect(answer.message).not.toContain('stopped partway');
    expect(answer).not.toHaveProperty('partial');
    expect(links.filters).toEqual([
      ['ws_id', 'ws-1'],
      ['virtual_user_id', [ids.source, ids.target]],
    ]);
    expectNothingChanged();
  });

  it('says that a merge that continues was already under way', async () => {
    links.answer.data = [link(ids.source, 'a'), link(ids.target, 'b')];
    const { status, answer } = await call({ startTableIndex: 5 });
    expect(status).toBe(409);
    expect(answer).toMatchObject({
      success: false,
      partial: true,
      blockedBy: ['different_accounts'],
    });
    expect(answer.message).toContain('stopped partway');
    expect(answer.message).toContain('unlink one of them first');
    // The phone app would say that both contacts stay unchanged.
    expect(answer).not.toHaveProperty('code');
    // The page continues only with a table to start from.
    expect(answer).not.toHaveProperty('nextTableIndex');
    expectNothingChanged();
  });

  it.each([
    ['no account', []],
    ['an account on the removed contact', [link(ids.source, 'a')]],
    ['an account on the kept contact', [link(ids.target, 'b')]],
  ])('merges with %s', async (_, data) => {
    links.answer.data = data;
    const { status, answer } = await call();
    expect(status).toBe(200);
    expect(answer.success).toBe(true);
    expect(update).toHaveBeenCalled();
    expect(memberRpc).toHaveBeenCalledTimes(4);
  });

  it('stops when the accounts cannot be read', async () => {
    links.answer = { data: null, error: { message: 'offline' } };
    const { status, answer } = await call();
    expect(status).toBe(500);
    expect(answer).not.toHaveProperty('blockedBy');
    expectNothingChanged();
  });
});
