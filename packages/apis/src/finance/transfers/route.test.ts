import { beforeEach, describe, expect, it, vi } from 'vitest';
import { transactionTagQuery } from '../reference.fixture';
import type { FinanceRouteAuthContext } from '../request-access';

const mocks = vi.hoisted(() => {
  const getPermissions = vi.fn();
  const getWorkspaceConfig = vi.fn();
  const normalizeWorkspaceId = vi.fn();
  const linkedUserSingle = vi.fn();
  const transferLinks = vi.fn();
  const walletIn = vi.fn();
  const adminTransactionSelectIn = vi.fn();
  const adminTransactionUpsert = vi.fn();
  const transactionInsertSingle = vi.fn();
  const transferInsert = vi.fn();
  const transferDeleteSecondEq = vi.fn();
  const tagInsert = vi.fn();
  const tagDeleteIn = vi.fn();

  const sessionSupabase = {
    auth: {
      getUser: vi.fn(),
    },
    from: vi.fn((table: string) => {
      if (table === 'workspace_user_linked_users') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                single: linkedUserSingle,
              })),
            })),
          })),
        };
      }

      if (table === 'workspace_members') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn(),
              })),
            })),
          })),
        };
      }

      // Phones reach the database as `authenticated`, which holds no grant on
      // transactions and cannot see transfer links.
      throw new Error(`Unexpected session table: ${table}`);
    }),
  };

  const privateSupabase = {
    from: vi.fn((table: string) => {
      if (table === 'workspace_wallets') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              in: walletIn,
            })),
          })),
        };
      }
      throw new Error(`Unexpected private table: ${table}`);
    }),
    rpc: vi.fn(async (fn: string) => {
      if (fn === 'lookup_finance_instrument_transaction_link') {
        return { data: null, error: null };
      }
      throw new Error(`Unexpected private rpc: ${fn}`);
    }),
  };

  const adminSupabase = {
    schema: vi.fn((schema: string) => {
      if (schema !== 'private') {
        throw new Error(`Unexpected admin schema: ${schema}`);
      }
      return privateSupabase;
    }),
    from: vi.fn((table: string) => {
      if (table === 'wallet_transactions') {
        return {
          insert: vi.fn(() => ({
            select: vi.fn(() => ({
              single: transactionInsertSingle,
            })),
          })),
          delete: vi.fn(() => ({
            eq: vi.fn(),
            in: vi.fn(),
          })),
          select: vi.fn(() => ({
            in: adminTransactionSelectIn,
          })),
          upsert: adminTransactionUpsert,
        };
      }
      if (table === 'workspace_wallet_transfers') {
        return {
          insert: transferInsert,
          select: vi.fn(() => ({ or: transferLinks })),
          delete: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: transferDeleteSecondEq,
            })),
          })),
        };
      }

      if (table === 'transaction_tags')
        return transactionTagQuery(['33333333-3333-4333-8333-333333333333']);
      if (table === 'wallet_transaction_tags') {
        return {
          delete: vi.fn(() => ({
            in: tagDeleteIn,
          })),
          insert: tagInsert,
        };
      }

      throw new Error(`Unexpected admin table: ${table}`);
    }),
    rpc: vi.fn(),
  };

  return {
    adminSupabase,
    adminTransactionSelectIn,
    adminTransactionUpsert,
    getPermissions,
    getWorkspaceConfig,
    transferLinks,
    linkedUserSingle,
    normalizeWorkspaceId,
    sessionSupabase,
    tagInsert,
    tagDeleteIn,
    transactionInsertSingle,
    transferDeleteSecondEq,
    transferInsert,
    walletIn,
  };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.adminSupabase)),
  createClient: vi.fn(() => Promise.resolve(mocks.sessionSupabase)),
}));

// Role whitelist enforcement is covered by finance-write-boundaries.test.ts.
vi.mock('../workspace-references', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../workspace-references')>()),
  validateFinanceWalletWriteAccess: vi.fn().mockResolvedValue(null),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => {
  return {
    getPermissions: mocks.getPermissions,
    getWorkspaceConfig: mocks.getWorkspaceConfig,
    normalizeWorkspaceId: mocks.normalizeWorkspaceId,
    verifyWorkspaceMembershipType: vi.fn(async () => ({
      ok: true,
      membershipType: 'MEMBER' as const,
    })),
  };
});

