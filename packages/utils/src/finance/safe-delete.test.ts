import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkOtherInvoices,
  checkPaymentInvoices,
  findPaymentInvoiceId,
  deleteContactWithoutInvoices,
  deleteUnusedTransactionCategory,
  deleteUnlinkedWallet,
  invoiceDeleteFailure,
  paymentDeleteFailure,
} from './safe-delete';
import { createDeleteClient, transferBetween } from './safe-delete.fixture';

const failure = { message: 'connection lost' };

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('deleteUnusedTransactionCategory', () => {
  const category = { id: 'food', ws_id: 'ws' };

  function run(
    tables: Parameters<typeof createDeleteClient>[0],
    errors?: Parameters<typeof createDeleteClient>[1]
  ) {
    const { client, deleted } = createDeleteClient(
      { transaction_categories: [category], ...tables },
      errors
    );
    return deleteUnusedTransactionCategory({
      categoryId: 'food',
      db: client,
      sbAdmin: client,
      wsId: 'ws',
    }).then((result) => ({ deleted, result }));
  }

  it('deletes a category that only other records use', async () => {
    const { deleted, result } = await run({
      finance_budgets: [{ category_id: 'rent', id: 'b' }],
      finance_invoices: [{ category_id: 'rent', id: 'i' }],
      wallet_transactions: [{ category_id: null, id: 't' }],
    });
    expect(result).toBeNull();
    expect(deleted).toEqual(['transaction_categories:food']);
  });

  it.each(['wallet_transactions', 'finance_invoices', 'finance_budgets'])(
    'keeps a category used only in %s',
    async (table) => {
      const { deleted, result } = await run({
        [table]: [{ category_id: 'food', id: 'secret-row' }],
      });
      expect(result).toMatchObject({
        code: 'TRANSACTION_CATEGORY_IN_USE',
        status: 409,
      });
      expect(JSON.stringify(result)).not.toContain('secret-row');
      expect(deleted).toEqual([]);
    }
  );

  it.each([
    'transaction_categories',
    'wallet_transactions',
    'finance_invoices',
    'finance_budgets',
  ])('keeps the category when %s cannot be read', async (table) => {
    const { deleted, result } = await run({}, { [`select ${table}`]: failure });
    expect(result).toMatchObject({ code: 'DELETE_CHECK_FAILED', status: 503 });
    expect(deleted).toEqual([]);
  });

  it('checks with the service client and deletes with the caller client', async () => {
    const caller = createDeleteClient({ transaction_categories: [category] });
    const service = createDeleteClient({
      transaction_categories: [category],
      wallet_transactions: [{ category_id: 'food', id: 't' }],
    });
    const input = { categoryId: 'food', db: caller.client, wsId: 'ws' };

    await expect(
      deleteUnusedTransactionCategory({ ...input, sbAdmin: service.client })
    ).resolves.toMatchObject({ status: 409 });
    expect(caller.deleted).toEqual([]);

    await expect(
      deleteUnusedTransactionCategory({ ...input, sbAdmin: caller.client })
    ).resolves.toBeNull();
    expect(caller.deleted).toEqual(['transaction_categories:food']);
    expect(service.deleted).toEqual([]);
  });

  it('says nothing about a category of another workspace', async () => {
    const { deleted, result } = await run({
      transaction_categories: [{ id: 'food', ws_id: 'other' }],
      wallet_transactions: [{ category_id: 'food', id: 't' }],
    });
    expect(result).toBeNull();
    expect(deleted).toEqual([]);
  });

  it('reports a delete the database refuses', async () => {
    const refused = (code: string) =>
      run({}, { 'delete transaction_categories': { ...failure, code } });
    expect((await refused('23503')).result?.status).toBe(409);
    expect((await refused('XX000')).result).toEqual({
      code: 'DELETE_FAILED',
      message: 'Error deleting transaction category',
      status: 500,
    });
  });
});

