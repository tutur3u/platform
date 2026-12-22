import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MiraToolContext } from '../mira-tools';
import { executeDeleteTransaction, executeUpdateTransaction } from './finance';

type Row = Record<string, unknown>;

const WS = 'workspace-1';
let rows: Record<string, Row[]>;
let writes: string[];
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
    maybeSingle: async () => ({ data: found[0] ?? null, error: null }),
    limit: () => q,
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
      Promise.resolve({ data: found, error: null }).then(resolve),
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

beforeEach(() => {
  writes = [];
  // Without the database function, the rows are deleted directly.
  rpc.mockReset().mockResolvedValue({ error: { code: 'PGRST202' } });
  authorizeWorkspaceTools.mockReset().mockResolvedValue(false);
  rows = {
    wallet_transactions: [
      { id: 'out', wallet_id: 'cash' },
      { id: 'in', wallet_id: 'bank' },
      { id: 'third', wallet_id: 'cash' },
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
  it('deletes an ordinary transaction and a plain transfer', async () => {
    await expect(remove('third')).resolves.toMatchObject({ success: true });
    await expect(remove()).resolves.toMatchObject({ success: true });
    expect(writes).toHaveLength(2);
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
    await expect(remove()).resolves.toMatchObject({ success: true });
  });
});

describe('assistant deletes in the database', () => {
  it('names both sides of a transfer and the wallets that were checked', async () => {
    rpc.mockResolvedValue({ error: null });
    await expect(remove()).resolves.toMatchObject({ success: true });
    expect(rpc).toHaveBeenCalledWith('delete_wallet_transactions_checked', {
      p_allow_confidential: false,
      p_transaction_ids: ['out', 'in'],
      p_wallet_ids: ['cash', 'bank'],
      p_ws_id: WS,
    });
    expect(writes).toEqual([]);
  });

  it('deletes nothing when the transaction changed after the checks', async () => {
    rpc.mockResolvedValue({ error: { message: 'TRANSACTIONS_CHANGED' } });
    await expect(remove()).resolves.toHaveProperty('error');
    expect(writes).toEqual([]);
  });
});

describe('assistant transaction edits', () => {
  it('edits an ordinary transaction and a plain transfer', async () => {
    await expect(edit('third')).resolves.toMatchObject({ success: true });
    await expect(edit()).resolves.toMatchObject({ success: true });
    expect(writes).toHaveLength(2);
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
