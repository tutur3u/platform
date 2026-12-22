import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { expect, it, vi } from 'vitest';
import { loadInventoryTransactionSources } from './inventory-source-enrichment';

const ids = Array.from({ length: 250 }, (_, index) => `transaction-${index}`);

function clientWith(failingId?: string) {
  const calls: string[][] = [];
  const query = {
    eq: vi.fn(),
    in: vi.fn(async (_column: string, batch: string[]) => {
      calls.push(batch);
      return failingId && batch.includes(failingId)
        ? { data: null, error: { message: 'Failed' } }
        : {
            data: batch.map((id) => ({
              checkout_session_id: null,
              entry_kind: 'manual_provider_adjustment',
              id: `entry-${id}`,
              provider: 'cash',
              provider_reference_id: null,
              wallet_transaction_id: id,
            })),
            error: null,
          };
    }),
    select: vi.fn(),
  };
  query.eq.mockReturnValue(query);
  query.select.mockReturnValue(query);
  const sbAdmin = {
    schema: () => ({ from: () => query }),
  } as unknown as TypedSupabaseClient;

  return { calls, query, sbAdmin };
}

it('finds the source of every transaction with at most 100 ids per call', async () => {
  const { calls, query, sbAdmin } = clientWith();

  const sources = await loadInventoryTransactionSources({
    normalizedWsId: 'workspace',
    sbAdmin,
    transactionIds: ids,
  });

  expect(calls.map((batch) => batch.length)).toEqual([100, 100, 50]);
  expect([...sources.keys()]).toEqual(ids);
  expect(sources.get('transaction-249')?.entryId).toBe('entry-transaction-249');
  expect(query.eq.mock.calls).toEqual(
    Array.from({ length: 3 }, () => ['ws_id', 'workspace'])
  );
});

it('fails when one of the calls fails', async () => {
  const { sbAdmin } = clientWith('transaction-249');

  await expect(
    loadInventoryTransactionSources({
      normalizedWsId: 'workspace',
      sbAdmin,
      transactionIds: ids,
    })
  ).rejects.toEqual({ message: 'Failed' });
});
