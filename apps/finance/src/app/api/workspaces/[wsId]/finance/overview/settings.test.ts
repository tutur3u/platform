import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, it, expect, vi } from 'vitest';
import { reportSettings } from './settings';
const id = '10000000-0000-4000-8000-000000000001';
const wallet = '20000000-0000-4000-8000-000000000002';
function setup() {
  const maybeSingle = vi.fn();
  const query = {
    select: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle,
  };
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: [{ id, wallet_id: wallet, amount: 1 }] });
  const client = {
    rpc,
    from: vi.fn(() => query),
    schema: vi.fn().mockReturnThis(),
  } as unknown as TypedSupabaseClient;
  const read = () =>
    reportSettings(
      client,
      client,
      'workspace',
      'actor',
      new URLSearchParams({ transactionId: id, categoryId: id }),
      {
        withoutPermission: (name) =>
          name !== 'update_transactions' && name !== 'view_transactions',
      }
    );
  return { rpc, query, read, maybeSingle };
}
describe('reporting choices', () => {
  it.each([false, true, null])(
    'keeps the explicit override %s independent of a category default',
    async (override) => {
      const { query, maybeSingle, read } = setup();
      maybeSingle
        .mockResolvedValueOnce({ data: { exclude_from_everyday: true } })
        .mockResolvedValueOnce({
          data: { wallet_id: wallet, exclude_from_everyday_override: override },
        })
        .mockResolvedValueOnce({ data: { id: wallet } })
        .mockResolvedValueOnce({ data: null });
      const res = await read();
      expect(await res.json()).toEqual({
        available: true,
        canManage: false,
        defaultValue: true,
        override,
      });
      expect(query.eq.mock.calls).toEqual([
        ['ws_id', 'workspace'],
        ['id', id],
        ['id', id],
        ['wallet_id', wallet],
        ['ws_id', 'workspace'],
        ['id', wallet],
      ]);
    }
  );
  it('uses the signed-in transaction reader and fails closed on hidden or redacted rows', async () => {
    for (const response of [
      { data: [] },
      {
        data: [
          {
            id,
            wallet_id: wallet,
            amount: 1,
            is_description_confidential: true,
          },
        ],
      },
      {
        data: [
          { id, wallet_id: wallet, amount: 1, is_category_confidential: true },
        ],
      },
      { data: [{ id, wallet_id: wallet, amount: null }] },
      { error: { code: '42501' } },
    ]) {
      const { rpc, read, maybeSingle } = setup();
      rpc.mockResolvedValueOnce(response);
      maybeSingle.mockResolvedValueOnce({
        data: { exclude_from_everyday: false },
      });
      expect(await (await read()).json()).toEqual({ available: false });
      expect(rpc).toHaveBeenCalledWith(
        'get_wallet_transactions_with_permissions',
        {
          p_user_id: 'actor',
          p_ws_id: 'workspace',
          p_transaction_ids: [id],
          p_limit: 1,
        }
      );
      expect(maybeSingle).toHaveBeenCalledOnce();
    }
  });
  it.each([
    { data: { from_transaction_id: id } },
    { error: { code: '42501' } },
  ])('disables transfers and link errors %j', async (link) => {
    const { maybeSingle, read, query } = setup();
    maybeSingle
      .mockResolvedValueOnce({ data: { exclude_from_everyday: false } })
      .mockResolvedValueOnce({
        data: { wallet_id: wallet, exclude_from_everyday_override: null },
      })
      .mockResolvedValueOnce({ data: { id: wallet } })
      .mockResolvedValueOnce(link);
    expect(await (await read()).json()).toEqual({ available: false });
    expect(query.or).toHaveBeenCalledWith(
      `from_transaction_id.eq.${id},to_transaction_id.eq.${id}`
    );
  });
  it('withholds foreign-wallet settings', async () => {
    const { maybeSingle, read } = setup();
    maybeSingle
      .mockResolvedValueOnce({ data: { exclude_from_everyday: true } })
      .mockResolvedValueOnce({
        data: { wallet_id: wallet, exclude_from_everyday_override: true },
      })
      .mockResolvedValueOnce({ data: null });
    expect(await (await read()).json()).toEqual({ available: false });
  });
  it('recognizes only the absent report field as a legacy schema', async () => {
    const { maybeSingle, read } = setup();
    maybeSingle.mockResolvedValueOnce({
      error: { code: '42703', message: 'missing exclude_from_everyday' },
    });
    expect(await (await read()).json()).toEqual({ available: false });
    maybeSingle.mockResolvedValueOnce({
      error: { code: '42501', message: 'permission denied' },
    });
    await expect(read()).rejects.toThrow();
    maybeSingle.mockResolvedValueOnce({ error: { code: '42703' } });
    await expect(read()).rejects.toThrow(
      'Category reporting settings unavailable'
    );
  });
});
