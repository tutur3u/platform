import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, it, expect, vi } from 'vitest';
import { loadOverviewReport, reportParams } from './report';
const query = {
  reportCurrency: 'VND',
  startDate: '2026-12-20',
  endDate: '2026-12-20',
};
function load(data: unknown, error: unknown = null) {
  const rpc = vi.fn().mockResolvedValue({ data, error });
  const client = { schema: () => ({ rpc }) } as unknown as TypedSupabaseClient;
  const result = loadOverviewReport(
    client,
    'workspace',
    'actor',
    false,
    reportParams.parse(query)
  );
  return { rpc, result };
}
describe('everyday reports', () => {
  it('fails closed for invalid dates, cursors and flags', () => {
    for (const patch of [
      { startDate: '2026-02-29' },
      { beforeId: '10000000-0000-4000-a000-000000000001' },
      { includeOneOff: '1' },
      { reportCurrency: 'usd' },
    ])
      expect(reportParams.safeParse({ ...query, ...patch }).success).toBe(
        false
      );
  });
  it('binds actor, scope and workspace and falls back only for an absent report function', async () => {
    const { rpc, result } = load(null, {
      code: 'PGRST202',
      message: 'Missing private.get_finance_overview_report_v2',
    });
    await expect(result).resolves.toBeNull();
    expect(rpc).toHaveBeenCalledWith(
      'get_finance_overview_report_v2',
      expect.objectContaining({
        _actor_id: 'actor',
        _ws_id: 'workspace',
        _include_one_off: false,
        _include_confidential: false,
        _currency: 'VND',
      })
    );
    await expect(
      load(null, { code: '42501', message: 'get_finance_overview_report_v2' })
        .result
    ).rejects.toThrow();
    await expect(
      load(null, { code: '42883', message: 'dependency missing' }).result
    ).rejects.toThrow();
    await expect(load({}).result).rejects.toThrow();
  });
  it('accepts an empty period and rejects scope mismatches', async () => {
    const totals = { total_income: 0, total_expense: 0, net_total: 0 };
    const data = {
      currency: 'VND',
      currencies: ['VND'],
      included: false,
      count: 0,
      current: {
        ...totals,
        data: [{ period: query.startDate, total_income: 0, total_expense: 0 }],
      },
      prior: totals,
      oneOff: { ...totals, visible_count: 0, count: 0 },
      transfers: { count: 0, amount: 0 },
      categories: [],
      recent: [],
      capital: [],
    };
    await expect(load(data).result).resolves.toEqual(data);
    await expect(load({ ...data, included: true }).result).rejects.toThrow();
    for (const patch of [
      { currency: 'USD', currencies: ['USD', 'VND'] },
      { current: { ...data.current, data: [] } },
      {
        current: {
          ...data.current,
          data: [...data.current.data, ...data.current.data],
        },
      },
    ])
      await expect(load({ ...data, ...patch }).result).rejects.toThrow();
    const loss = {
      ...data,
      currencies: ['USD', 'VND'],
      current: { ...data.current, total_expense: 9, net_total: -9 },
    };
    await expect(load(loss).result).resolves.toEqual(loss);
  });
});
