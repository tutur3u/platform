import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MiraToolContext } from '../mira-tools';
import {
  executeDeleteTransaction,
  executeUpdateTransaction,
  executeUpdateTransactionCategory,
} from './finance';

type Row = Record<string, unknown>;

const WS = 'workspace-1';
let rows: Record<string, Row[]>;
let writes: string[];
let unreadable: string | undefined;
const authorizeWorkspaceTools = vi.fn(async () => false);

function query(table: string) {
  let found = rows[table] ?? [];
  const q = {
    select: () => q,
    eq: (key: string, value: unknown) => {
      found = found.filter((row) => row[key] === value);
      return q;
    },
    in: (key: string, values: unknown[]) => {
      found = found.filter((row) => values.includes(row[key]));
      return q;
    },
    or: (filters: string) => {
      const pairs = filters.split(',').map((filter) => filter.split('.eq.'));
      found = found.filter((row) =>
        pairs.some(([key, value]) => key && row[key] === value)
      );
      return q;
    },
    maybeSingle: async () =>
      table === unreadable
        ? { data: null, error: { message: 'connection lost' } }
        : { data: found[0] ?? null, error: null },
    limit: () => q,
    order: () => q,
    not: (key: string) => {
      found = found.filter((row) => (row[key] ?? null) !== null);
      return q;
    },
    delete: () => {
      writes.push(`delete ${table}`);
      return q;
    },
    update: () => {
      writes.push(`update ${table}`);
      return q;
    },
  };
  Object.defineProperty(q, 'then', {
    value: (resolve: (value: unknown) => unknown) =>
      Promise.resolve(
        table === unreadable
          ? { data: null, error: { message: 'connection lost' } }
          : { data: found, error: null }
      ).then(resolve),
  });
  return q;
}

const rpc = vi.fn();
const client = { from: query, rpc, schema: () => client };
const ctx = {
  adminSupabase: client,
  authorizeWorkspaceTools,
  supabase: client,
  userId: 'user-1',
  wsId: WS,
} as unknown as MiraToolContext;

const remove = (transactionId = 'out') =>
  executeDeleteTransaction({ transactionId }, ctx);

const edit = (transactionId = 'out') =>
  executeUpdateTransaction({ amount: 5, transactionId }, ctx);

const editCategory = (args: Row) =>
  executeUpdateTransactionCategory({ categoryId: 'food', ...args }, ctx);

const pointsToFinance = { error: expect.stringContaining('in Finance') };

beforeEach(() => {
  writes = [];
  unreadable = undefined;
  // Without the database function, the rows are deleted directly.
  rpc.mockReset().mockResolvedValue({ error: { code: 'PGRST202' } });
  authorizeWorkspaceTools.mockReset().mockResolvedValue(false);
  rows = {
    transaction_categories: [{ id: 'food', is_expense: true, ws_id: WS }],
    wallet_transactions: [
      { id: 'out', wallet_id: 'cash' },
      { id: 'in', wallet_id: 'bank' },
      { category_id: 'food', id: 'third', wallet_id: 'cash' },
    ],
    workspace_wallet_transfers: [
      { from_transaction_id: 'out', to_transaction_id: 'in' },
    ],
    workspace_wallets: [
      { id: 'cash', ws_id: WS },
      { id: 'bank', ws_id: WS },
    ],
  };
});