describe('deleteUnlinkedWallet', () => {
  const wallet = { id: 'cash', ws_id: 'ws' };

  async function run(
    transfers: Record<string, unknown>[],
    errors?: Parameters<typeof createDeleteClient>[1],
    wallets = [wallet]
  ) {
    const { client, deleted } = createDeleteClient(
      { workspace_wallet_transfers: transfers, workspace_wallets: wallets },
      errors
    );
    const result = await deleteUnlinkedWallet({
      canManageFinance: true,
      db: client,
      sbAdmin: client,
      walletId: 'cash',
      wsId: 'ws',
    });
    return { deleted, result };
  }

  it.each([
    ['no transfers', []],
    ['transfers between other wallets', [transferBetween('bank', 'card')]],
    ['a transfer inside the wallet', [transferBetween('cash', 'cash')]],
  ])('deletes a wallet with %s', async (_name, transfers) => {
    const { deleted, result } = await run(transfers);
    expect(result).toBeNull();
    expect(deleted).toEqual(['workspace_wallets:cash']);
  });

  it.each([
    ['sent', transferBetween('cash', 'hidden-wallet')],
    ['received', transferBetween('hidden-wallet', 'cash')],
  ])('keeps a wallet that %s a transfer', async (_name, transfer) => {
    const { deleted, result } = await run([transfer]);
    expect(result).toMatchObject({ code: 'WALLET_HAS_TRANSFERS', status: 409 });
    expect(result?.message).toContain('Archive');
    expect(JSON.stringify(result)).not.toContain('hidden-wallet');
    expect(deleted).toEqual([]);
  });

  it.each([
    'workspace_wallets',
    'workspace_wallet_transfers',
    'finance_invoices',
    'wallet_transactions',
    'workspace_debt_loan_transactions',
    'sepay_webhook_events',
  ])('keeps the wallet when %s cannot be read', async (table) => {
    const { deleted, result } = await run([], {
      [`select ${table}`]: failure,
    });
    expect(result).toMatchObject({
      code: 'DELETE_CHECK_FAILED',
      status: 503,
    });
    expect(deleted).toEqual([]);
  });

  it.each([
    [
      'an invoice',
      { finance_invoices: [{ id: 'secret-row', wallet_id: 'cash' }] },
    ],
    [
      'the payment of an invoice in another wallet',
      {
        finance_invoices: [
          {
            id: 'secret-row',
            payment: { wallet_id: 'cash' },
            wallet_id: 'bank',
          },
        ],
      },
    ],
    [
      'a payment that names an invoice',
      {
        wallet_transactions: [
          { id: 'pay', invoice_id: 'secret-row', wallet_id: 'cash' },
        ],
      },
    ],
  ])('keeps a wallet with %s', async (_name, tables) => {
    const { client, deleted } = createDeleteClient({
      workspace_wallets: [wallet],
      ...tables,
    });
    const result = await deleteUnlinkedWallet({
      canManageFinance: true,
      db: client,
      sbAdmin: client,
      walletId: 'cash',
      wsId: 'ws',
    });
    expect(result).toMatchObject({ code: 'WALLET_HAS_INVOICES', status: 409 });
    expect(JSON.stringify(result)).not.toContain('secret-row');
    expect(deleted).toEqual([]);
  });

  const debtLink = (id: string, transactionId: string, wsId = 'ws') => ({
    debt: { ws_id: wsId },
    id,
    transaction_id: transactionId,
  });

  it.each([
    [
      'a debt or loan payment',
      'WALLET_HAS_DEBT_PAYMENTS',
      {
        wallet_transactions: [{ id: 'secret-row', wallet_id: 'cash' }],
        workspace_debt_loan_transactions: [debtLink('l', 'secret-row')],
      },
    ],
    [
      'a debt payment after a full page of other payments',
      'WALLET_HAS_DEBT_PAYMENTS',
      {
        wallet_transactions: [{ id: 'secret-row', wallet_id: 'cash' }],
        workspace_debt_loan_transactions: [
          debtLink('z', 'secret-row'),
          ...Array.from({ length: 100 }, (_, index) =>
            debtLink(`a${index}`, `other-${index}`)
          ),
        ],
      },
    ],
    [
      'a SePay event',
      'WALLET_HAS_SEPAY_EVENTS',
      { sepay_webhook_events: [{ id: 'secret-row', wallet_id: 'cash' }] },
    ],
  ])('keeps a wallet with %s', async (_name, code, tables) => {
    const { client, deleted } = createDeleteClient({
      workspace_wallets: [wallet],
      ...tables,
    });
    const result = await deleteUnlinkedWallet({
      canManageFinance: true,
      db: client,
      sbAdmin: client,
      walletId: 'cash',
      wsId: 'ws',
    });
    expect(result).toMatchObject({ code, status: 409 });
    expect(result?.message).toContain('Archive');
    expect(JSON.stringify(result)).not.toContain('secret-row');
    expect(deleted).toEqual([]);
  });

  it.each([
    [
      'a debt payment',
      {
        wallet_transactions: [{ id: 'pay', wallet_id: 'cash' }],
        workspace_debt_loan_transactions: [debtLink('l', 'pay')],
      },
      undefined,
    ],
    [
      'a SePay event',
      { sepay_webhook_events: [{ id: 'e', wallet_id: 'cash' }] },
      undefined,
    ],
    ['a debt refusal of the database', {}, 'WALLET_HAS_DEBT_PAYMENTS'],
    ['a SePay refusal of the database', {}, 'WALLET_HAS_SEPAY_EVENTS'],
  ])(
    'gives the same answer for %s without manage_finance',
    async (_name, tables, message) => {
      const { client, deleted } = createDeleteClient(
        { workspace_wallets: [wallet], ...tables },
        message
          ? { 'delete workspace_wallets': { code: '23503', message } }
          : undefined
      );
      await expect(
        deleteUnlinkedWallet({
          canManageFinance: false,
          db: client,
          sbAdmin: client,
          walletId: 'cash',
          wsId: 'ws',
        })
      ).resolves.toEqual({
        code: 'WALLET_IN_USE',
        message:
          "This wallet is still in use, so it can't be deleted. Archive it instead.",
        status: 409,
      });
      expect(deleted).toEqual([]);
    }
  );

  it('ignores debt payments and SePay events of other wallets', async () => {
    const { client, deleted } = createDeleteClient({
      sepay_webhook_events: [{ id: 'e', wallet_id: 'bank' }],
      wallet_transactions: [
        { id: 'own', wallet_id: 'cash' },
        { id: 'other', wallet_id: 'bank' },
      ],
      workspace_debt_loan_transactions: [debtLink('l', 'other')],
      workspace_wallets: [wallet],
    });
    await expect(
      deleteUnlinkedWallet({
        canManageFinance: true,
        db: client,
        sbAdmin: client,
        walletId: 'cash',
        wsId: 'ws',
      })
    ).resolves.toBeNull();
    expect(deleted).toEqual(['workspace_wallets:cash']);
  });

  it.each([
    ['its own transaction', 'cash', 'WALLET_HAS_TRANSACTIONS', []],
    ['another transaction', 'bank', undefined, ['workspace_wallets:cash']],
  ])('with onlyEmpty and %s', async (_name, wallet_id, code, expected) => {
    const { client, deleted } = createDeleteClient({
      wallet_transactions: [{ id: 'secret-row', wallet_id }],
      workspace_wallets: [wallet],
    });
    const result = await deleteUnlinkedWallet({
      canManageFinance: true,
      db: client,
      onlyEmpty: true,
      sbAdmin: client,
      walletId: 'cash',
      wsId: 'ws',
    });
    expect(result?.code).toBe(code);
    expect(JSON.stringify(result)).not.toContain('secret-row');
    expect(deleted).toEqual(expected);
  });

  it('says nothing about a wallet of another workspace', async () => {
    const { deleted, result } = await run(
      [transferBetween('cash', 'bank')],
      {},
      [{ id: 'cash', ws_id: 'other' }]
    );
    expect(result).toBeNull();
    expect(deleted).toEqual([]);
  });
});

