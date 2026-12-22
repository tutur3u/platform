import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  checkInvoiceLinkCurrency,
  checkPaymentCurrency,
} from './payment-currency';

type Row = Record<string, unknown>;

let failing: string | null;
let read: string[];
let rows: Record<string, Row[]>;

function query(table: string) {
  read.push(table);
  let found = rows[table] ?? [];
  const q = {
    eq: (key: string, value: unknown) => {
      found = found.filter((row) => row[key] === value);
      return q;
    },
    in: (key: string, values: unknown[]) => {
      found = found.filter((row) => values.includes(row[key]));
      return q;
    },
    select: () => q,
  };
  Object.defineProperty(q, 'then', {
    value: (resolve: (value: unknown) => unknown) =>
      Promise.resolve(
        table === failing
          ? { data: null, error: { message: 'offline' } }
          : { data: found, error: null }
      ).then(resolve),
  });
  return q;
}

const client = {
  from: query,
  schema: () => ({ from: query }),
} as unknown as TypedSupabaseClient;

const move = (transactionId: string, walletId: string) =>
  checkPaymentCurrency(client, {
    moves: [{ currentWalletId: 'cash', transactionId, walletId }],
    wsId: 'workspace-1',
  });

describe('checkPaymentCurrency', () => {
  beforeEach(() => {
    failing = null;
    read = [];
    rows = {
      finance_invoices: [
        {
          id: 'invoice-1',
          transaction_id: 'payment',
          wallet_id: 'cash',
          ws_id: 'workspace-1',
        },
        {
          id: 'invoice-2',
          transaction_id: null,
          wallet_id: 'cash',
          ws_id: 'workspace-1',
        },
      ],
      wallet_transactions: [
        { id: 'payment', invoice_id: null },
        { id: 'marked', invoice_id: 'invoice-2' },
        { id: 'lunch', invoice_id: null },
      ],
      workspace_wallets: [
        { currency: 'VND', id: 'cash', ws_id: 'workspace-1' },
        { currency: ' vnd', id: 'bank', ws_id: 'workspace-1' },
        { currency: 'USD', id: 'travel', ws_id: 'workspace-1' },
        { currency: 'EUR', id: 'euro', ws_id: 'workspace-1' },
        { currency: 'VND', id: 'elsewhere', ws_id: 'workspace-2' },
      ],
    };
  });

  it.each(['payment', 'marked'])(
    'refuses another currency for %s, which has an invoice',
    async (id) => {
      await expect(move(id, 'travel')).resolves.toBe('refused');
      await expect(move(id, 'bank')).resolves.toBe('allowed');
    }
  );

  it.each(['payment', 'marked'])(
    'lets %s return from another currency to the one of its invoice',
    async (id) => {
      const back = (walletId: string) =>
        checkPaymentCurrency(client, {
          moves: [{ currentWalletId: 'travel', transactionId: id, walletId }],
          wsId: 'workspace-1',
        });
      await expect(back('bank')).resolves.toBe('allowed');
      await expect(back('euro')).resolves.toBe('refused');
    }
  );

  it('lets a transaction without an invoice change currency', async () => {
    await expect(move('lunch', 'travel')).resolves.toBe('allowed');
  });

  it('refuses the whole request for one payment in it', async () => {
    await expect(
      checkPaymentCurrency(client, {
        moves: [
          { currentWalletId: 'cash', transactionId: 'lunch', walletId: 'bank' },
          {
            currentWalletId: 'cash',
            transactionId: 'payment',
            walletId: 'travel',
          },
        ],
        wsId: 'workspace-1',
      })
    ).resolves.toBe('refused');
  });

  it('refuses a wallet of another workspace', async () => {
    await expect(move('payment', 'elsewhere')).resolves.toBe('refused');
  });

  it('reads nothing when the wallet stays', async () => {
    await expect(move('payment', 'cash')).resolves.toBe('allowed');
    expect(read).toEqual([]);
  });

  it.each(['wallet_transactions', 'finance_invoices', 'workspace_wallets'])(
    'fails when %s cannot be read',
    async (table) => {
      failing = table;
      await expect(move('payment', 'travel')).resolves.toBe('failed');
    }
  );

  it('joins an invoice only with a wallet in its currency', async () => {
    const join = (walletId: string, invoiceId = 'invoice-1') =>
      checkInvoiceLinkCurrency(client, {
        links: [{ invoiceId, walletId }],
        wsId: 'workspace-1',
      });
    await expect(join('bank')).resolves.toBe('allowed');
    await expect(join('travel')).resolves.toBe('refused');
    await expect(join('elsewhere')).resolves.toBe('refused');
    await expect(join('bank', 'unknown')).resolves.toBe('refused');
    failing = 'finance_invoices';
    await expect(join('bank')).resolves.toBe('failed');
  });
});