describe('assistant transaction deletes', () => {
  it('deletes an ordinary transaction', async () => {
    await expect(remove('third')).resolves.toMatchObject({ success: true });
    expect(writes).toEqual(['delete wallet_transactions']);
  });

  it.each(['out', 'in'])('leaves a transfer to Finance from %s', async (id) => {
    await expect(remove(id)).resolves.toEqual(pointsToFinance);
    expect(rpc).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it('keeps a transfer that is linked to another transfer', async () => {
    rows.workspace_wallet_transfers?.push({
      from_transaction_id: 'in',
      to_transaction_id: 'third',
    });
    await expect(remove()).resolves.toHaveProperty('error');
    expect(writes).toEqual([]);
  });

  it('keeps a transfer whose other side is in another workspace', async () => {
    rows.workspace_wallets = [
      { id: 'cash', ws_id: WS },
      { id: 'bank', ws_id: 'workspace-2' },
    ];
    await expect(remove()).resolves.toHaveProperty('error');
    expect(writes).toEqual([]);
  });

  it('asks for the confidential permission when either side needs it', async () => {
    rows.wallet_transactions = [
      { id: 'out', wallet_id: 'cash' },
      { id: 'in', wallet_id: 'bank', is_amount_confidential: true },
    ];
    await expect(remove()).resolves.toEqual({
      error: 'Insufficient permissions to delete confidential transactions',
    });
    expect(writes).toEqual([]);
    expect(authorizeWorkspaceTools).toHaveBeenCalledWith(WS, [
      'delete_confidential_transactions',
    ]);

    authorizeWorkspaceTools.mockResolvedValue(true);
    await expect(remove()).resolves.toEqual(pointsToFinance);
    rows.workspace_wallet_transfers = [];
    await expect(remove('in')).resolves.toMatchObject({ success: true });
  });
});

describe('assistant deletes in the database', () => {
  it('names the transaction and the wallet that were checked', async () => {
    rpc.mockResolvedValue({ error: null });
    await expect(remove('third')).resolves.toMatchObject({ success: true });
    expect(rpc).toHaveBeenCalledWith('delete_wallet_transactions_checked', {
      p_allow_confidential: false,
      p_transaction_ids: ['third'],
      p_wallet_ids: ['cash'],
      p_ws_id: WS,
    });
    expect(writes).toEqual([]);
  });

  it('deletes nothing when the transaction changed after the checks', async () => {
    rpc.mockResolvedValue({ error: { message: 'TRANSACTIONS_CHANGED' } });
    await expect(remove('third')).resolves.toHaveProperty('error');
    expect(writes).toEqual([]);
  });
});

describe('assistant transaction edits', () => {
  it('edits an ordinary transaction', async () => {
    await expect(edit('third')).resolves.toMatchObject({ success: true });
    expect(writes).toEqual(['update wallet_transactions']);
  });

  it.each([
    { amount: 5 },
    { walletId: 'bank' },
    { categoryId: 'food' },
    { description: 'May' },
  ])('leaves a transfer to Finance for %o', async (args) => {
    for (const transactionId of ['out', 'in'])
      await expect(
        executeUpdateTransaction({ transactionId, ...args }, ctx)
      ).resolves.toEqual(pointsToFinance);
    expect(writes).toEqual([]);
  });

  it('keeps an invoice payment in its currency', async () => {
    rows.workspace_wallets = [
      { currency: 'VND', id: 'cash', ws_id: WS },
      { currency: 'USD', id: 'bank', ws_id: WS },
    ];
    const move = () =>
      executeUpdateTransaction(
        { transactionId: 'third', walletId: 'bank' },
        ctx
      );
    await expect(move()).resolves.toMatchObject({ success: true });

    writes = [];
    rows.finance_invoices = [{ transaction_id: 'third' }];
    await expect(move()).resolves.toEqual({
      error:
        'This transaction pays an invoice, so it cannot move to a wallet in another currency',
    });
    expect(writes).toEqual([]);
  });

  it.each(['out', 'in', 'third'])(
    'leaves %s alone when its transfer is linked to another transfer',
    async (transactionId) => {
      rows.workspace_wallet_transfers?.push({
        from_transaction_id: 'in',
        to_transaction_id: 'third',
      });
      await expect(edit(transactionId)).resolves.toEqual({
        error:
          'This transfer is linked to another transfer, so it cannot be changed',
      });
      expect(writes).toEqual([]);
    }
  );

  it('asks for the confidential permission when either side needs it', async () => {
    rows.wallet_transactions = [
      { id: 'out', wallet_id: 'cash' },
      { id: 'in', wallet_id: 'bank', is_amount_confidential: true },
    ];
    await expect(edit()).resolves.toEqual({
      error: 'Insufficient permissions to update confidential transactions',
    });
    expect(writes).toEqual([]);
  });
});

describe('payments of a debt or loan', () => {
  const pay = (transaction_id: string) => {
    rows.workspace_debt_loan_transactions = [
      { 'debt.ws_id': WS, id: 'link', transaction_id },
    ];
  };

  it.each([remove, edit])('stay as they are (%o)', async (run) => {
    pay('third');
    await expect(run('third')).resolves.toEqual(pointsToFinance);
    expect(writes).toEqual([]);

    pay('another');
    await expect(run('third')).resolves.toMatchObject({ success: true });
  });

  it.each([remove, edit])('have to be readable (%o)', async (run) => {
    unreadable = 'workspace_debt_loan_transactions';
    await expect(run('third')).resolves.toEqual({
      error: expect.stringContaining('nothing was changed'),
    });
    expect(writes).toEqual([]);
  });

  it('keep the kind of their category', async () => {
    pay('third');
    await expect(editCategory({ isExpense: false })).resolves.toEqual(
      pointsToFinance
    );
    await expect(
      editCategory({ isExpense: false, name: 'Meals' })
    ).resolves.toEqual(pointsToFinance);
    expect(writes).toEqual([]);

    await expect(
      editCategory({ isExpense: true, name: 'Meals' })
    ).resolves.toMatchObject({ success: true });
    await expect(editCategory({ name: 'Meals' })).resolves.toMatchObject({
      success: true,
    });
    expect(writes).toHaveLength(2);
  });

  it('do not stop another category from switching', async () => {
    pay('out');
    await expect(editCategory({ isExpense: false })).resolves.toMatchObject({
      success: true,
    });
    expect(writes).toEqual(['update transaction_categories']);
  });

  it.each([
    'transaction_categories',
    'workspace_debt_loan_transactions',
    'wallet_transactions',
  ])('stop a category switch when %s cannot be read', async (table) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    pay('third');
    unreadable = table;
    await expect(editCategory({ isExpense: false })).resolves.toEqual({
      error: expect.stringContaining('nothing was changed'),
    });
    expect(writes).toEqual([]);
  });
});
