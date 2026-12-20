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
    eq: vi.fn().mockReturnThis(),
    maybeSingle,
  };
  const client = {
    from: vi.fn(() => query),
    schema: vi.fn().mockReturnThis(),
  } as unknown as TypedSupabaseClient;
  const read = () =>
    reportSettings(
      client,
      'workspace',
      new URLSearchParams({ transactionId: id, categoryId: id })
    );
  return { query, read, maybeSingle };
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
        .mockResolvedValueOnce({ data: { id: wallet } });
      const res = await read();
      expect(await res.json()).toEqual({
        available: true,
        defaultValue: true,
        override,
      });
      expect(query.eq.mock.calls).toEqual([
        ['ws_id', 'workspace'],
        ['id', id],
        ['id', id],
        ['ws_id', 'workspace'],
        ['id', wallet],
      ]);
    }
  );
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
  });
});
