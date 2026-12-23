import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MiraToolContext } from '../mira-tools';
import { executeGetSpendingSummary } from './finance-summary';

const wallets = [
  { balance: 100, currency: 'USD', id: 'usd', name: 'Dollars' },
  { balance: 5_000_000, currency: 'VND', id: 'vnd', name: 'Cash' },
];
const totals = {
  has_redacted_amounts: true,
  net_total: -150,
  total_expense: -250,
  total_income: 100,
  total_transactions: 3,
};

const stats = vi.fn();
const currency = vi.fn();
const rows = vi.fn();
const ctx = {
  adminSupabase: { schema: () => ({ rpc: currency }) },
  authorizeWorkspaceTools: async () => true,
  supabase: {
    rpc: stats,
    schema: () => ({ from: () => ({ select: () => ({ eq: rows }) }) }),
  },
  userId: 'user',
  wsId: 'ws',
} as unknown as MiraToolContext;

describe('get_spending_summary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rows.mockResolvedValue({ data: wallets });
    stats.mockResolvedValue({ data: [totals], error: null });
    currency.mockResolvedValue({ data: 'USD', error: null });
  });

  it('answers with the totals of the Finance pages and names their currency', async () => {
    await expect(
      executeGetSpendingSummary({ days: 7 }, ctx)
    ).resolves.toMatchObject({
      currency: 'USD',
      isEstimate: true,
      net: -150,
      totalExpenses: 250,
      totalIncome: 100,
    });
    expect(stats).toHaveBeenCalledWith('get_transaction_stats', {
      p_start_date: expect.any(String),
      p_user_id: 'user',
      p_ws_id: 'ws',
    });
  });

  it('gives no total while several currencies cannot be converted', async () => {
    currency.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    await expect(executeGetSpendingSummary({}, ctx)).resolves.toEqual({
      error: expect.stringContaining('one currency'),
    });

    rows.mockResolvedValue({ data: wallets.slice(1) });
    await expect(executeGetSpendingSummary({}, ctx)).resolves.toMatchObject({
      currency: 'VND',
      totalExpenses: 250,
    });
  });

  it('reports a failure instead of zero', async () => {
    stats.mockResolvedValue({ data: null, error: { message: 'timeout' } });
    await expect(executeGetSpendingSummary({}, ctx)).resolves.toEqual({
      error: 'timeout',
    });
  });
});