describe('deleteUnlinkedWallet database refusals', () => {
  it.each([
    ['23503', 'WALLET_HAS_TRANSFERS', 'WALLET_HAS_TRANSFERS'],
    ['23503', 'WALLET_HAS_INVOICES', 'WALLET_HAS_INVOICES'],
    ['23503', 'WALLET_HAS_DEBT_PAYMENTS', 'WALLET_HAS_DEBT_PAYMENTS'],
    ['23503', 'WALLET_HAS_SEPAY_EVENTS', 'WALLET_HAS_SEPAY_EVENTS'],
    ['23503', 'another reason', 'DELETE_FAILED'],
    ['XX000', 'WALLET_HAS_TRANSFERS', 'DELETE_FAILED'],
  ])('maps %s %s to %s', async (code, message, expected) => {
    const { client } = createDeleteClient(
      { workspace_wallets: [{ id: 'cash', ws_id: 'ws' }] },
      { 'delete workspace_wallets': { code, message } }
    );
    await expect(
      deleteUnlinkedWallet({
        canManageFinance: true,
        db: client,
        sbAdmin: client,
        walletId: 'cash',
        wsId: 'ws',
      })
    ).resolves.toMatchObject({ code: expected });
  });
});

describe('deleteContactWithoutInvoices', () => {
  const deleteFunction = 'admin_delete_workspace_user_with_audit_actor';

  async function run(
    tables: Parameters<typeof createDeleteClient>[0] = {},
    errors?: Parameters<typeof createDeleteClient>[1]
  ) {
    const { client, deleted, rpcCalls } = createDeleteClient(
      { workspace_users: [{ id: 'ann', ws_id: 'ws' }], ...tables },
      errors
    );
    const result = await deleteContactWithoutInvoices({
      actorId: 'actor',
      contactId: 'ann',
      sbAdmin: client,
      wsId: 'ws',
    });
    return { deleted, result, rpcCalls };
  }

  it('deletes a contact without invoices and records who did it', async () => {
    const { deleted, result, rpcCalls } = await run({
      finance_invoices: [{ creator_id: 'ann', customer_id: 'bob', id: 'i' }],
    });
    expect(result).toBeNull();
    expect(deleted).toEqual(['workspace_users:ann']);
    expect(rpcCalls).toEqual([
      [
        deleteFunction,
        { p_actor_auth_uid: 'actor', p_user_id: 'ann', p_ws_id: 'ws' },
      ],
    ]);
  });

  it('keeps a contact with an invoice and does not say why', async () => {
    const { deleted, result } = await run({
      finance_invoices: [{ customer_id: 'ann', id: 'secret-row' }],
    });
    expect(result).toMatchObject({ code: 'CONTACT_IN_USE', status: 409 });
    expect(JSON.stringify(result)).not.toMatch(/invoice|secret-row/i);
    expect(deleted).toEqual([]);
  });

  it.each(['workspace_users', 'finance_invoices'])(
    'keeps the contact when %s cannot be read',
    async (table) => {
      const { deleted, result } = await run(
        {},
        { [`select ${table}`]: failure }
      );
      expect(result).toMatchObject({
        code: 'DELETE_CHECK_FAILED',
        status: 503,
      });
      expect(deleted).toEqual([]);
    }
  );

  it('says nothing about a contact of another workspace', async () => {
    const { deleted, result } = await run({
      finance_invoices: [{ customer_id: 'ann', id: 'i' }],
      workspace_users: [{ id: 'ann', ws_id: 'other' }],
    });
    expect(result).toBeNull();
    expect(deleted).toEqual([]);
  });

  it('reports a delete the database refuses', async () => {
    const refused = async (message: string) =>
      (await run({}, { [`rpc ${deleteFunction}`]: { code: '23503', message } }))
        .result;
    const result = await refused('CONTACT_HAS_INVOICES');
    expect(result).toMatchObject({ code: 'CONTACT_IN_USE', status: 409 });
    expect(JSON.stringify(result)).not.toMatch(/invoice/i);
    expect((await refused('another reason'))?.status).toBe(500);
  });
});

