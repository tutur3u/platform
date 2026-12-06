import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cap: vi.fn(),
  check: vi.fn(),
  planPolicy: vi.fn(),
  prices: vi.fn(),
  reserve: vi.fn(),
}));

vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: mocks.check,
}));

vi.mock('@tuturuuu/ai/credits/cap-output-tokens', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@tuturuuu/ai/credits/cap-output-tokens')
    >();
  return {
    ...actual,
    capMaxOutputTokensByCredits: mocks.cap,
    readModelTokenPrices: mocks.prices,
    readPlanBudgetPolicy: mocks.planPolicy,
  };
});

vi.mock('@tuturuuu/ai/credits/reservations', () => ({
  releaseFixedAiCreditReservation: vi.fn(),
  reserveFixedAiCredits: mocks.reserve,
}));

import { performCreditPreflight } from './route-credits';

describe('performCreditPreflight daily snapshot fail-closed boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prices.mockResolvedValue({
      inputPricePerToken: 0.000001,
      outputPricePerToken: 0.00002,
      searchPrice: 0,
    });
    mocks.planPolicy.mockResolvedValue({
      markupMultiplier: 1.0,
      dailyLimit: 50,
      maxRequestsPerDay: 5,
    });
    mocks.cap.mockResolvedValue(200);
    mocks.reserve.mockResolvedValue({
      success: true,
      reservationId: 'res-synthetic-1',
      remainingCredits: 90,
      errorCode: null,
    });
  });

  it('fails closed with 503 CREDIT_CHECK_FAILED when daily limits exist and the daily capacity snapshot is null', async () => {
    const sbAdminNullSnapshot = {
      from: (table: string) => ({
        select: () => ({
          gt: () => ({
            order: () => ({
              limit: () => ({
                is: () => ({
                  eq: () => ({
                    maybeSingle: async () =>
                      table === 'workspace_ai_credit_balances'
                        ? {
                            data: null,
                            error: { message: 'balance query failed' },
                          }
                        : { data: null, error: null },
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
      schema: () => ({
        from: () => ({
          select: () => ({}),
        }),
      }),
    } as unknown as Parameters<typeof performCreditPreflight>[0]['sbAdmin'];

    mocks.check.mockResolvedValue({
      allowed: true,
      remainingCredits: 100,
      maxOutputTokens: 4096,
      tier: 'FREE',
    });

    for (const reserveCredits of [false, true]) {
      const result = await performCreditPreflight({
        wsId: 'ws-synthetic-1',
        model: 'google/gemini-2.5-flash',
        userId: 'user-synthetic-1',
        sbAdmin: sbAdminNullSnapshot,
        reserveCredits,
      });

      expect('error' in result).toBe(true);
      if ('error' in result) {
        expect(result.error.status).toBe(503);
        await expect(result.error.json()).resolves.toEqual({
          code: 'CREDIT_CHECK_FAILED',
          error: 'AI request budget could not be verified',
        });
      }
    }
    expect(mocks.reserve).not.toHaveBeenCalled();

    // Also fail closed when allowance lookup yields nullish even if price lookup fails.
    mocks.check.mockResolvedValueOnce(null as never);
    mocks.prices.mockRejectedValueOnce(new Error('price metadata unavailable'));
    const nullAllowance = await performCreditPreflight({
      wsId: 'ws-synthetic-1',
      model: 'google/gemini-2.5-flash',
      userId: 'user-synthetic-1',
      sbAdmin: sbAdminNullSnapshot,
      reserveCredits: false,
    });
    expect('error' in nullAllowance).toBe(true);
    if ('error' in nullAllowance) {
      expect(nullAllowance.error.status).toBe(503);
      await expect(nullAllowance.error.json()).resolves.toEqual({
        code: 'CREDIT_CHECK_FAILED',
        error: 'AI request budget could not be verified',
      });
    }
  });

  it('treats blank, lowercase, or unknown tiers as FREE and never grants paid PAYG fallback', async () => {
    const rpcSpy = vi.fn(async (fn: string) =>
      fn === '_get_active_payg_credits'
        ? { data: 2000, error: null }
        : { data: null, error: null }
    );
    const sbAdminPayg = {
      rpc: rpcSpy,
    } as unknown as Parameters<typeof performCreditPreflight>[0]['sbAdmin'];

    mocks.planPolicy.mockResolvedValue({
      markupMultiplier: 1.0,
      dailyLimit: null,
      maxRequestsPerDay: null,
    });
    mocks.reserve.mockResolvedValue({
      success: false,
      reservationId: null,
      remainingCredits: 0,
      errorCode: 'INSUFFICIENT_CREDITS',
    });

    for (const rawTier of ['', 'free', 'UNKNOWN_TIER']) {
      mocks.check.mockResolvedValueOnce({
        allowed: true,
        remainingCredits: 2000,
        maxOutputTokens: 4096,
        tier: rawTier,
      });

      const result = await performCreditPreflight({
        wsId: 'ws-synthetic-1',
        model: 'google/gemini-2.5-flash',
        userId: 'user-synthetic-1',
        sbAdmin: sbAdminPayg,
        reserveCredits: true,
      });

      expect('error' in result).toBe(true);
      if ('error' in result) {
        expect(result.error.status).toBe(403);
      }
    }
    expect(rpcSpy).not.toHaveBeenCalled();
  });
});
