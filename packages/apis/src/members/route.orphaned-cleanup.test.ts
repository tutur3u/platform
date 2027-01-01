import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DELETE,
  registerOrphanedWorkspaceCleanup,
  type OrphanedWorkspaceCleanup,
} from './route';

const mocks = vi.hoisted(() => ({ admin: vi.fn(), polar: vi.fn() }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async () => 'ws-a',
  getPermissions: async () => ({ withoutPermission: () => false }),
}));
vi.mock('@tuturuuu/payment/polar/server', () => ({
  createPolarClient: mocks.polar,
}));

const creator = 'abcdefab-cdef-4abc-8def-abcdefabcdef';
const member = 'fedcbafe-dcba-4fed-8cba-fedcbafedcba';
const directCleanup: OrphanedWorkspaceCleanup = {
  resume: async () => {},
  deleteWorkspace: async (_wsId, remove) => {
    const removed = await remove();
    if (removed.error) throw removed.error;
  },
};

const freePlan = { polar_subscription_id: 'sub-free', product_id: 'free' };
const freeProduct = { id: 'free', pricing_model: 'free', price: null };

function adminClient(options: {
  /** Somebody accepts an invitation while the subscriptions are ended. */
  joinsMeanwhile?: boolean;
  /** Whether the acting person may open Billing. */
  opensBilling?: boolean;
  /** The one member; the person to remove by default. */
  last?: string;
  /** Answers of the billing guard, one per read; the last one repeats. */
  paid?: Array<boolean | null>;
  protectedWorkspace?: boolean;
  subscriptions?: Array<typeof freePlan & { status?: string }>;
  workspaceMissingOnCleanup: boolean;
}) {
  const paid = [...(options.paid ?? [false])];
  let memberReads = 0;
  const writes: string[] = [];
  const from = vi.fn((table: string) => {
    let rows: Array<Record<string, unknown>> = [];
    if (table === 'workspaces') {
      const missing = options.workspaceMissingOnCleanup;
      rows = missing
        ? []
        : [{ id: 'ws-a', creator_id: creator, personal: false }];
    }
    // The member to remove is the last one, and gone at the later count.
    if (table === 'workspace_members') {
      const read = memberReads++;
      if (read === 0) rows = [{ user_id: options.last ?? member }];
      if (read === 2 && options.joinsMeanwhile) rows = [{ user_id: 'new' }];
    }
    if (table === 'workspace_secrets' && options.protectedWorkspace)
      rows = [{ value: 'true' }];
    if (table === 'workspace_subscriptions') rows = options.subscriptions ?? [];
    const query = {
      select: () => query,
      update: () => {
        writes.push(`update:${table}`);
        return query;
      },
      delete: () => {
        writes.push(table);
        return query;
      },
      eq: () => query,
      in: () => query,
      ilike: () => query,
      limit: () => query,
      order: () => query,
      neq: () => query,
      single: async () => ({ data: rows[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (
        resolve: (value: {
          data: Array<Record<string, unknown>>;
          error: null;
          count: number;
        }) => unknown
      ) =>
        Promise.resolve(
          resolve({ data: rows, error: null, count: rows.length })
        ),
    };
    return query;
  });
  const rpc = vi.fn(
    async (fn: string): Promise<{ data: unknown; error: unknown }> => ({
      data:
        fn === 'has_workspace_permission'
          ? options.opensBilling === true
          : 'removed',
      error: null,
    })
  );
  // The workspace delete runs through the private erase-and-delete function.
  const schema = vi.fn(() => ({
    from: () => ({
      select: () => ({
        in: async () => ({ data: [freeProduct], error: null }),
      }),
    }),
    rpc: async (fn: string) => {
      if (fn === 'workspace_has_blocking_subscription') {
        const data = paid.length > 1 ? paid.shift() : paid[0];
        return { data, error: data === null ? { code: '57014' } : null };
      }
      writes.push(`rpc:${fn}`);
      return { data: 'deleted', error: null };
    },
  }));
  const auth = {
    admin: {
      getUserById: async (id: string) => ({
        data: { user: { id } },
        error: null,
      }),
    },
  };
  return { auth, from, rpc, schema, writes };
}

function removeMember(target = member) {
  return DELETE(
    new NextRequest(`https://example.invalid/members?id=${target}`, {
      method: 'DELETE',
    }),
    { params: Promise.resolve({ wsId: 'ws-a' }) },
    { supabase: {} as never, user: { id: 'actor' } }
  );
}

describe('orphaned workspace cleanup', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.polar.mockReset();
    registerOrphanedWorkspaceCleanup(directCleanup);
  });

  afterEach(() => {
    registerOrphanedWorkspaceCleanup(directCleanup);
    vi.restoreAllMocks();
  });

  it('deletes an orphaned workspace through the registered cleanup', async () => {
    const admin = adminClient({ workspaceMissingOnCleanup: false });
    mocks.admin.mockResolvedValue(admin);
    const calls: string[] = [];
    registerOrphanedWorkspaceCleanup({
      resume: async (wsId) => {
        calls.push(`resume:${wsId}`);
      },
      deleteWorkspace: async (wsId, remove) => {
        calls.push(`delete:${wsId}`);
        const removed = await remove();
        if (removed.error) throw removed.error;
      },
    });

    const response = await removeMember();

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ workspace_deleted: true });
    expect(calls).toEqual(['delete:ws-a']);
    expect(admin.writes).toContain('rpc:delete_workspace_erasing_mira');
  });

  it('resumes erasure when the workspace row is already gone', async () => {
    const admin = adminClient({ workspaceMissingOnCleanup: true });
    mocks.admin.mockResolvedValue(admin);
    const calls: string[] = [];
    registerOrphanedWorkspaceCleanup({
      resume: async (wsId) => {
        calls.push(`resume:${wsId}`);
      },
      deleteWorkspace: async () => {
        calls.push('delete');
      },
    });

    const response = await removeMember();

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ workspace_deleted: false });
    expect(calls).toEqual(['resume:ws-a']);
    expect(admin.writes).not.toContain('rpc:delete_workspace_erasing_mira');
  });

  it('keeps the workspace when the registered delete fails', async () => {
    const admin = adminClient({ workspaceMissingOnCleanup: false });
    mocks.admin.mockResolvedValue(admin);
    registerOrphanedWorkspaceCleanup({
      resume: async () => {},
      deleteWorkspace: async () => {
        throw new Error('erase failed');
      },
    });

    const response = await removeMember();

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ workspace_deleted: false });
    expect(admin.writes).not.toContain('rpc:delete_workspace_erasing_mira');
  });

  it('refuses the last member while a paid plan runs, before anything changes', async () => {
    const admin = adminClient({
      paid: [true],
      workspaceMissingOnCleanup: false,
    });
    mocks.admin.mockResolvedValue(admin);

    const response = await removeMember();

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 'WORKSPACE_BILLING_OPEN',
    });
    expect(admin.rpc).not.toHaveBeenCalledWith(
      'remove_workspace_member_guarded_in_mode',
      expect.anything()
    );
    expect(admin.writes).toEqual([]);
    expect(mocks.polar).not.toHaveBeenCalled();
  });

  it('refuses it in a workspace that is protected from deletion too', async () => {
    const admin = adminClient({
      paid: [true],
      protectedWorkspace: true,
      workspaceMissingOnCleanup: false,
    });
    mocks.admin.mockResolvedValue(admin);

    expect((await removeMember()).status).toBe(409);
    expect(admin.rpc).not.toHaveBeenCalledWith(
      'remove_workspace_member_guarded_in_mode',
      expect.anything()
    );
    expect(admin.writes).toEqual([]);
  });

  it.each([
    ['a running plan', 'past_due', true, 'WORKSPACE_PLAN_ACTIVE'],
    ['an unpaid plan', 'unpaid', true, 'WORKSPACE_BILLING_OPEN'],
    ['a running plan', 'active', false, 'WORKSPACE_BILLING_OPEN'],
  ])(
    'sends to Billing only for %s (%s, may open Billing: %s)',
    async (_name, status, opensBilling, code) => {
      mocks.admin.mockResolvedValue(
        adminClient({
          opensBilling,
          paid: [true],
          subscriptions: [
            freePlan,
            { polar_subscription_id: 'sub', product_id: 'plus', status },
          ],
          workspaceMissingOnCleanup: false,
        })
      );

      const response = await removeMember();
      const body = await response.json();

      expect(response.status).toBe(409);
      expect(body.code).toBe(code);
      if (code === 'WORKSPACE_PLAN_ACTIVE')
        expect(body.billingUrl).toMatch(/\/ws-a\/billing$/u);
      else expect(body).not.toHaveProperty('billingUrl');
    }
  );

  it('keeps a protected workspace on a free plan without members', async () => {
    const admin = adminClient({
      protectedWorkspace: true,
      workspaceMissingOnCleanup: false,
    });
    mocks.admin.mockResolvedValue(admin);

    const response = await removeMember();

    expect(await response.json()).toMatchObject({ workspace_deleted: false });
    expect(admin.writes).not.toContain('rpc:delete_workspace_erasing_mira');
    expect(console.error).not.toHaveBeenCalled();
  });

  it('tells a creator that creators stay, not to end the plan', async () => {
    const admin = adminClient({
      last: creator,
      paid: [true],
      workspaceMissingOnCleanup: false,
    });
    admin.rpc.mockResolvedValue({ data: 'creator_protected', error: null });
    mocks.admin.mockResolvedValue(admin);

    const response = await removeMember(creator);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 'WORKSPACE_CREATOR_PROTECTED',
    });
  });

  it('keeps the workspace for somebody who joins meanwhile', async () => {
    const admin = adminClient({
      joinsMeanwhile: true,
      workspaceMissingOnCleanup: false,
    });
    mocks.admin.mockResolvedValue(admin);

    const response = await removeMember();

    expect(await response.json()).toMatchObject({ workspace_deleted: false });
    expect(admin.writes).not.toContain('rpc:delete_workspace_erasing_mira');
  });

  it('changes nothing when the billing cannot be read', async () => {
    const admin = adminClient({
      paid: [null],
      workspaceMissingOnCleanup: false,
    });
    mocks.admin.mockResolvedValue(admin);

    expect((await removeMember()).status).toBe(500);
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(admin.writes).toEqual([]);
  });

  it.each([
    ['a plan was bought meanwhile', true],
    ['its billing can no longer be read', null],
  ])('keeps the empty workspace when %s', async (_name, later) => {
    const admin = adminClient({
      paid: [false, later],
      workspaceMissingOnCleanup: false,
    });
    mocks.admin.mockResolvedValue(admin);

    const response = await removeMember();

    expect(await response.json()).toMatchObject({ workspace_deleted: false });
    expect(admin.writes).not.toContain('rpc:delete_workspace_erasing_mira');
    expect(mocks.polar).not.toHaveBeenCalled();
    // Nobody can open it any more, so the log has to name it.
    expect(console.error).toHaveBeenCalledWith(
      'Workspace without members kept',
      expect.objectContaining({ wsId: 'ws-a' })
    );
  });

  it('ends every free subscription before the workspace is deleted', async () => {
    const admin = adminClient({
      subscriptions: [
        freePlan,
        { ...freePlan, polar_subscription_id: 'sub-free-2' },
      ],
      workspaceMissingOnCleanup: false,
    });
    mocks.admin.mockResolvedValue(admin);
    const ended: string[] = [];
    mocks.polar.mockReturnValue({
      subscriptions: {
        get: async () => ({ amount: 0, status: 'active' }),
        update: async ({ id }: { id: string }) => {
          expect(admin.writes).not.toContain(
            'rpc:delete_workspace_erasing_mira'
          );
          ended.push(id);
        },
      },
    });

    const response = await removeMember();

    expect(await response.json()).toMatchObject({ workspace_deleted: true });
    expect(ended).toEqual(['sub-free', 'sub-free-2']);
    expect(admin.writes).toContain('rpc:delete_workspace_erasing_mira');
  });

  it('keeps the workspace when a free subscription cannot be ended', async () => {
    const admin = adminClient({
      subscriptions: [freePlan],
      workspaceMissingOnCleanup: false,
    });
    mocks.admin.mockResolvedValue(admin);
    mocks.polar.mockReturnValue({
      subscriptions: {
        get: async () => ({ amount: 0, status: 'active' }),
        update: async () => {
          throw new Error('provider unavailable');
        },
      },
    });

    const response = await removeMember();

    expect(await response.json()).toMatchObject({ workspace_deleted: false });
    expect(admin.writes).not.toContain('rpc:delete_workspace_erasing_mira');
  });
});
