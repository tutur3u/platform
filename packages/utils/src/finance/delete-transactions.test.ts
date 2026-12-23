import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, expect, it, vi } from 'vitest';
import { deleteTransactions } from './delete-transactions';

const input = {
  allowConfidential: false,
  transactionIds: ['out', 'in'],
  walletIds: ['cash', 'bank', 'cash'],
  wsId: 'ws-1',
};

function setup(rpcError: unknown, deleteError: unknown = null) {
  const rpc = vi.fn(async () => ({ error: rpcError }));
  const remove = vi.fn(async () => ({ error: deleteError }));
  const sbAdmin = {
    from: () => ({ delete: () => ({ in: remove }) }),
    schema: () => ({ rpc }),
  } as unknown as TypedSupabaseClient;
  return { remove, rpc, sbAdmin };
}

describe('deleteTransactions', () => {
  it('sends what the caller checked, so the database can repeat it', async () => {
    const { remove, rpc, sbAdmin } = setup(null);
    await expect(deleteTransactions(sbAdmin, input)).resolves.toEqual({
      status: 'deleted',
    });
    expect(rpc).toHaveBeenCalledWith('delete_wallet_transactions_checked', {
      p_allow_confidential: false,
      p_transaction_ids: ['out', 'in'],
      p_wallet_ids: ['cash', 'bank'],
      p_ws_id: 'ws-1',
    });
    expect(remove).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: 'P0001', message: 'TRANSACTIONS_CHANGED' }, 'changed'],
    [{ code: '23503', message: 'PAYMENT_HAS_INVOICE' }, 'failed'],
  ])('never deletes directly after the refusal %j', async (error, status) => {
    const { remove, sbAdmin } = setup(error);
    await expect(deleteTransactions(sbAdmin, input)).resolves.toMatchObject({
      status,
    });
    expect(remove).not.toHaveBeenCalled();
  });

  it('deletes directly while the database lacks the function', async () => {
    const { remove, sbAdmin } = setup({ code: 'PGRST202', message: 'missing' });
    await expect(deleteTransactions(sbAdmin, input)).resolves.toEqual({
      status: 'deleted',
    });
    expect(remove).toHaveBeenCalledWith('id', ['out', 'in']);
  });
});
