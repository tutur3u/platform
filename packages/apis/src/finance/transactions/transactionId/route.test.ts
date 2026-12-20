import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const verifyWorkspaceSingle = vi.fn();
  const confidentialSingle = vi.fn();
  const linkedTransactionMaybeSingle = vi.fn();
  const inventorySourceMaybeSingle = vi.fn();
  const walletMaybeSingle = vi.fn();
  const tagValidationEq = vi.fn();
  const tagValidationIn = vi.fn(() => ({
    eq: tagValidationEq,
  }));
  const transactionTagsEq = vi.fn();
  const transactionTagsIn = vi.fn();
  const walletTransactionsSelect = vi.fn((_query: string) => ({
    eq: vi.fn(() => ({
      single: confidentialSingle,
      maybeSingle: linkedTransactionMaybeSingle,
    })),
  }));
  const deleteEq = vi.fn();
  const updateEq = vi.fn();
  const update = vi.fn(() => ({ eq: updateEq }));
  const transferLimit = vi.fn();
  const tagDeleteEq = vi.fn();
  const tagInsert = vi.fn();
  const getPermissions = vi.fn();
  const getUser = vi.fn();
  const transactionRpc = vi.fn();

  const sessionSupabase = {
    auth: {
      getUser,
    },
    from: vi.fn(),
    rpc: transactionRpc,
  };

  const privateSupabase = {
    from: vi.fn((table: string) => {
      if (table === 'workspace_wallets') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: walletMaybeSingle,
              })),
            })),
          })),
        };
      }

      if (table === 'inventory_finance_entries') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: inventorySourceMaybeSingle,
              })),
            })),
          })),
        };
      }

      if (table === 'wallet_transaction_tags') {
        throw new Error(`Unexpected private table: ${table}`);
      }

      throw new Error(`Unexpected private table: ${table}`);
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
      if (table === 'wallet_transaction_tags') {
        return {
          select: vi.fn(() => ({
            in: transactionTagsIn,
          })),
          delete: vi.fn(() => ({
            eq: tagDeleteEq,
          })),
          insert: tagInsert,
        };
      }

      if (table === 'transaction_tags') {
        return {
          select: vi.fn(() => ({
            in: tagValidationIn,
          })),
        };
      }

      if (table === 'workspace_wallet_transfers') {
        return {
          select: () => ({ or: () => ({ limit: transferLimit }) }),
        };
      }

      if (table !== 'wallet_transactions') {
        throw new Error(`Unexpected admin table: ${table}`);
      }

      return {
        select: vi.fn((query: string) => {
          if (query === 'id, wallet_id') {
            return {
              eq: vi.fn(() => ({
                maybeSingle: linkedTransactionMaybeSingle,
                single: verifyWorkspaceSingle,
              })),
            };
          }

          return walletTransactionsSelect(query);
        }),
        delete: vi.fn(() => ({
          eq: deleteEq,
        })),
        update,
      };
    }),
  };

  transactionTagsIn.mockImplementation(() => ({
    eq: transactionTagsEq,
  }));

  return {
    adminSupabase,
    confidentialSingle,
    deleteEq,
    getPermissions,
    getUser,
    linkedTransactionMaybeSingle,
    inventorySourceMaybeSingle,
    sessionSupabase,
    tagDeleteEq,
    tagInsert,
    tagValidationEq,
    tagValidationIn,
    transactionRpc,
    transactionTagsEq,
    transactionTagsIn,
    transferLimit,
    update,
    updateEq,
    verifyWorkspaceSingle,
    walletTransactionsSelect,
    walletMaybeSingle,
  };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.adminSupabase)),
  createClient: vi.fn(() => Promise.resolve(mocks.sessionSupabase)),
}));

// Role whitelist enforcement is covered by finance-write-boundaries.test.ts.
vi.mock('../../workspace-references', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workspace-references')>()),
  validateFinanceWalletWriteAccess: vi.fn().mockResolvedValue(null),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: (...args: Parameters<typeof mocks.getPermissions>) =>
    mocks.getPermissions(...args),
  verifyWorkspaceMembershipType: vi.fn(() =>
    Promise.resolve({ ok: true, membershipType: 'MEMBER' as const })
  ),
}));