describe('payment deletes', () => {
  const check = (
    tables: Parameters<typeof createDeleteClient>[0],
    errors?: Parameters<typeof createDeleteClient>[1]
  ) => checkPaymentInvoices(createDeleteClient(tables, errors).client, ['pay']);

  it('allows a payment without an invoice', async () => {
    await expect(
      check({
        finance_invoices: [
          { id: 'i', transaction_id: 'other' },
          { id: 'unpaid', transaction_id: null },
        ],
        wallet_transactions: [
          { id: 'pay', invoice_id: null },
          { id: 'other', invoice_id: 'i' },
        ],
      })
    ).resolves.toBeNull();
  });

  it.each([
    [
      'the invoice names the payment',
      { finance_invoices: [{ id: 'secret-row', transaction_id: 'pay' }] },
    ],
    [
      'the payment names the invoice',
      { wallet_transactions: [{ id: 'pay', invoice_id: 'secret-row' }] },
    ],
  ])('refuses when %s', async (_name, tables) => {
    const result = await check(tables);
    expect(result).toMatchObject({ code: 'PAYMENT_HAS_INVOICE', status: 409 });
    expect(JSON.stringify(result)).not.toContain('secret-row');
  });

  it.each([
    ['from', [{ from_transaction_id: 'pay', to_transaction_id: 'linked-row' }]],
    ['to', [{ from_transaction_id: 'linked-row', to_transaction_id: 'pay' }]],
    [
      'further along from',
      [
        { from_transaction_id: 'pay', to_transaction_id: 'middle' },
        { from_transaction_id: 'linked-row', to_transaction_id: 'middle' },
      ],
    ],
  ])(
    'refuses when the invoice belongs to a transaction %s it in a transfer',
    async (_name, transfers) => {
      const invoice = (transactionId: string) => ({
        finance_invoices: [{ id: 'secret-row', transaction_id: transactionId }],
        workspace_wallet_transfers: transfers,
      });
      const result = await check(invoice('linked-row'));
      expect(result).toMatchObject({
        code: 'PAYMENT_HAS_INVOICE',
        status: 409,
      });
      expect(JSON.stringify(result)).not.toMatch(/secret-row|linked-row/);
      await expect(check(invoice('unrelated'))).resolves.toBeNull();
    }
  );

  it.each([
    'finance_invoices',
    'wallet_transactions',
    'workspace_wallet_transfers',
  ])('refuses when %s cannot be read', async (table) => {
    await expect(
      check({}, { [`select ${table}`]: failure })
    ).resolves.toMatchObject({
      code: 'DELETE_CHECK_FAILED',
      status: 503,
    });
  });

  it.each([
    ['23503', 'PAYMENT_HAS_INVOICE', 409],
    ['23503', 'another reason', 500],
    ['XX000', 'PAYMENT_HAS_INVOICE', 500],
  ])('maps the database error %s %s to %i', (code, message, status) => {
    expect(paymentDeleteFailure({ code, message }).status).toBe(status);
  });

  it.each([
    [
      'i',
      { finance_invoices: [{ id: 'i', transaction_id: 'pay', ws_id: 'ws' }] },
    ],
    [
      'i',
      {
        finance_invoices: [{ id: 'i', transaction_id: 'other', ws_id: 'ws' }],
        wallet_transactions: [{ id: 'pay', invoice_id: 'i' }],
      },
    ],
    [
      null,
      {
        finance_invoices: [{ id: 'i', transaction_id: 'pay', ws_id: 'else' }],
        wallet_transactions: [{ id: 'pay', invoice_id: 'i' }],
      },
    ],
    [null, {}],
  ])('finds invoice %s of this workspace (case %#)', async (id, tables) => {
    await expect(
      findPaymentInvoiceId(createDeleteClient(tables).client, 'ws', 'pay')
    ).resolves.toBe(id);
  });
});

