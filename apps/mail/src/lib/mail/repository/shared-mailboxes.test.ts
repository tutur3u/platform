import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MailRouteContext } from '../types';

const getAdminClientMock = vi.fn();
const ensureSystemLabelsMock = vi.fn<(...args: unknown[]) => Promise<void>>(
  async () => undefined
);
const requireMailboxAccessMock = vi.fn();

vi.mock('./shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./shared')>();
  return {
    ...actual,
    ensureSystemLabels: (...args: unknown[]) => ensureSystemLabelsMock(...args),
    getAdminClient: (...args: unknown[]) => getAdminClientMock(...args),
  };
});

vi.mock('./bootstrap', () => ({
  requireMailboxAccess: (...args: unknown[]) =>
    requireMailboxAccessMock(...args),
}));

import {
  listMailboxMembers,
  removeMailboxMember,
  upsertMailboxMember,
} from './members';
import { createSharedMailbox, deleteSharedMailbox } from './shared-mailboxes';

const ctx: MailRouteContext = {
  normalizedWsId: '00000000-0000-0000-0000-000000000000',
  supabase: {} as MailRouteContext['supabase'],
  user: {
    email: 'phucvo@tuturuuu.com',
    id: 'owner-user-id',
  },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('shared mailbox lifecycle', () => {
  it('creates an audited shared mailbox and initializes system labels', async () => {
    const rpc = vi.fn(async () => ({
      data: {
        auditId: 'audit-1',
        mailbox: {
          address: 'marketing@tuturuuu.com',
          display_name: 'Marketing',
          domain_id: 'domain-1',
          id: 'mb-marketing',
          sender_name: 'Marketing',
          status: 'active',
          type: 'shared',
        },
      },
      error: null,
    }));
    getAdminClientMock.mockResolvedValue({
      schema: () => ({ rpc }),
    });

    const result = await createSharedMailbox({
      ctx,
      payload: {
        address: 'marketing@tuturuuu.com',
        displayName: 'Marketing',
      },
    });

    expect(result).toMatchObject({
      auditId: 'audit-1',
      mailbox: {
        address: 'marketing@tuturuuu.com',
        displayName: 'Marketing',
        id: 'mb-marketing',
        role: 'owner',
        type: 'shared',
      },
      ok: true,
    });
    expect(ensureSystemLabelsMock).toHaveBeenCalledWith(
      expect.anything(),
      'mb-marketing'
    );
    expect(rpc).toHaveBeenCalledWith('create_shared_mailbox', {
      p_actor_id: 'owner-user-id',
      p_address: 'marketing@tuturuuu.com',
      p_display_name: 'Marketing',
    });
  });

  it('refuses creating a shared mailbox for non-admins or existing accounts', async () => {
    for (const [code, expectedStatus] of [
      ['forbidden', 403],
      ['account_owns_address', 409],
      ['address_exists', 409],
    ] as const) {
      getAdminClientMock.mockResolvedValue({
        schema: () => ({
          rpc: vi.fn(async () => ({ data: { error: code }, error: null })),
        }),
      });

      const result = await createSharedMailbox({
        ctx,
        payload: { address: 'marketing@tuturuuu.com' },
      });
      expect(result).toMatchObject({
        code,
        ok: false,
        status: expectedStatus,
      });
    }
  });

  it('refuses deleting a shared mailbox that is the active catch-all target', async () => {
    getAdminClientMock.mockResolvedValue({
      schema: () => ({
        rpc: vi.fn(async () => ({
          data: { error: 'catch_all_target' },
          error: null,
        })),
      }),
    });

    const result = await deleteSharedMailbox({
      ctx,
      mailboxId: 'mb-catch-all',
    });
    expect(result).toMatchObject({
      code: 'catch_all_target',
      ok: false,
      status: 409,
    });
  });

  it('deletes a shared mailbox and returns audit evidence', async () => {
    getAdminClientMock.mockResolvedValue({
      schema: () => ({
        rpc: vi.fn(async () => ({
          data: {
            address: 'marketing@tuturuuu.com',
            auditId: 'audit-del-1',
            deleted: true,
            mailboxId: 'mb-marketing',
          },
          error: null,
        })),
      }),
    });

    const result = await deleteSharedMailbox({
      ctx,
      mailboxId: 'mb-marketing',
    });
    expect(result).toEqual({
      address: 'marketing@tuturuuu.com',
      auditId: 'audit-del-1',
      deleted: true,
      mailboxId: 'mb-marketing',
      ok: true,
    });
  });
});

describe('audited mailbox member management', () => {
  function createMemberAdmin(rpc: ReturnType<typeof vi.fn>) {
    const profileTable = (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data:
              table === 'users'
                ? { display_name: 'Team Member' }
                : { email: 'member@tuturuuu.com', full_name: 'Team Member' },
            error: null,
          }),
        }),
      }),
    });
    const privateFrom = () => ({
      select: () => ({
        eq: () => ({
          order: async () => ({
            data: [
              {
                created_at: '2026-12-17T00:00:00.000Z',
                role: 'owner',
                user_id: 'owner-user-id',
              },
            ],
            error: null,
          }),
        }),
      }),
    });
    return {
      from: profileTable,
      schema: () => ({
        from: privateFrom,
        rpc,
      }),
    };
  }

  it('allows shared mailbox members (sender/viewer) to list members', async () => {
    const admin = createMemberAdmin(vi.fn());
    requireMailboxAccessMock.mockResolvedValue({
      admin,
      mailbox: {
        domainId: 'domain-1',
        groupPolicy: null,
        id: 'mb-shared',
        type: 'shared',
      },
      role: 'sender',
    });

    const members = await listMailboxMembers({ ctx, mailboxId: 'mb-shared' });
    expect(members).toHaveLength(1);
    expect(members?.[0]?.role).toBe('owner');
  });

  it('adds a shared mailbox member by confirmed email and records audit', async () => {
    const rpc = vi.fn(async (fn: string) => {
      if (fn === 'find_confirmed_readable_user_by_email') {
        return {
          data: [
            {
              display_name: 'Team Member',
              email: 'member@tuturuuu.com',
              user_id: 'member-user-id',
            },
          ],
          error: null,
        };
      }
      if (fn === 'upsert_mailbox_member_audited') {
        return {
          data: {
            auditId: 'audit-add-1',
            member: {
              created_at: '2026-12-17T00:00:00.000Z',
              role: 'sender',
              user_id: 'member-user-id',
            },
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });
    requireMailboxAccessMock.mockResolvedValue({
      admin: createMemberAdmin(rpc),
      mailbox: {
        domainId: 'domain-1',
        groupPolicy: null,
        id: 'mb-shared',
        type: 'shared',
      },
      role: 'owner',
    });

    const result = await upsertMailboxMember({
      ctx,
      mailboxId: 'mb-shared',
      payload: { email: 'member@tuturuuu.com', role: 'sender' },
    });

    expect(result).toMatchObject({
      auditId: 'audit-add-1',
      member: {
        email: 'member@tuturuuu.com',
        role: 'sender',
        userId: 'member-user-id',
      },
      ok: true,
    });
    expect(rpc).toHaveBeenCalledWith('upsert_mailbox_member_audited', {
      p_actor_id: 'owner-user-id',
      p_mailbox_id: 'mb-shared',
      p_role: 'sender',
      p_target_user_id: 'member-user-id',
    });
  });

  it.each([
    ['last_member', 409],
    ['last_owner', 409],
    ['last_manager', 409],
    ['last_catch_all_reader', 409],
    ['forbidden', 403],
  ] as const)(
    'returns %s (%d) when member removal violates invariant or permissions',
    async (code, expectedStatus) => {
      const rpc = vi.fn(async () => ({ data: { error: code }, error: null }));
      requireMailboxAccessMock.mockResolvedValue({
        admin: createMemberAdmin(rpc),
        mailbox: {
          domainId: 'domain-1',
          groupPolicy: null,
          id: 'mb-shared',
          type: 'shared',
        },
        role: 'owner',
      });

      const result = await removeMailboxMember({
        ctx,
        mailboxId: 'mb-shared',
        userId: 'owner-user-id',
      });

      expect(result).toMatchObject({
        code,
        ok: false,
        status: expectedStatus,
      });
    }
  );
});
