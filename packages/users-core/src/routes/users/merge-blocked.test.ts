import { beforeEach, describe, expect, it, vi } from 'vitest';

const ids = {
  source: '11111111-1111-4111-8111-111111111111',
  target: '22222222-2222-4222-8222-222222222222',
};
const memberRpc = vi.hoisted(() => vi.fn());
const adminRpc = vi.hoisted(() => vi.fn());
const adminFrom = vi.hoisted(() => vi.fn());

// Finds every contact. It has no update, insert or delete.
const lookup = vi.hoisted(() => () => {
  const query: Record<string, unknown> = {
    select: () => query,
    eq: () => query,
    in: async (_: string, found: string[]) => ({
      data: found.map((id) => ({ id })),
      error: null,
    }),
    maybeSingle: async () => ({ data: { id: 'found' }, error: null }),
  };
  return query;
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({ rpc: memberRpc, from: lookup }),
  createAdminClient: async () => ({
    schema: () => ({ rpc: adminRpc, from: adminFrom }),
    from: adminFrom,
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
import { mergeBlockers } from './merge-blocked';
import { POST as mergeBulk } from './merge-bulk';

const pair = { sourceId: ids.source, targetId: ids.target };
const back = { sourceId: ids.target, targetId: ids.source };
const call = async (post: typeof merge | typeof mergeBulk, body: unknown) => {
  const response = await post(
    new Request('https://example.com', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ wsId: 'ws-1' }) }
  );
  return { status: response.status, answer: await response.json() };
};
const answered = ({ sourceId, targetId }: typeof pair) => ({
  sourceUserId: sourceId,
  targetUserId: targetId,
});
const blocked = {
  data: null,
  error: {
    code: 'P0001',
    message: 'CONTACT_MERGE_BLOCKED',
    details: 'parent_links,tutoring_sessions',
  },
};

describe('a merge that would lose data', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    memberRpc.mockReset();
    adminRpc.mockReset();
    adminFrom.mockReset().mockImplementation(lookup);
  });

  it('stops a single merge before anything moves', async () => {
    adminRpc.mockResolvedValue(blocked);
    const { status, answer } = await call(merge, pair);
    expect(status).toBe(409);
    expect(answer).toMatchObject({
      success: false,
      code: 'CONTACT_MERGE_BLOCKED:parent_links,tutoring_sessions',
      blockedBy: ['parent_links', 'tutoring_sessions'],
    });
    expect(answer.message).toContain('parent links, tutoring sessions');
    // Nothing to continue, and only the contacts and their accounts were read.
    expect(answer).not.toHaveProperty('partial');
    expect(
      adminFrom.mock.calls.filter(
        ([table]) =>
          !['workspace_users', 'workspace_user_linked_users'].includes(table)
      )
    ).toEqual([]);
    expect(memberRpc).not.toHaveBeenCalled();
  });

  it('says how to solve two marks in the same column', async () => {
    adminRpc.mockResolvedValue({
      data: null,
      error: { ...blocked.error, details: 'double_marks' },
    });
    const { status, answer } = await call(merge, pair);
    expect(status).toBe(409);
    expect(answer.blockedBy).toEqual(['double_marks']);
    expect(answer.message).toContain('Clear one of the two');
    expect(memberRpc).not.toHaveBeenCalled();
  });

  it('says how to solve different accounts', async () => {
    adminRpc.mockResolvedValue({
      data: null,
      error: { ...blocked.error, details: 'different_accounts' },
    });
    const { status, answer } = await call(merge, pair);
    expect(status).toBe(409);
    expect(answer.code).toBe('CONTACT_MERGE_BLOCKED:different_accounts');
    expect(answer.message).toContain('unlink one of them first');
    expect(memberRpc).not.toHaveBeenCalled();
  });

  it.each([
    ['double_marks', 'Clear one of the two'],
    ['different_accounts', 'unlink one of them first'],
  ])('says when a later step stops a merge: %s', async (kind, solution) => {
    adminRpc.mockResolvedValue({ data: null, error: null });
    memberRpc.mockResolvedValue({
      data: null,
      error: { ...blocked.error, details: kind },
    });
    const { status, answer } = await call(merge, pair);
    expect(status).toBe(409);
    expect(answer).toMatchObject({
      success: false,
      partial: true,
      nextPhase: 2,
      blockedBy: [kind],
    });
    expect(answer.message).toContain('stopped partway');
    expect(answer.message).toContain(solution);
    expect(answer.error).toBe(answer.message);
    // The phone app would say that both contacts stay unchanged.
    expect(answer).not.toHaveProperty('code');
    expect(memberRpc).toHaveBeenCalledOnce();
  });

  it('says that a merge that continues was already under way', async () => {
    adminRpc.mockResolvedValue(blocked);
    const { status, answer } = await call(merge, {
      ...pair,
      startTableIndex: 5,
    });
    expect(status).toBe(409);
    expect(answer).toMatchObject({
      partial: true,
      blockedBy: ['parent_links', 'tutoring_sessions'],
    });
    expect(answer.message).toContain('stopped partway');
    expect(answer).not.toHaveProperty('code');
    // The page continues only with a table to start from.
    expect(answer).not.toHaveProperty('nextTableIndex');
    expect(memberRpc).not.toHaveBeenCalled();
  });

  it('claims nothing about earlier attempts', async () => {
    adminRpc.mockResolvedValue(blocked);
    const { answer } = await call(merge, pair);
    expect(answer.message).not.toMatch(/nothing was changed|unchanged/i);
    expect(answer.message).not.toContain('stopped partway');
  });

  it('refuses a bulk merge with an answer for each pair', async () => {
    const { status, answer } = await call(mergeBulk, { merges: [pair, back] });
    expect(status).toBe(200);
    expect(answer).toMatchObject({ successCount: 0, failCount: 2 });
    expect(answer.results).toMatchObject([
      { ...answered(pair), success: false, blockedBy: ['one_at_a_time'] },
      { ...answered(back), success: false, blockedBy: ['one_at_a_time'] },
    ]);
    expect(answer.results[0].error).toContain('one at a time');
    expect(answer.results[0].error).toContain('từng liên hệ một');
    expect(memberRpc).not.toHaveBeenCalled();
    expect(adminRpc).not.toHaveBeenCalled();
    expect(adminFrom).not.toHaveBeenCalled();
  });

  it('leaves every other error as it is', async () => {
    adminRpc.mockResolvedValue({ error: { code: '42501', message: 'no' } });
    const { status, answer } = await call(merge, pair);
    expect(status).toBe(403);
    expect(answer).not.toHaveProperty('blockedBy');
    expect(mergeBlockers({ message: 'no' })).toBeNull();
    expect(mergeBlockers({ message: 'CONTACT_MERGE_BLOCKED' })).toEqual([
      'other',
    ]);
  });
});
