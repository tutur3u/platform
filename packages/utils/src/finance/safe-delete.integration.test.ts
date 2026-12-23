/** @vitest-environment node */
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeAll, describe, expect, it } from 'vitest';
import { deleteUnlinkedWallet } from './safe-delete';

const url = process.env.TEST_SUPABASE_URL;
const serviceKey = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;

/** The wallet rules against a real database, on a disposable local Supabase. */
describe.skipIf(!url || !serviceKey)('deleteUnlinkedWallet on Postgres', () => {
  const wsId = '00000000-0000-0000-0000-000000000000';
  let db: TypedSupabaseClient;

  const must = async (query: PromiseLike<{ error: unknown }>) => {
    const { error } = await query;
    if (error) throw error;
  };

  async function addWallet() {
    const wallet = { id: randomUUID(), name: 'Synthetic wallet', ws_id: wsId };
    await must(db.schema('private').from('workspace_wallets').insert(wallet));
    return wallet.id;
  }

  async function addTransaction(walletId: string, amount: number) {
    const transaction = { amount, id: randomUUID(), wallet_id: walletId };
    await must(db.from('wallet_transactions').insert(transaction));
    return transaction.id;
  }

  async function count(ids: string[]) {
    const { data, error } = await db
      .from('wallet_transactions')
      .select('id')
      .in('id', ids);
    if (error) throw error;
    return data.length;
  }

  const remove = (walletId: string) =>
    deleteUnlinkedWallet({
      canManageFinance: true,
      db,
      sbAdmin: db,
      walletId,
      wsId,
    });

  beforeAll(() => {
    if (!['127.0.0.1', 'localhost'].includes(new URL(url ?? '').hostname))
      throw new Error('A disposable local Supabase is required');
    db = createClient(url ?? '', serviceKey ?? '', {
      auth: { autoRefreshToken: false, persistSession: false },
    }) as unknown as TypedSupabaseClient;
  });

  it('deletes a wallet without links, with its transactions', async () => {
    const wallet = await addWallet();
    const transaction = await addTransaction(wallet, 5);

    await expect(remove(wallet)).resolves.toBeNull();
    await expect(count([transaction])).resolves.toBe(0);
  });

  it('keeps both wallets of a transfer', async () => {
    const [from, to] = [await addWallet(), await addWallet()];
    const [out, back] = [
      await addTransaction(from, -5),
      await addTransaction(to, 5),
    ];
    await must(
      db
        .from('workspace_wallet_transfers')
        .insert({ from_transaction_id: out, to_transaction_id: back })
    );

    for (const wallet of [from, to])
      await expect(remove(wallet)).resolves.toMatchObject({
        code: 'WALLET_HAS_TRANSFERS',
      });
    await expect(count([out, back])).resolves.toBe(2);
  });

  it('keeps the wallets of an invoice and of its payment', async () => {
    const [invoiced, paid] = [await addWallet(), await addWallet()];
    const category = { id: randomUUID(), name: randomUUID(), ws_id: wsId };
    await must(db.from('transaction_categories').insert(category));
    const invoice = {
      category_id: category.id,
      id: randomUUID(),
      price: 5,
      wallet_id: invoiced,
      ws_id: wsId,
    };
    await must(db.from('finance_invoices').insert(invoice));

    // A trigger creates the payment in the wallet of the invoice. Move it, as
    // people do, so that the two wallets differ.
    const { data, error } = await db
      .from('finance_invoices')
      .select('transaction_id')
      .eq('id', invoice.id)
      .single();
    if (error) throw error;
    const payment = data.transaction_id ?? '';
    await must(
      db
        .from('wallet_transactions')
        .update({ wallet_id: paid })
        .eq('id', payment)
    );
    const { data: moved } = await db
      .from('wallet_transactions')
      .select(
        'wallet_id, invoice:finance_invoices!wallet_transactions_invoice_id_fkey(wallet_id)'
      )
      .eq('id', payment)
      .single();
    expect(moved).toEqual({
      invoice: { wallet_id: invoiced },
      wallet_id: paid,
    });

    for (const wallet of [invoiced, paid])
      await expect(remove(wallet)).resolves.toMatchObject({
        code: 'WALLET_HAS_INVOICES',
      });
    await expect(count([payment])).resolves.toBe(1);
  });

  it('keeps a wallet that pays a debt, and deletes one that does not', async () => {
    const [paying, other] = [await addWallet(), await addWallet()];
    const payment = await addTransaction(paying, -5);
    const debt = {
      creator_id: randomUUID(),
      id: randomUUID(),
      name: 'Synthetic debt',
      principal_amount: 100,
      type: 'debt' as const,
      ws_id: wsId,
    };
    await must(db.schema('private').from('workspace_debt_loans').insert(debt));
    await must(
      db.schema('private').from('workspace_debt_loan_transactions').insert({
        amount: 5,
        debt_loan_id: debt.id,
        transaction_id: payment,
      })
    );

    await expect(remove(paying)).resolves.toMatchObject({
      code: 'WALLET_HAS_DEBT_PAYMENTS',
    });
    await expect(count([payment])).resolves.toBe(1);
    await expect(remove(other)).resolves.toBeNull();
  });

  it('keeps a wallet with a SePay event', async () => {
    const wallet = await addWallet();
    const endpoint = {
      id: randomUUID(),
      token_hash: randomUUID(),
      token_prefix: 'test',
      wallet_id: wallet,
      ws_id: wsId,
    };
    await must(db.from('sepay_webhook_endpoints').insert(endpoint));
    await must(
      db.from('sepay_webhook_events').insert({
        endpoint_id: endpoint.id,
        payload: {},
        transaction_date: new Date().toISOString(),
        transfer_amount: 5,
        transfer_type: 'in',
        wallet_id: wallet,
        ws_id: wsId,
      })
    );

    await expect(remove(wallet)).resolves.toMatchObject({
      code: 'WALLET_HAS_SEPAY_EVENTS',
    });
  });
});