describe('invoice deletes', () => {
  const own = {
    finance_invoices: [{ id: 'own', transaction_id: 'pay' }],
    wallet_transactions: [{ id: 'pay', invoice_id: 'own' }],
  };
  const transfer = {
    workspace_wallet_transfers: [
      { from_transaction_id: 'linked-row', to_transaction_id: 'pay' },
    ],
  };
  const check = (
    tables: Parameters<typeof createDeleteClient>[0],
    errors?: Parameters<typeof createDeleteClient>[1]
  ) => checkOtherInvoices(createDeleteClient(tables, errors).client, 'own');

  it('allows an invoice whose payments are only its own', async () => {
    await expect(check(own)).resolves.toBeNull();
    await expect(check({ ...own, ...transfer })).resolves.toBeNull();
  });

  it.each([
    [
      'names it',
      {
        finance_invoices: [
          ...own.finance_invoices,
          { id: 'secret-row', transaction_id: 'linked-row' },
        ],
      },
    ],
    [
      'names a payment of this invoice',
      {
        finance_invoices: [
          { id: 'own', transaction_id: null },
          { id: 'secret-row', transaction_id: 'pay' },
        ],
      },
    ],
    [
      'is named by it',
      {
        wallet_transactions: [
          ...own.wallet_transactions,
          { id: 'linked-row', invoice_id: 'secret-row' },
        ],
      },
    ],
  ])(
    'refuses when another invoice %s: the other side of a payment',
    async (_name, tables) => {
      const result = await check({ ...own, ...transfer, ...tables });
      expect(result).toMatchObject({
        code: 'PAYMENT_HAS_INVOICE',
        status: 409,
      });
      expect(JSON.stringify(result)).not.toMatch(/secret-row|linked-row/);
    }
  );

  it('allows an invoice without a payment', async () => {
    await expect(
      check({ finance_invoices: [{ id: 'own', transaction_id: null }] })
    ).resolves.toBeNull();
  });

  it.each([
    'finance_invoices',
    'wallet_transactions',
    'workspace_wallet_transfers',
  ])('refuses when %s cannot be read', async (table) => {
    await expect(
      check(own, { [`select ${table}`]: failure })
    ).resolves.toMatchObject({ code: 'DELETE_CHECK_FAILED', status: 503 });
  });

  it.each([
    ['23503', 'PAYMENT_HAS_INVOICE', 'PAYMENT_HAS_INVOICE', 409],
    ['23503', 'still referenced by secret-row', 'INVOICE_IN_USE', 409],
    ['55000', 'linked to secret-row', 'INVOICE_IN_USE', 409],
    ['57014', 'timeout on secret-row', 'DELETE_FAILED', 500],
  ])(
    'maps the database error %s "%s" to %s',
    (code, message, answer, status) => {
      const result = invoiceDeleteFailure({ code, message });
      expect(result).toMatchObject({ code: answer, status });
      expect(JSON.stringify(result)).not.toContain('secret-row');
    }
  );
});
