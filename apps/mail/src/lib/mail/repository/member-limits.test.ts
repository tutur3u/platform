import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MailMailboxRole, MailRouteContext } from '../types';

const getAdminClientMock = vi.fn();

vi.mock('./search', () => ({ queryMailMessageRows: vi.fn() }));
vi.mock('./shared', async (original) => ({
  ...(await original<typeof import('./shared')>()),
  ensureSystemLabels: async () => undefined,
  getAdminClient: (...args: unknown[]) => getAdminClientMock(...args),
}));

import { requireMailboxAccess } from './bootstrap';
import {
  listMailboxMemberCandidates,
  listMailboxMembers,
  removeMailboxMember,
  upsertMailboxMember,
} from './members';

const ctx: MailRouteContext = {
  normalizedWsId: '00000000-0000-0000-0000-000000000000',
  supabase: {} as MailRouteContext['supabase'],
  user: { email: 'actor@tuturuuu.com', id: 'actor' },
};

/**
 * The real access check over an in-memory membership row. Public RPCs answer
 * true, so the actor also holds every root workspace permission.
 */
function signIn(
  role: MailMailboxRole | null,
  {
    rpcError,
    status = 'active',
    type = 'shared',
  }: { rpcError?: unknown; status?: string; type?: string } = {}
) {
  const rpc = vi.fn(async (fn: string) => {
    if (rpcError) return { data: null, error: rpcError };
    if (fn === 'list_mailbox_member_candidates')
      return {
        data: [
          {
            avatar_url: null,
            display_name: 'Target Person',
            email: 'target@tuturuuu.com',
            user_id: 'target',
          },
        ],
        error: null,
      };
    if (fn === 'upsert_mailbox_member_audited')
      return {
        data: {
          auditId: 'audit',
          member: {
            created_at: '2026-12-17T00:00:00.000Z',
            role: 'sender',
            user_id: 'target',
          },
        },
        error: null,
      };
    return { data: { auditId: 'audit', removed: true }, error: null };
  });
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const query = {
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return query;
      },
      in: async () => ({ data: [], error: null }),
      maybeSingle: async () => ({
        data:
          table === 'mail_mailbox_members'
            ? filters.user_id === 'actor' &&
              filters.mailbox_id === 'mailbox' &&
              role && { role }
            : table === 'mail_mailboxes'
              ? {
                  address: 'shared@tuturuuu.com',
                  created_by: 'actor',
                  display_name: 'Shared',
                  domain_id: 'domain',
                  id: 'mailbox',
                  metadata: {},
                  status,
                  type,
                }
              : null,
        error: null,
      }),
      select: () => query,
    };
    return query;
  };
  getAdminClientMock.mockResolvedValue({
    from,
    rpc: async () => ({ data: true, error: null }),
    schema: () => ({ from, rpc }),
  });
  return rpc;
}

const upsert = () =>
  upsertMailboxMember({
    ctx,
    mailboxId: 'mailbox',
    payload: { role: 'sender', userId: 'target' },
  });
const remove = () =>
  removeMailboxMember({ ctx, mailboxId: 'mailbox', userId: 'target' });
const candidates = (query?: string) =>
  listMailboxMemberCandidates({ ctx, mailboxId: 'mailbox', query });

describe('who may manage a shared mailbox', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([null, 'sender', 'viewer'] as const)(
    'refuses a %s member before any membership call, whatever their workspace permissions',
    async (role) => {
      const rpc = signIn(role);
      expect(await upsert()).toMatchObject({ code: 'forbidden', status: 403 });
      expect(await remove()).toMatchObject({ code: 'forbidden', status: 403 });
      expect(await candidates()).toBeNull();
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it('gives an owner no access to an inactive mailbox', async () => {
    signIn('owner', { status: 'disabled' });
    expect(await requireMailboxAccess(ctx, 'mailbox', ['owner'])).toBeNull();
    expect(await candidates()).toBeNull();
    signIn('owner');
    expect(
      await requireMailboxAccess(ctx, 'mailbox', ['owner'])
    ).not.toBeNull();
  });

  it('does not show the member list to someone outside the mailbox', async () => {
    signIn(null);
    expect(await listMailboxMembers({ ctx, mailboxId: 'mailbox' })).toBeNull();
  });

  it('lets an owner act, always as themselves', async () => {
    const rpc = signIn('owner');
    expect(await upsert()).toMatchObject({ ok: true });
    expect(await remove()).toMatchObject({ ok: true });
    expect(await candidates(`  ${'x'.repeat(200)}  `)).toEqual([
      {
        avatarUrl: null,
        email: 'target@tuturuuu.com',
        fullName: 'Target Person',
        userId: 'target',
      },
    ]);
    expect(rpc.mock.calls).toEqual([
      [
        'upsert_mailbox_member_audited',
        {
          p_actor_id: 'actor',
          p_mailbox_id: 'mailbox',
          p_role: 'sender',
          p_target_user_id: 'target',
        },
      ],
      [
        'remove_mailbox_member_audited',
        {
          p_actor_id: 'actor',
          p_mailbox_id: 'mailbox',
          p_target_user_id: 'target',
        },
      ],
      [
        'list_mailbox_member_candidates',
        {
          p_actor_id: 'actor',
          p_limit: 20,
          p_mailbox_id: 'mailbox',
          p_query: 'x'.repeat(120),
        },
      ],
    ]);
  });

  it('keeps people search from mailbox admins and personal mailbox owners', async () => {
    const admin = signIn('admin');
    expect(await candidates()).toBeNull();
    expect(admin).not.toHaveBeenCalled();
    const personal = signIn('owner', { type: 'personal' });
    expect(await candidates()).toBeNull();
    expect(personal).not.toHaveBeenCalled();
  });

  it('offers no people before the candidate migration applies', async () => {
    signIn('owner', { rpcError: { code: 'PGRST202', message: 'missing' } });
    expect(await candidates()).toEqual([]);
    signIn('owner', { rpcError: { code: '57014', message: 'timeout' } });
    await expect(candidates()).rejects.toThrow('member candidates');
  });
});
