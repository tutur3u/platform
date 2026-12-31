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
    // Nothing to continue, and only the two contacts may have been looked up.
    expect(answer).not.toHaveProperty('partial');
    expect(
      adminFrom.mock.calls.filter(([table]) => table !== 'workspace_users')
    ).toEqual([]);
    expect(memberRpc).not.toHaveBeenCalled();
  });

  it('says how to solve two marks in the same column', async () => {
    const doubleMarks = {
      data: null,
      error: { ...blocked.error, details: 'double_marks' },
    };
    adminRpc.mockResolvedValue(doubleMarks);
    memberRpc.mockResolvedValue(doubleMarks);
    const single = await call(merge, pair);
    expect(single.status).toBe(409);
    expect(single.answer.blockedBy).toEqual(['double_marks']);
    expect(single.answer.message).toContain('Clear one of the two');
    const bulk = await call(mergeBulk, { merges: [pair] });
    expect(bulk.answer.results[0]).toMatchObject({
      success: false,
      blockedBy: ['double_marks'],
      error: single.answer.message,
    });
  });

  it('says how to solve different accounts', async () => {
    const accounts = {
      data: null,
      error: { ...blocked.error, details: 'different_accounts' },
    };
    adminRpc.mockResolvedValue(accounts);
    memberRpc.mockResolvedValue(accounts);
    const single = await call(merge, pair);
    expect(single.status).toBe(409);
    expect(single.answer.code).toBe('CONTACT_MERGE_BLOCKED:different_accounts');
    expect(single.answer.message).toContain('unlink one of them first');
    expect(memberRpc).not.toHaveBeenCalled();
    const bulk = await call(mergeBulk, { merges: [pair] });
    expect(bulk.answer.results[0]).toMatchObject({
      success: false,
      blockedBy: ['different_accounts'],
      error: single.answer.message,
    });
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

  it('names the data in a bulk merge and goes on', async () => {
    memberRpc.mockResolvedValueOnce(blocked).mockResolvedValueOnce({
      data: { success: true, source_user_id: ids.target },
      error: null,
    });
    const { status, answer } = await call(mergeBulk, { merges: [pair, back] });
    expect(status).toBe(200);
    expect(answer).toMatchObject({ successCount: 1, failCount: 1 });
    expect(answer.results[0].blockedBy).toEqual([
      'parent_links',
      'tutoring_sessions',
    ]);
    expect(answer.results[1]).not.toHaveProperty('blockedBy');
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
