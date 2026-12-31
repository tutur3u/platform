import { beforeEach, describe, expect, it, vi } from 'vitest';

const memberRpc = vi.hoisted(() => vi.fn());
const adminRpc = vi.hoisted(() => vi.fn());
const createAdminClient = vi.hoisted(() => vi.fn());
const withoutPermission = vi.hoisted(() => vi.fn());

// Finds every contact and has no rows to move.
const lookup = vi.hoisted(() => () => {
  const query: Record<string, unknown> = {
    select: () => query,
    eq: () => query,
    in: () => query,
    maybeSingle: async () => ({ data: { id: 'found' }, error: null }),
    // biome-ignore lint/suspicious/noThenProperty: a query can be awaited
    then: (done: (result: unknown) => unknown) =>
      Promise.resolve({ count: 0, error: null }).then(done),
  };
  return query;
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({ rpc: memberRpc, from: lookup }),
  createAdminClient,
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({ user: { id: 'actor-1' } }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async () => 'ws-1',
  verifyWorkspaceMembershipType: async () => ({ ok: true }),
  getPermissions: async () => ({ withoutPermission }),
}));

import { POST as merge } from './merge';

const token = { authorization: 'Bearer fixture' };
const dart = { ...token, 'user-agent': 'Dart/3.9 (dart:io)' };
const mergeFrom = async (headers: Record<string, string>) => {
  const response = await merge(
    new Request('https://example.com', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sourceId: '11111111-1111-4111-8111-111111111111',
        targetId: '22222222-2222-4222-8222-222222222222',
      }),
    }),
    { params: Promise.resolve({ wsId: 'ws-1' }) }
  );
  return { status: response.status, answer: await response.json() };
};

describe('where contacts can be merged', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    withoutPermission.mockReset().mockReturnValue(false);
    memberRpc.mockReset().mockResolvedValue({
      data: { success: true },
      error: null,
    });
    adminRpc.mockReset().mockResolvedValue({ data: null, error: null });
    createAdminClient.mockReset().mockResolvedValue({
      schema: () => ({ rpc: adminRpc, from: lookup }),
      from: lookup,
    });
  });

  it.each([
    ['every version of the phone app', dart],
    [
      'a phone app with its own credential',
      { ...token, 'x-tuturuuu-mobile-client': 'fixture' },
    ],
  ])('sends %s to the website before any write', async (_, headers) => {
    const { status, answer } = await mergeFrom(headers);
    expect(status).toBe(409);
    // The phone shows an answer only for codes that start like this.
    expect(answer.code).toBe('CONTACT_MERGE_BLOCKED:use_website');
    expect(answer.message).toContain('on the website, tuturuuu.com');
    expect(answer.message).toContain('trên trang web tuturuuu.com');
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(memberRpc).not.toHaveBeenCalled();
  });

  it.each([
    ['the website', { cookie: 'session=fixture', 'user-agent': 'Mozilla/5.0' }],
    [
      'the website through the Contacts proxy',
      { ...token, cookie: 'session=fixture', 'user-agent': 'Mozilla/5.0' },
    ],
    ['the command line on Node', { ...token, 'user-agent': 'node' }],
    ['the command line on Bun', { ...token, 'user-agent': 'Bun/1.5.0' }],
    ['a caller that does not name itself', token],
  ])('still merges for %s', async (_, headers) => {
    const { status } = await mergeFrom(headers);
    expect(status).toBe(200);
    expect(adminRpc).toHaveBeenCalledOnce();
    expect(memberRpc).toHaveBeenCalledTimes(4);
  });

  it('checks the permission first', async () => {
    withoutPermission.mockReturnValue(true);
    const { status, answer } = await mergeFrom(dart);
    expect(status).toBe(403);
    expect(answer).not.toHaveProperty('code');
  });
});
