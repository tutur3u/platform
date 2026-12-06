import type { SupabaseClient } from '@tuturuuu/supabase';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  commitReservation: vi.fn(),
  deduct: vi.fn(),
  recordUnbilled: vi.fn(),
  releaseReservation: vi.fn(),
  settleReservation: vi.fn(),
}));

vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  deductAiCredits: mocks.deduct,
  recordUnbilledAiCharge: mocks.recordUnbilled,
}));

vi.mock('@tuturuuu/ai/credits/reservations', () => ({
  commitFixedAiCreditReservation: mocks.commitReservation,
  releaseFixedAiCreditReservation: mocks.releaseReservation,
  settleMeteredAiCreditReservation: mocks.settleReservation,
}));

import { settleOrReleaseChatCreditReservation } from './route-credits-settlement';

describe('settleOrReleaseChatCreditReservation idempotency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.settleReservation.mockResolvedValue({
      success: true,
      creditsDeducted: 2,
      remainingCredits: 98,
      errorCode: null,
    });
    mocks.deduct.mockResolvedValue({
      success: true,
      creditsDeducted: 1,
      remainingCredits: 97,
      errorCode: null,
    });
    mocks.releaseReservation.mockResolvedValue({
      success: true,
      remainingCredits: 100,
      errorCode: null,
    });
  });

  it('prevents double search charges when settlement is replayed sequentially for the same reservation', async () => {
    const params = {
      sbAdmin: {} as SupabaseClient,
      reservationId: 'res-synthetic-dup-seq',
      wsId: 'ws-synthetic-1',
      userId: 'user-synthetic-1',
      modelId: 'google/gemini-2.5-flash',
      inputTokens: 100,
      outputTokens: 50,
      reasoningTokens: 0,
      searchCount: 1,
    };

    await settleOrReleaseChatCreditReservation(params);
    await settleOrReleaseChatCreditReservation(params);

    expect(mocks.deduct).toHaveBeenCalledTimes(1);
    expect(mocks.deduct).toHaveBeenCalledWith(
      expect.objectContaining({
        searchCount: 1,
        metadata: expect.objectContaining({
          idempotencyKey: 'reservation:res-synthetic-dup-seq',
          reservationId: 'res-synthetic-dup-seq',
        }),
      })
    );
  });

  it('prevents double search charges when settlement is replayed concurrently for the same reservation', async () => {
    const params = {
      sbAdmin: {} as SupabaseClient,
      reservationId: 'res-synthetic-dup-concurrent',
      wsId: 'ws-synthetic-1',
      userId: 'user-synthetic-1',
      modelId: 'google/gemini-2.5-flash',
      inputTokens: 100,
      outputTokens: 50,
      reasoningTokens: 0,
      searchCount: 1,
    };

    await Promise.all([
      settleOrReleaseChatCreditReservation(params),
      settleOrReleaseChatCreditReservation(params),
    ]);

    expect(mocks.deduct).toHaveBeenCalledTimes(1);
  });

  it('still settles distinct reservations independently', async () => {
    const base = {
      sbAdmin: {} as SupabaseClient,
      wsId: 'ws-synthetic-1',
      userId: 'user-synthetic-1',
      modelId: 'google/gemini-2.5-flash',
      inputTokens: 100,
      outputTokens: 50,
      reasoningTokens: 0,
      searchCount: 1,
    };

    await settleOrReleaseChatCreditReservation({
      ...base,
      reservationId: 'res-synthetic-distinct-1',
    });
    await settleOrReleaseChatCreditReservation({
      ...base,
      reservationId: 'res-synthetic-distinct-2',
    });

    expect(mocks.settleReservation).toHaveBeenCalledTimes(2);
    expect(mocks.deduct).toHaveBeenCalledTimes(2);
  });
});
