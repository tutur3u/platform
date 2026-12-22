import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from './route-test-fixture';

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
    mocks.transferLinks.mockResolvedValue({ data: [], error: null });
    mocks.deleteRowsIn.mockImplementation(
      async (_key: string, ids: string[]) => ({
        data: ids.map((id) => ({ id, invoice_id: null })),
        error: null,
      })
    );
    // Without the database function, the rows are deleted directly.
    mocks.deleteChecked.mockResolvedValue({ error: { code: 'PGRST202' } });
    mocks.deleteIn.mockResolvedValue({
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
    expect(mocks.deleteIn).toHaveBeenCalledWith('id', [
      '8206f54b-4cae-4373-9a89-d09f80dd017d',
    ]);
  });

  it('removes the files after the transaction row', async () => {
    const { deleteTransaction } = await import('./route.js');
    const events: string[] = [];
    const onDeleteFiles = vi.fn(async () => {
      events.push('files');
    });
    mocks.deleteIn.mockImplementationOnce(() => {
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
      { onDeleteFiles }
    );

    expect(response.status).toBe(200);
    expect(onDeleteFiles).toHaveBeenCalledWith({
      request: expect.any(Request),
      transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
      wsId: '00000000-0000-0000-0000-000000000000',
    });
    expect(events).toEqual(['transaction', 'files']);
  });

  it('removes the files of both sides of a transfer', async () => {
    const { deleteTransaction } = await import('./route.js');
    const originId = '8206f54b-4cae-4373-9a89-d09f80dd017d';
    const linkedId = '9206f54b-4cae-4373-9a89-d09f80dd017d';
    mocks.transferLinks.mockResolvedValue({
      data: [{ from_transaction_id: originId, to_transaction_id: linkedId }],
      error: null,
    });
    const onDeleteFiles = vi.fn();

    const response = await deleteTransaction(
      new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1'),
      {
        params: Promise.resolve({
          transactionId: originId,
          wsId: normalizedWsId,
        }),
      },
      { onDeleteFiles }
    );

    expect(response.status).toBe(200);
    expect(
      onDeleteFiles.mock.calls.map(([input]) => input.transactionId)
    ).toEqual([originId, linkedId]);
    expect(mocks.deleteIn).toHaveBeenCalledWith('id', [originId, linkedId]);
  });

  it('deletes nothing when the transfer link cannot be read', async () => {
    const { DELETE } = await import('./route.js');
    mocks.transferLinks.mockResolvedValue({
      data: null,
      error: { message: 'unavailable' },
    });

    const response = await DELETE(
      new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1'),
      {
        params: Promise.resolve({
          transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          wsId: normalizedWsId,
        }),
      }
    );

    expect(response.status).toBe(500);
    expect(mocks.deleteIn).not.toHaveBeenCalled();
  });

  it('reports success and logs a file that could not be removed', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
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
        onDeleteFiles: () => {
          throw new Error('cleanup failed');
        },
      }
    );

    expect(response.status).toBe(200);
    expect(mocks.deleteIn).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith(
      'Files of a deleted transaction were not removed:',
      {
        error: 'cleanup failed',
        transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
        wsId: normalizedWsId,
      }
    );
    log.mockRestore();
  });

  it('keeps the files when the transaction changed after the checks', async () => {
    const { deleteTransaction } = await import('./route.js');
    const onDeleteFiles = vi.fn();
    mocks.deleteChecked.mockResolvedValueOnce({
      error: { code: 'P0001', message: 'TRANSACTIONS_CHANGED' },
    });

    const response = await deleteTransaction(
      new Request('http://localhost/api/workspaces/ws-1/transactions/tx-1'),
      {
        params: Promise.resolve({
          transactionId: '8206f54b-4cae-4373-9a89-d09f80dd017d',
          wsId: normalizedWsId,
        }),
      },
      { onDeleteFiles }
    );

    expect(response.status).toBe(409);
    expect(mocks.deleteChecked).toHaveBeenCalledWith(
      'delete_wallet_transactions_checked',
      {
        p_allow_confidential: true,
        p_transaction_ids: ['8206f54b-4cae-4373-9a89-d09f80dd017d'],
        p_wallet_ids: ['wallet-1'],
        p_ws_id: normalizedWsId,
      }
    );
    expect(mocks.deleteIn).not.toHaveBeenCalled();
    expect(onDeleteFiles).not.toHaveBeenCalled();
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
