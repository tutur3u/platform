import type { SupabaseClient } from '@tuturuuu/supabase';
import { describe, expect, it, vi } from 'vitest';
import {
  readDailyCapacitySnapshot,
  verifyDailyCapacityWithActiveHolds,
} from '../daily-capacity';

function createDailyCapacityMock({
  txRows = [],
  holdRows = [],
}: {
  txRows?: Array<{ amount: unknown }>;
  holdRows?: Array<{ amount: unknown }>;
}) {
  const balanceFilters: Array<[string, string, unknown]> = [];
  const mkTable = (table: string) => {
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: (col: string, val: unknown) => {
        if (table === 'workspace_ai_credit_balances') {
          balanceFilters.push(['eq', col, val]);
        }
        return chain;
      },
      is: (col: string, val: unknown) => {
        if (table === 'workspace_ai_credit_balances') {
          balanceFilters.push(['is', col, val]);
        }
        return chain;
      },
      gt: () => chain,
      gte: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({
        data: { id: 'bal-synthetic-1' },
        error: null,
      }),
      range: async () => ({
        data: table === 'ai_credit_transactions' ? txRows : holdRows,
        count:
          table === 'ai_credit_transactions' ? txRows.length : holdRows.length,
        error: null,
      }),
    };
    return chain;
  };
  return {
    balanceFilters,
    sbAdmin: {
      from: vi.fn(mkTable),
      schema: vi.fn(() => ({ from: vi.fn(mkTable) })),
    } as unknown as SupabaseClient,
  };
}

describe('daily-capacity fail-closed invariants', () => {
  it('returns CREDIT_CHECK_FAILED when a corrupt non-numeric transaction amount would poison the daily sum with NaN', async () => {
    const { sbAdmin } = createDailyCapacityMock({
      txRows: [{ amount: -1000 }, { amount: 'corrupt' }],
    });

    const snapshot = await readDailyCapacitySnapshot(sbAdmin, {
      wsId: 'ws-synthetic-1',
      tier: 'PRO',
    });
    expect(snapshot).toBeNull();

    const verdict = await verifyDailyCapacityWithActiveHolds({
      sbAdmin,
      wsId: 'ws-synthetic-1',
      tier: 'PRO',
      dailyLimit: 50,
      maxRequestsPerDay: 100,
    });
    expect(verdict).toBe('CREDIT_CHECK_FAILED');

    const blankAmount = createDailyCapacityMock({
      txRows: [{ amount: -10 }, { amount: '' }],
    });
    await expect(
      readDailyCapacitySnapshot(blankAmount.sbAdmin, {
        wsId: 'ws-synthetic-1',
        tier: 'PRO',
      })
    ).resolves.toBeNull();
  });

  it('returns CREDIT_CHECK_FAILED when an active reservation amount is non-finite or when limit arguments are NaN', async () => {
    const corruptHold = createDailyCapacityMock({
      holdRows: [{ amount: 10 }, { amount: 'not-a-number' }],
    });
    await expect(
      verifyDailyCapacityWithActiveHolds({
        sbAdmin: corruptHold.sbAdmin,
        wsId: 'ws-synthetic-1',
        tier: 'PRO',
        dailyLimit: 50,
        maxRequestsPerDay: 100,
      })
    ).resolves.toBe('CREDIT_CHECK_FAILED');

    const clean = createDailyCapacityMock({ txRows: [{ amount: -10 }] });
    await expect(
      verifyDailyCapacityWithActiveHolds({
        sbAdmin: clean.sbAdmin,
        wsId: 'ws-synthetic-1',
        tier: 'PRO',
        additionalUnreservedCredits: Number.NaN,
        dailyLimit: 50,
        maxRequestsPerDay: 100,
      })
    ).resolves.toBe('CREDIT_CHECK_FAILED');
  });

  it('routes blank, lowercase, or unknown tiers fail-closed to the FREE personal balance', async () => {
    for (const rawTier of ['', 'free', 'UNKNOWN_TIER', undefined]) {
      const { sbAdmin, balanceFilters } = createDailyCapacityMock({});
      await readDailyCapacitySnapshot(sbAdmin, {
        wsId: 'ws-synthetic-1',
        userId: 'user-synthetic-1',
        tier: rawTier,
      });

      expect(balanceFilters).toContainEqual(['is', 'ws_id', null]);
      expect(balanceFilters).toContainEqual([
        'eq',
        'user_id',
        'user-synthetic-1',
      ]);
    }
  });
});