describe('transaction detail route', () => {
  const firstTagId = '11111111-1111-4111-8111-111111111111';
  const secondTagId = '22222222-2222-4222-8222-222222222222';
  const normalizedWsId = '00000000-0000-0000-0000-000000000000';
  const withPermissions = (granted: string[], wsId = normalizedWsId) => {
    const containsPermission = vi.fn((permission: string) =>
      granted.includes(permission)
    );

    return {
      containsPermission,
      withoutPermission: vi.fn(
        (permission: string) => !granted.includes(permission)
      ),
      wsId,
    };
  };

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();

    mocks.getPermissions.mockImplementation(({ wsId }: { wsId: string }) =>
      Promise.resolve(
        withPermissions(
          [
            'delete_confidential_transactions',
            'delete_transactions',
            'update_confidential_transactions',
            'update_transactions',
            'view_transactions',
          ],
          wsId
        )
      )
    );
    mocks.getUser.mockResolvedValue({
      data: {
        user: {
          id: 'user-1',
        },
      },
    });
    mocks.verifyWorkspaceSingle.mockResolvedValue({
      data: {
        id: '8206f54b-4cae-4373-9a89-d09f80dd017d',
        wallet_id: 'wallet-1',
      },
      error: null,
    });
    mocks.confidentialSingle.mockResolvedValue({
      data: {
        is_amount_confidential: false,
        is_description_confidential: false,
        is_category_confidential: false,
      },
      error: null,
    });
    mocks.linkedTransactionMaybeSingle.mockResolvedValue({
      data: {
        id: '8206f54b-4cae-4373-9a89-d09f80dd017d',
        wallet_id: 'wallet-1',
      },
      error: null,
    });
    mocks.inventorySourceMaybeSingle.mockResolvedValue({
      data: null,
      error: null,
    });
    mocks.walletMaybeSingle.mockResolvedValue({
      data: {
        id: 'wallet-2',
      },
      error: null,
    });
    mocks.transactionRpc.mockResolvedValue({
      data: [],
      error: null,
    });
    mocks.transactionTagsEq.mockResolvedValue({
      data: [],
      error: null,
    });
    mocks.deleteEq.mockResolvedValue({
      error: null,
    });
    mocks.updateEq.mockResolvedValue({
      error: null,
    });
    mocks.tagDeleteEq.mockResolvedValue({
      error: null,
    });
    mocks.tagInsert.mockResolvedValue({
      error: null,
    });
    mocks.tagValidationEq.mockResolvedValue({
      data: [{ id: firstTagId }, { id: secondTagId }],
      error: null,
    });
  });

  it('returns a transaction enriched with tags', async () => {
    const { GET } = await import('./route.js');

    mocks.transactionRpc.mockResolvedValue({
      data: [
        {
          id: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          amount: -120,
          taken_at: '2026-03-30T08:00:00.000Z',
          description: 'Lunch',
        },
      ],
      error: null,
    });
    mocks.transactionTagsEq.mockResolvedValue({
      data: [
        {
          transaction_id: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          transaction_tags: {
            id: 'tag-1',
            name: 'Food',
            color: '#ff0000',
          },
        },
      ],
      error: null,
    });

    const response = await GET(
      new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1'),
      {
        params: Promise.resolve({
          transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(mocks.transactionTagsIn).toHaveBeenCalledWith('transaction_id', [
      '8206f54b-4cae-4373-9a89-d09f80dd017d',
    ]);
    expect(mocks.transactionTagsEq).toHaveBeenCalledWith(
      'transaction_tags.ws_id',
      normalizedWsId
    );
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        id: '8206f54b-4cae-4373-9a89-d09f80dd017d',
        tags: [
          {
            id: 'tag-1',
            name: 'Food',
            color: '#ff0000',
          },
        ],
      })
    );
  });

  it('deletes transactions through sbAdmin instead of the request client', async () => {
    const { DELETE } = await import('./route.js');

    const response = await DELETE(
      new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1'),
      {
        params: Promise.resolve({
          transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ message: 'success' });
    expect(mocks.sessionSupabase.from).not.toHaveBeenCalled();
    expect(mocks.adminSupabase.from).toHaveBeenCalledWith(
      'wallet_transactions'
    );
    expect(mocks.deleteEq).toHaveBeenCalledWith(
      'id',
      '8206f54b-4cae-4373-9a89-d09f80dd017d'
    );
  });

  it('runs transaction file cleanup before deleting the transaction row', async () => {
    const { deleteTransaction } = await import('./route.js');
    const events: string[] = [];
    const onBeforeDeleteFiles = vi.fn(async () => {
      events.push('files');
    });
    mocks.deleteEq.mockImplementationOnce(() => {
      events.push('transaction');
      return Promise.resolve({ error: null });
    });

    const response = await deleteTransaction(
      new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1'),
      {
        params: Promise.resolve({
          transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      },
      { onBeforeDeleteFiles }
    );

    expect(response.status).toBe(200);
    expect(onBeforeDeleteFiles).toHaveBeenCalledWith({
      request: expect.any(Request),
      transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
      wsId: '00000000-0000-0000-0000-000000000000',
    });
    expect(events).toEqual(['files', 'transaction']);
  });

  it('does not delete the transaction row when file cleanup fails', async () => {
    const { deleteTransaction } = await import('./route.js');

    const response = await deleteTransaction(
      new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1'),
      {
        params: Promise.resolve({
          transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      },
      {
        onBeforeDeleteFiles: () => {
          throw new Error('cleanup failed');
        },
      }
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      message: 'Failed to delete transaction files',
    });
    expect(mocks.deleteEq).not.toHaveBeenCalled();
  });

  describe('everyday reporting override', () => {
    const transactionId = '8206f54b-4cae-4373-9a89-d09f80dd017d';
    const visible = { id: transactionId, wallet_id: 'wallet-1', amount: -45 };

    async function classify(value: boolean | null, id = transactionId) {
      const { PUT } = await import('./route.js');
      return PUT(
        new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ exclude_from_everyday_override: value }),
        }),
        { params: Promise.resolve({ transactionId: id, wsId: normalizedWsId }) }
      );
    }

    it('validates the id before reading transfer links', async () => {
      expect((await classify(true, 'invalid-id')).status).toBe(400);
      expect(mocks.transactionRpc).not.toHaveBeenCalled();
      expect(mocks.transferLimit).not.toHaveBeenCalled();
    });

    beforeEach(() => {
      mocks.transactionRpc.mockResolvedValue({ data: [visible], error: null });
      mocks.transferLimit.mockResolvedValue({ data: [], error: null });
    });

    it('requires view access even if a directional ledger role returns this row', async () => {
      mocks.getPermissions.mockResolvedValue(
        withPermissions(['update_transactions', 'view_expenses'])
      );
      expect((await classify(true)).status).toBe(404);
      expect(mocks.transactionRpc).not.toHaveBeenCalled();
      expect(mocks.update).not.toHaveBeenCalled();
    });

    it.each([
      { ...visible, amount: null, is_amount_confidential: true },
      { ...visible, is_amount_confidential: true },
      { ...visible, is_description_confidential: true },
      { ...visible, is_category_confidential: true },
      { ...visible, wallet_id: 'wallet-2' },
      { ...visible, id: firstTagId },
    ])('rejects redacted or mismatched ledger rows %j', async (row) => {
      mocks.transactionRpc.mockResolvedValue({ data: [row], error: null });
      expect((await classify(false)).status).toBe(404);
      expect(mocks.update).not.toHaveBeenCalled();
    });

    it.each([
      { data: [{ from_transaction_id: transactionId }], error: null },
      { data: null, error: { message: 'unavailable' } },
    ])('rejects a transfer or failed link check %j', async (result) => {
      mocks.transferLimit.mockResolvedValue(result);
      expect((await classify(null)).status).toBe(409);
      expect(mocks.update).not.toHaveBeenCalled();
    });

    it.each([true, false, null])(
      'writes only the requested override %j in the visible wallet',
      async (value) => {
        const walletEq = vi.fn(() => ({
          select: () => ({
            maybeSingle: async () => ({
              data: { id: transactionId },
              error: null,
            }),
          }),
        }));
        mocks.updateEq.mockReturnValueOnce({ eq: walletEq });
        expect((await classify(value)).status).toBe(200);
        expect(mocks.update).toHaveBeenCalledWith({
          exclude_from_everyday_override: value,
        });
        expect(mocks.updateEq).toHaveBeenCalledWith('id', transactionId);
        expect(walletEq).toHaveBeenCalledWith('wallet_id', visible.wallet_id);
        expect(mocks.tagDeleteEq).not.toHaveBeenCalled();
      }
    );

    it('returns a conflict if the guarded write affects no row', async () => {
      mocks.updateEq.mockReturnValueOnce({
        eq: () => ({
          select: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      });
      expect((await classify(null)).status).toBe(409);
    });
  });

  it('updates transaction tags through sbAdmin tag tables', async () => {
    const { PUT } = await import('./route.js');

    const response = await PUT(
      new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: -45,
          tag_ids: [firstTagId, secondTagId],
        }),
      }),
      {
        params: Promise.resolve({
          transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ message: 'success' });
    expect(mocks.updateEq).toHaveBeenCalledWith(
      'id',
      '8206f54b-4cae-4373-9a89-d09f80dd017d'
    );
    expect(mocks.tagDeleteEq).toHaveBeenCalledWith(
      'transaction_id',
      '8206f54b-4cae-4373-9a89-d09f80dd017d'
    );
    expect(mocks.tagValidationIn).toHaveBeenCalledWith('id', [
      firstTagId,
      secondTagId,
    ]);
    expect(mocks.tagValidationEq).toHaveBeenCalledWith('ws_id', normalizedWsId);
    expect(mocks.tagInsert).toHaveBeenCalledWith([
      {
        transaction_id: '8206f54b-4cae-4373-9a89-d09f80dd017d',
        tag_id: firstTagId,
      },
      {
        transaction_id: '8206f54b-4cae-4373-9a89-d09f80dd017d',
        tag_id: secondTagId,
      },
    ]);
    expect(mocks.sessionSupabase.from).not.toHaveBeenCalled();
  });

  it('rejects transaction tag updates when a tag is outside the workspace', async () => {
    const { PUT } = await import('./route.js');

    mocks.tagValidationEq.mockResolvedValue({
      data: [{ id: firstTagId }],
      error: null,
    });

    const response = await PUT(
      new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: -45,
          tag_ids: [firstTagId, secondTagId],
        }),
      }),
      {
        params: Promise.resolve({
          transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          wsId: normalizedWsId,
        }),
      }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: 'Invalid transaction tags',
    });
    expect(mocks.updateEq).not.toHaveBeenCalled();
    expect(mocks.tagDeleteEq).not.toHaveBeenCalled();
    expect(mocks.tagInsert).not.toHaveBeenCalled();
  });

  it('does not allow create-only wallet permission to reassign an existing transaction wallet', async () => {
    const { PUT } = await import('./route.js');

    mocks.getPermissions.mockResolvedValue(
      withPermissions(['update_transactions', 'set_finance_wallets_on_create'])
    );

    const response = await PUT(
      new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          origin_wallet_id: 'f457f457-4444-4555-8666-111111111111',
        }),
      }),
      {
        params: Promise.resolve({
          transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      message: 'Insufficient permissions to change the wallet for transactions',
    });
  });

  it('uses a private wallet lookup when verifying transaction workspace', async () => {
    const { PUT } = await import('./route.js');

    const response = await PUT(
      new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: -45,
        }),
      }),
      {
        params: Promise.resolve({
          transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(200);
    expect(mocks.adminSupabase.schema).toHaveBeenCalledWith('private');
    expect(mocks.walletMaybeSingle).toHaveBeenCalled();
  });

  it('locks provider-controlled amount and occurrence date fields', async () => {
    const { PUT } = await import('./route.js');
    mocks.inventorySourceMaybeSingle.mockResolvedValue({
      data: {
        checkout_session_id: 'checkout-1',
        entry_kind: 'sale',
        id: 'entry-1',
        provider: 'polar',
        provider_reference_id: 'order-1',
      },
      error: null,
    });

    const response = await PUT(
      new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1', {
        body: JSON.stringify({ amount: 125 }),
        method: 'PUT',
      }),
      {
        params: Promise.resolve({
          transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          wsId: normalizedWsId,
        }),
      }
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message:
        'Provider-linked transaction amounts and occurrence dates are immutable',
    });
    expect(mocks.updateEq).not.toHaveBeenCalled();
  });

  it('returns 404 when transaction wallet is outside the requested workspace', async () => {
    const { PUT } = await import('./route.js');

    mocks.walletMaybeSingle.mockResolvedValueOnce({
      data: null,
      error: null,
    });

    const response = await PUT(
      new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: -45,
        }),
      }),
      {
        params: Promise.resolve({
          transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          wsId: '00000000-0000-0000-0000-000000000000',
        }),
      }
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      message: 'Transaction not found',
    });
    expect(mocks.updateEq).not.toHaveBeenCalled();
    expect(mocks.tagDeleteEq).not.toHaveBeenCalled();
    expect(mocks.tagInsert).not.toHaveBeenCalled();
  });
});
