import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import { describe, expect, it, vi } from 'vitest';
import {
  findLinkedInstrumentTransaction,
  guardInstrumentLinkedWrites,
  guardLinkedInstrumentTransactions,
} from './linked-transaction-guard';

const WS_ID = '16810000-0000-4000-8000-000000000010';
const TX_ID = '16810000-0000-4000-8000-000000000501';

function mockAdminWithRpcResult(result: { data: unknown; error: unknown }) {
  const rpc = vi.fn(async () => result);
  const update = vi.fn();
  const sbAdmin = {
    from: vi.fn(() => ({ update })),
    schema: vi.fn(() => ({ rpc })),
  } as unknown as TypedSupabaseClient;
  return { sbAdmin, rpc, update };
}

describe('linked-transaction-guard (Finding 18 fail-closed)', () => {
  it('allows writes only when lookup RPC returns explicit null with no error', async () => {
    const { sbAdmin } = mockAdminWithRpcResult({ data: null, error: null });
    await expect(
      findLinkedInstrumentTransaction(sbAdmin, WS_ID, TX_ID)
    ).resolves.toBeNull();
    await expect(
      guardLinkedInstrumentTransactions(sbAdmin, WS_ID, [TX_ID])
    ).resolves.toBeNull();
  });

  it('returns 409 Conflict when lookup RPC returns a valid instrument link', async () => {
    const link = {
      link_id: '16810000-0000-4000-8000-000000000701',
      lot_id: '16810000-0000-4000-8000-000000000301',
      coupon_id: null,
      disposal_id: null,
      role: 'purchase_out',
    };
    const { sbAdmin } = mockAdminWithRpcResult({ data: link, error: null });

    await expect(
      findLinkedInstrumentTransaction(sbAdmin, WS_ID, TX_ID)
    ).resolves.toEqual(link);

    const res = await guardLinkedInstrumentTransactions(sbAdmin, WS_ID, [
      TX_ID,
    ]);
    expect(res?.status).toBe(409);
    const body = await res?.json();
    expect(body).toMatchObject({ lotId: link.lot_id, role: 'purchase_out' });
  });

  it('names the lot in the route 409 only for manage_finance', async () => {
    const link = {
      link_id: '16810000-0000-4000-8000-000000000701',
      lot_id: '16810000-0000-4000-8000-000000000301',
      coupon_id: null,
      disposal_id: null,
      role: 'purchase_out',
    };
    const { sbAdmin } = mockAdminWithRpcResult({ data: link, error: null });
    const respond = async (granted: string[]) => {
      const res = await guardInstrumentLinkedWrites(
        {
          normalizedWsId: WS_ID,
          permissions: { withoutPermission: (id) => !granted.includes(id) },
          sbAdmin,
        },
        [TX_ID]
      );
      expect(res?.status).toBe(409);
      return res?.json();
    };

    const hidden = await respond(['update_transactions', 'view_transactions']);
    expect(Object.keys(hidden)).toEqual(['message']);
    expect(hidden.message).not.toContain(link.lot_id);
    expect(hidden.message).not.toContain(link.role);
    expect(await respond(['manage_finance'])).toMatchObject({
      lotId: link.lot_id,
      role: link.role,
    });
  });

  it('fails closed (throws / 500) on an unexpected array payload with no write', async () => {
    const { sbAdmin, update } = mockAdminWithRpcResult({
      data: [{ checkpoint_id: 'unrelated', transaction_id: TX_ID }],
      error: null,
    });

    await expect(
      findLinkedInstrumentTransaction(sbAdmin, WS_ID, TX_ID)
    ).rejects.toThrow('Unexpected instrument link payload');

    const res = await guardLinkedInstrumentTransactions(sbAdmin, WS_ID, [
      TX_ID,
    ]);
    expect(res?.status).toBe(500);
    expect(update).not.toHaveBeenCalled();
  });

  it('fails closed (throws / 500) on undefined data or malformed objects', async () => {
    for (const badPayload of [
      undefined,
      { lot_id: '16810000-0000-4000-8000-000000000301', role: 'purchase_out' },
      { link_id: '16810000-0000-4000-8000-000000000701' },
      'unexpected-string',
      42,
    ]) {
      const { sbAdmin } = mockAdminWithRpcResult({
        data: badPayload,
        error: null,
      });
      await expect(
        findLinkedInstrumentTransaction(sbAdmin, WS_ID, TX_ID)
      ).rejects.toThrow('Unexpected instrument link payload');
      const res = await guardLinkedInstrumentTransactions(sbAdmin, WS_ID, [
        TX_ID,
      ]);
      expect(res?.status).toBe(500);
    }
  });

  it('fails closed (throws / 500) on PGRST202, 42883, does-not-exist, and DB errors', async () => {
    for (const err of [
      { code: 'PGRST202', message: 'Could not find the function' },
      { code: '42883', message: 'function does not exist' },
      { code: '42P01', message: 'relation does not exist' },
      { code: 'PGRST205', message: 'schema cache stale' },
      { code: 'XX000', message: 'column foo does not exist' },
      { code: '57014', message: 'statement timeout' },
    ]) {
      const { sbAdmin, update } = mockAdminWithRpcResult({
        data: null,
        error: err,
      });
      await expect(
        findLinkedInstrumentTransaction(sbAdmin, WS_ID, TX_ID)
      ).rejects.toThrow('Failed to check instrument transaction link');
      const res = await guardLinkedInstrumentTransactions(sbAdmin, WS_ID, [
        TX_ID,
      ]);
      expect(res?.status).toBe(500);
      expect(update).not.toHaveBeenCalled();
    }
  });

  it('fails closed (throws / 500) on malformed admin clients missing schema() or rpc()', async () => {
    const noSchema = { from: vi.fn() } as unknown as TypedSupabaseClient;
    await expect(
      findLinkedInstrumentTransaction(noSchema, WS_ID, TX_ID)
    ).rejects.toThrow('Instrument transaction link lookup unavailable');
    expect(
      (await guardLinkedInstrumentTransactions(noSchema, WS_ID, [TX_ID]))
        ?.status
    ).toBe(500);

    const noRpc = {
      from: vi.fn(),
      schema: vi.fn(() => ({ from: vi.fn() })),
    } as unknown as TypedSupabaseClient;
    await expect(
      findLinkedInstrumentTransaction(noRpc, WS_ID, TX_ID)
    ).rejects.toThrow('Instrument transaction link lookup unavailable');
    expect(
      (await guardLinkedInstrumentTransactions(noRpc, WS_ID, [TX_ID]))?.status
    ).toBe(500);
  });
});