function mockLinkedTransfer() {
  mocks.transferLinks.mockResolvedValue({
    data: [
      {
        from_transaction_id: '11111111-1111-4111-8111-111111111111',
        to_transaction_id: '22222222-2222-4222-8222-222222222222',
      },
    ],
    error: null,
  });
}

describe('transfers route', () => {
  const withPermissions = (granted: string[]) => ({
    withoutPermission: vi.fn(
      (permission: string) => !granted.includes(permission)
    ),
  });

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();

    mocks.normalizeWorkspaceId.mockResolvedValue(
      '00000000-0000-0000-0000-000000000000'
    );
    mocks.getPermissions.mockResolvedValue({
      withoutPermission: vi.fn(() => false),
    });
    mocks.getWorkspaceConfig.mockResolvedValue(null);
    mocks.sessionSupabase.auth.getUser.mockResolvedValue({
      data: {
        user: {
          id: 'user-1',
        },
      },
    });
    mocks.linkedUserSingle.mockResolvedValue({
      data: {
        virtual_user_id: 'virtual-user-1',
      },
      error: null,
    });
    mocks.walletIn.mockResolvedValue({
      data: [
        {
          id: '11111111-1111-1111-1111-111111111111',
          currency: 'USD',
        },
        {
          id: '22222222-2222-2222-2222-222222222222',
          currency: 'USD',
        },
      ],
      error: null,
    });
    mocks.transferLinks.mockResolvedValue({
      data: [],
      error: null,
    });
    mocks.adminTransactionSelectIn.mockResolvedValue({
      data: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          is_amount_confidential: false,
          is_category_confidential: false,
          is_description_confidential: false,
          wallet_id: '11111111-1111-1111-1111-111111111111',
        },
        {
          id: '22222222-2222-4222-8222-222222222222',
          is_amount_confidential: false,
          is_category_confidential: false,
          is_description_confidential: false,
          wallet_id: '22222222-2222-2222-2222-222222222222',
        },
      ],
      error: null,
    });
    mocks.adminTransactionUpsert.mockResolvedValue({
      error: null,
    });
    mocks.transferDeleteSecondEq.mockResolvedValue({
      error: null,
    });
    mocks.tagDeleteIn.mockResolvedValue({
      error: null,
    });
    mocks.transactionInsertSingle
      .mockResolvedValueOnce({
        data: {
          id: 'from-tx-1',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          id: 'to-tx-1',
        },
        error: null,
      });
    mocks.transferInsert.mockResolvedValue({
      error: null,
    });
    mocks.tagInsert.mockResolvedValue({
      error: null,
    });
  });

  it('creates transfer transactions through sbAdmin instead of the request client', async () => {
    const { POST } = await import('./route.js');

    const response = await POST(
      new Request('http://localhost/api/workspaces/ws-1/transfers', {
        method: 'POST',
        body: JSON.stringify({
          origin_wallet_id: '11111111-1111-1111-1111-111111111111',
          destination_wallet_id: '22222222-2222-2222-2222-222222222222',
          amount: 25,
          taken_at: '2026-03-30T08:00:00.000Z',
          description: 'Transfer',
          tag_ids: ['33333333-3333-4333-8333-333333333333'],
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      message: 'success',
      from_transaction_id: 'from-tx-1',
      to_transaction_id: 'to-tx-1',
    });
    expect(mocks.adminSupabase.from).toHaveBeenCalledWith(
      'wallet_transactions'
    );
    expect(mocks.adminSupabase.from).toHaveBeenCalledWith(
      'wallet_transaction_tags'
    );
    expect(mocks.sessionSupabase.from).not.toHaveBeenCalledWith(
      'wallet_transactions'
    );
    expect(mocks.sessionSupabase.from).not.toHaveBeenCalledWith(
      'wallet_transaction_tags'
    );
  });

  it('rejects non-default source wallets on create without wallet override permissions', async () => {
    const { POST } = await import('./route.js');

    mocks.getWorkspaceConfig.mockResolvedValue('wallet-default');
    mocks.getPermissions.mockResolvedValue(
      withPermissions(['create_transactions'])
    );

    const response = await POST(
      new Request('http://localhost/api/workspaces/ws-1/transfers', {
        method: 'POST',
        body: JSON.stringify({
          origin_wallet_id: '11111111-1111-1111-1111-111111111111',
          destination_wallet_id: '22222222-2222-2222-2222-222222222222',
          amount: 25,
          taken_at: '2026-03-30T08:00:00.000Z',
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      message:
        'Insufficient permissions to override the default wallet for new transactions',
    });
  });

  it('rejects non-default destination wallets on create without wallet override permissions', async () => {
    const { POST } = await import('./route.js');

    mocks.getWorkspaceConfig.mockResolvedValue(
      '11111111-1111-1111-1111-111111111111'
    );
    mocks.getPermissions.mockResolvedValue(
      withPermissions(['create_transactions'])
    );

    const response = await POST(
      new Request('http://localhost/api/workspaces/ws-1/transfers', {
        method: 'POST',
        body: JSON.stringify({
          origin_wallet_id: '11111111-1111-1111-1111-111111111111',
          destination_wallet_id: '22222222-2222-2222-2222-222222222222',
          amount: 25,
          taken_at: '2026-03-30T08:00:00.000Z',
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      message:
        'Insufficient permissions to override the default wallet for new transactions',
    });
    expect(mocks.transactionInsertSingle).not.toHaveBeenCalled();
    expect(mocks.transferInsert).not.toHaveBeenCalled();
  });

  it('allows create-only wallet override permission for new transfers', async () => {
    const { POST } = await import('./route.js');

    mocks.getWorkspaceConfig.mockResolvedValue('wallet-default');
    mocks.getPermissions.mockResolvedValue(
      withPermissions(['create_transactions', 'set_finance_wallets_on_create'])
    );

    const response = await POST(
      new Request('http://localhost/api/workspaces/ws-1/transfers', {
        method: 'POST',
        body: JSON.stringify({
          origin_wallet_id: '11111111-1111-1111-1111-111111111111',
          destination_wallet_id: '22222222-2222-2222-2222-222222222222',
          amount: 25,
          taken_at: '2026-03-30T08:00:00.000Z',
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      message: 'success',
      from_transaction_id: 'from-tx-1',
      to_transaction_id: 'to-tx-1',
    });
  });

  it('migrates existing transactions into an id-preserving transfer', async () => {
    const { PATCH } = await import('./route.js');

    const response = await PATCH(
      new Request('http://localhost/api/workspaces/ws-1/transfers', {
        method: 'PATCH',
        body: JSON.stringify({
          origin_transaction_id: '11111111-1111-4111-8111-111111111111',
          destination_transaction_id: '22222222-2222-4222-8222-222222222222',
          origin_wallet_id: '11111111-1111-1111-1111-111111111111',
          destination_wallet_id: '22222222-2222-2222-2222-222222222222',
          amount: 25,
          taken_at: '2026-03-30T08:00:00.000Z',
          description: 'Migrated transfer',
          report_opt_in: true,
          tag_ids: ['33333333-3333-4333-8333-333333333333'],
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      message: 'success',
      from_transaction_id: '11111111-1111-4111-8111-111111111111',
      to_transaction_id: '22222222-2222-4222-8222-222222222222',
    });
    expect(mocks.transferInsert).toHaveBeenCalledWith({
      from_transaction_id: '11111111-1111-4111-8111-111111111111',
      to_transaction_id: '22222222-2222-4222-8222-222222222222',
    });
    expect(mocks.adminTransactionUpsert).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          id: '11111111-1111-4111-8111-111111111111',
          amount: -25,
          category_id: null,
          description: 'Migrated transfer',
          report_opt_in: true,
          wallet_id: '11111111-1111-1111-1111-111111111111',
        }),
        expect.objectContaining({
          id: '22222222-2222-4222-8222-222222222222',
          amount: 25,
          category_id: null,
          description: 'Migrated transfer',
          report_opt_in: true,
          wallet_id: '22222222-2222-2222-2222-222222222222',
        }),
      ],
      { onConflict: 'id' }
    );
    expect(mocks.tagDeleteIn).toHaveBeenCalledWith('transaction_id', [
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
    ]);
    expect(mocks.tagInsert).toHaveBeenCalledWith([
      {
        transaction_id: '11111111-1111-4111-8111-111111111111',
        tag_id: '33333333-3333-4333-8333-333333333333',
      },
      {
        transaction_id: '22222222-2222-4222-8222-222222222222',
        tag_id: '33333333-3333-4333-8333-333333333333',
      },
    ]);
  });

  it('migrates existing transactions with a resolved finance auth context', async () => {
    const { PATCH } = await import('./route.js');

    const authContext = {
      sbAdmin: mocks.adminSupabase,
      supabase: mocks.sessionSupabase,
      user: {
        aud: 'authenticated',
        email: 'cli-user@tuturuuu.com',
        id: 'cli-user-1',
      },
    } as unknown as FinanceRouteAuthContext;

    const response = await PATCH(
      new Request('http://localhost/api/workspaces/personal/transfers', {
        method: 'PATCH',
        body: JSON.stringify({
          origin_transaction_id: '11111111-1111-4111-8111-111111111111',
          destination_transaction_id: '22222222-2222-4222-8222-222222222222',
          origin_wallet_id: '11111111-1111-1111-1111-111111111111',
          destination_wallet_id: '22222222-2222-2222-2222-222222222222',
          amount: 25,
          taken_at: '2026-03-30T08:00:00.000Z',
          description: 'Migrated transfer',
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      }),
      {
        params: Promise.resolve({
          wsId: 'personal',
        }),
      },
      authContext
    );

    expect(response.status).toBe(200);
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      wsId: 'personal',
      user: {
        email: 'cli-user@tuturuuu.com',
        id: 'cli-user-1',
      },
    });
    expect(mocks.transferInsert).toHaveBeenCalledWith({
      from_transaction_id: '11111111-1111-4111-8111-111111111111',
      to_transaction_id: '22222222-2222-4222-8222-222222222222',
    });
    expect(mocks.adminTransactionUpsert).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          id: '11111111-1111-4111-8111-111111111111',
          amount: -25,
          category_id: null,
          description: 'Migrated transfer',
          wallet_id: '11111111-1111-1111-1111-111111111111',
        }),
        expect.objectContaining({
          id: '22222222-2222-4222-8222-222222222222',
          amount: 25,
          category_id: null,
          description: 'Migrated transfer',
          wallet_id: '22222222-2222-2222-2222-222222222222',
        }),
      ],
      { onConflict: 'id' }
    );
  });

  it('rejects confidential transfer migration without confidential update permission', async () => {
    const { PATCH } = await import('./route.js');

    mocks.getPermissions.mockResolvedValue(
      withPermissions(['update_transactions'])
    );
    mocks.adminTransactionSelectIn.mockResolvedValueOnce({
      data: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          is_amount_confidential: true,
          is_category_confidential: false,
          is_description_confidential: false,
          wallet_id: '11111111-1111-1111-1111-111111111111',
        },
        {
          id: '22222222-2222-4222-8222-222222222222',
          is_amount_confidential: false,
          is_category_confidential: false,
          is_description_confidential: false,
          wallet_id: '22222222-2222-2222-2222-222222222222',
        },
      ],
      error: null,
    });

    const response = await PATCH(
      new Request('http://localhost/api/workspaces/ws-1/transfers', {
        method: 'PATCH',
        body: JSON.stringify({
          origin_transaction_id: '11111111-1111-4111-8111-111111111111',
          destination_transaction_id: '22222222-2222-4222-8222-222222222222',
          origin_wallet_id: '11111111-1111-1111-1111-111111111111',
          destination_wallet_id: '22222222-2222-2222-2222-222222222222',
          amount: 25,
          taken_at: '2026-03-30T08:00:00.000Z',
          description: 'Migrated transfer',
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      message: 'Insufficient permissions to update confidential transactions',
    });
    expect(mocks.transferInsert).not.toHaveBeenCalled();
    expect(mocks.adminTransactionUpsert).not.toHaveBeenCalled();
  });

  it('edits a transfer without reading through the request client', async () => {
    mockLinkedTransfer();
    const { PUT } = await import('./route.js');

    const response = await PUT(
      new Request('http://localhost/api/workspaces/ws-1/transfers', {
        method: 'PUT',
        body: JSON.stringify({
          origin_transaction_id: '11111111-1111-4111-8111-111111111111',
          destination_transaction_id: '22222222-2222-4222-8222-222222222222',
          origin_wallet_id: '11111111-1111-1111-1111-111111111111',
          destination_wallet_id: '22222222-2222-2222-2222-222222222222',
          amount: 30,
          taken_at: '2026-03-30T08:00:00.000Z',
        }),
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(mocks.sessionSupabase.from).not.toHaveBeenCalled();
    expect(mocks.adminTransactionUpsert).toHaveBeenCalledWith(
      [
        expect.objectContaining({ amount: -30 }),
        expect.objectContaining({ amount: 30 }),
      ],
      { onConflict: 'id' }
    );
  });

  it('rejects confidential transfer updates without confidential update permission', async () => {
    const { PUT } = await import('./route.js');

    mocks.getPermissions.mockResolvedValue(
      withPermissions(['update_transactions'])
    );
    mockLinkedTransfer();
    mocks.adminTransactionSelectIn.mockResolvedValueOnce({
      data: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          is_amount_confidential: false,
          is_category_confidential: false,
          is_description_confidential: true,
          wallet_id: '11111111-1111-1111-1111-111111111111',
        },
        {
          id: '22222222-2222-4222-8222-222222222222',
          is_amount_confidential: false,
          is_category_confidential: false,
          is_description_confidential: false,
          wallet_id: '22222222-2222-2222-2222-222222222222',
        },
      ],
      error: null,
    });

    const response = await PUT(
      new Request('http://localhost/api/workspaces/ws-1/transfers', {
        method: 'PUT',
        body: JSON.stringify({
          origin_transaction_id: '11111111-1111-4111-8111-111111111111',
          destination_transaction_id: '22222222-2222-4222-8222-222222222222',
          origin_wallet_id: '11111111-1111-1111-1111-111111111111',
          destination_wallet_id: '22222222-2222-2222-2222-222222222222',
          amount: 25,
          taken_at: '2026-03-30T08:00:00.000Z',
          description: 'Updated transfer',
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      message: 'Insufficient permissions to update confidential transactions',
    });
    expect(mocks.adminTransactionUpsert).not.toHaveBeenCalled();
  });

  it('rejects transfer migration for an already-linked pair', async () => {
    mockLinkedTransfer();
    const { PATCH } = await import('./route.js');

    const response = await PATCH(
      new Request('http://localhost/api/workspaces/ws-1/transfers', {
        method: 'PATCH',
        body: JSON.stringify({
          origin_transaction_id: '11111111-1111-4111-8111-111111111111',
          destination_transaction_id: '22222222-2222-4222-8222-222222222222',
          origin_wallet_id: '11111111-1111-1111-1111-111111111111',
          destination_wallet_id: '22222222-2222-2222-2222-222222222222',
          amount: 25,
          taken_at: '2026-03-30T08:00:00.000Z',
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      message: 'One of these transactions already belongs to a transfer',
    });
    expect(mocks.adminTransactionUpsert).not.toHaveBeenCalled();
  });

  it('rejects transfer migration with the same transaction id', async () => {
    const { PATCH } = await import('./route.js');

    const response = await PATCH(
      new Request('http://localhost/api/workspaces/ws-1/transfers', {
        method: 'PATCH',
        body: JSON.stringify({
          origin_transaction_id: '11111111-1111-4111-8111-111111111111',
          destination_transaction_id: '11111111-1111-4111-8111-111111111111',
          origin_wallet_id: '11111111-1111-1111-1111-111111111111',
          destination_wallet_id: '22222222-2222-2222-2222-222222222222',
          amount: 25,
          taken_at: '2026-03-30T08:00:00.000Z',
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(400);
    expect(mocks.transferInsert).not.toHaveBeenCalled();
  });

  it('rejects cross-currency transfer migration without a destination amount', async () => {
    mocks.walletIn.mockResolvedValueOnce({
      data: [
        {
          id: '11111111-1111-1111-1111-111111111111',
          currency: 'USD',
        },
        {
          id: '22222222-2222-2222-2222-222222222222',
          currency: 'EUR',
        },
      ],
      error: null,
    });
    const { PATCH } = await import('./route.js');

    const response = await PATCH(
      new Request('http://localhost/api/workspaces/ws-1/transfers', {
        method: 'PATCH',
        body: JSON.stringify({
          origin_transaction_id: '11111111-1111-4111-8111-111111111111',
          destination_transaction_id: '22222222-2222-4222-8222-222222222222',
          origin_wallet_id: '11111111-1111-1111-1111-111111111111',
          destination_wallet_id: '22222222-2222-2222-2222-222222222222',
          amount: 25,
          taken_at: '2026-03-30T08:00:00.000Z',
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      }),
      {
        params: Promise.resolve({
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: 'Destination amount is required for cross-currency transfers',
    });
    expect(mocks.transferInsert).not.toHaveBeenCalled();
  });
});
