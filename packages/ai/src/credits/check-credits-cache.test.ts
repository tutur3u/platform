import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  decrementAiCreditChargeInFlight: vi.fn(),
  hasAiCreditChargeInFlight: vi.fn(),
  incrementAiCreditChargeInFlight: vi.fn(),
  invalidateAiCreditSnapshot: vi.fn(),
  isAiCreditSnapshotUsable: vi.fn(),
  readAiCreditSnapshot: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: Parameters<typeof mocks.createAdminClient>) =>
    mocks.createAdminClient(...args),
}));

vi.mock('@tuturuuu/utils/ai-temp-auth', () => ({
  decrementAiCreditChargeInFlight: (
    ...args: Parameters<typeof mocks.decrementAiCreditChargeInFlight>
  ) => mocks.decrementAiCreditChargeInFlight(...args),
  hasAiCreditChargeInFlight: (
    ...args: Parameters<typeof mocks.hasAiCreditChargeInFlight>
  ) => mocks.hasAiCreditChargeInFlight(...args),
  incrementAiCreditChargeInFlight: (
    ...args: Parameters<typeof mocks.incrementAiCreditChargeInFlight>
  ) => mocks.incrementAiCreditChargeInFlight(...args),
  invalidateAiCreditSnapshot: (
    ...args: Parameters<typeof mocks.invalidateAiCreditSnapshot>
  ) => mocks.invalidateAiCreditSnapshot(...args),
  isAiCreditSnapshotUsable: (
    ...args: Parameters<typeof mocks.isAiCreditSnapshotUsable>
  ) => mocks.isAiCreditSnapshotUsable(...args),
  readAiCreditSnapshot: (
    ...args: Parameters<typeof mocks.readAiCreditSnapshot>
  ) => mocks.readAiCreditSnapshot(...args),
}));

import {
  checkAiCredits,
  deductAiCredits,
  recordUnbilledAiCharge,
} from './check-credits';
import {
  commitFixedAiCreditReservation,
  reserveFixedAiCredits,
} from './reservations';

describe('AI credit Redis snapshot cache', () => {
  it.each([0, 8, 20])(
    'prices total output once with %i reasoning tokens',
    async (reasoningTokens) => {
      mocks.createAdminClient.mockResolvedValue({ rpc: mocks.rpc });
      mocks.rpc.mockResolvedValue({ data: [{ success: true }], error: null });
      await deductAiCredits({
        wsId: 'workspace-1',
        modelId: 'google/gemini-2.5-flash',
        inputTokens: 100,
        outputTokens: 20,
        reasoningTokens,
        feature: 'generate',
      });
      expect(mocks.rpc).toHaveBeenCalledWith(
        'deduct_ai_credits',
        expect.objectContaining({
          p_input_tokens: 100,
          p_output_tokens: 20 - reasoningTokens,
          p_reasoning_tokens: reasoningTokens,
        })
      );
    }
  );
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createAdminClient.mockResolvedValue({ rpc: mocks.rpc });
    mocks.isAiCreditSnapshotUsable.mockReturnValue(false);
    mocks.hasAiCreditChargeInFlight.mockResolvedValue(false);
    mocks.incrementAiCreditChargeInFlight.mockResolvedValue(true);
    mocks.decrementAiCreditChargeInFlight.mockResolvedValue(true);
    mocks.readAiCreditSnapshot.mockResolvedValue(null);
    mocks.invalidateAiCreditSnapshot.mockResolvedValue(true);
    mocks.rpc.mockResolvedValue({
      data: [
        {
          allowed: true,
          remaining_credits: 1000,
          tier: 'PRO',
          max_output_tokens: 4096,
          error_code: null,
          error_message: null,
        },
      ],
      error: null,
    });
  });

  it('denies malformed, unbounded or non-positive allowance responses', async () => {
    for (const row of [
      { remaining_credits: 100 },
      { allowed: true, remaining_credits: 'Infinity' },
      { allowed: true, remaining_credits: true },
      { allowed: true, remaining_credits: [100] },
      { allowed: true, remaining_credits: null },
      { allowed: true, remaining_credits: -1 },
      { allowed: true, remaining_credits: 0 },
    ]) {
      mocks.rpc.mockResolvedValue({ data: [row], error: null });
      expect((await checkAiCredits('workspace', 'model', 'chat')).allowed).toBe(
        false
      );
    }
  });

  it('normalizes blank, lowercase, or unknown RPC tiers fail-closed to FREE', async () => {
    for (const badTier of ['', '   ', 'free', 'pro', 'UNKNOWN_TIER', null]) {
      mocks.rpc.mockResolvedValueOnce({
        data: [
          {
            allowed: true,
            remaining_credits: 100,
            tier: badTier,
            max_output_tokens: 4096,
            error_code: null,
            error_message: null,
          },
        ],
        error: null,
      });

      const result = await checkAiCredits(
        'ws-synthetic-1',
        'gemini-2.5-flash',
        'chat'
      );
      expect(result.tier).toBe('FREE');
    }

    for (const validTier of [
      'FREE',
      'PLUS',
      'PRO',
      'MAX',
      'ULTRA',
      'ENTERPRISE',
    ]) {
      mocks.rpc.mockResolvedValueOnce({
        data: [
          {
            allowed: true,
            remaining_credits: 100,
            tier: validTier,
            max_output_tokens: 4096,
            error_code: null,
            error_message: null,
          },
        ],
        error: null,
      });

      const result = await checkAiCredits(
        'ws-synthetic-1',
        'gemini-2.5-flash',
        'chat'
      );
      expect(result.tier).toBe(validTier);
    }
  });

  it('does not authorize AI requests from Redis status snapshots', async () => {
    mocks.readAiCreditSnapshot.mockResolvedValue({
      remainingCredits: 250,
      maxOutputTokens: 2048,
      tier: 'PRO',
      allowedModels: ['gemini-lite'],
      allowedFeatures: ['chat'],
      dailyLimit: null,
      updatedAt: Date.now(),
    });
    mocks.isAiCreditSnapshotUsable.mockReturnValue(true);

    const result = await checkAiCredits('workspace-1', 'gemini-lite', 'chat', {
      userId: 'user-1',
    });

    expect(result).toEqual({
      allowed: true,
      remainingCredits: 1000,
      tier: 'PRO',
      maxOutputTokens: 4096,
      errorCode: null,
      errorMessage: null,
    });
    expect(mocks.createAdminClient).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'check_ai_credit_allowance',
      expect.objectContaining({
        p_ws_id: 'workspace-1',
        p_user_id: 'user-1',
      })
    );
    expect(mocks.readAiCreditSnapshot).not.toHaveBeenCalled();
    expect(mocks.hasAiCreditChargeInFlight).not.toHaveBeenCalled();
    expect(mocks.isAiCreditSnapshotUsable).not.toHaveBeenCalled();
  });

  it('invalidates the snapshot after a successful token deduction', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          success: true,
          credits_deducted: 12,
          remaining_credits: 988,
          error_code: null,
        },
      ],
      error: null,
    });

    const result = await deductAiCredits({
      wsId: 'workspace-1',
      userId: 'user-1',
      modelId: 'gemini-lite',
      inputTokens: 100,
      outputTokens: 20,
      feature: 'chat',
    });

    expect(result.success).toBe(true);
    // Settlement runs after the response stream, outside the request scope.
    expect(mocks.createAdminClient).toHaveBeenCalledWith({ noCookie: true });
    expect(mocks.incrementAiCreditChargeInFlight).toHaveBeenCalledWith({
      wsId: 'workspace-1',
      userId: 'user-1',
    });
    expect(mocks.decrementAiCreditChargeInFlight).toHaveBeenCalledWith({
      wsId: 'workspace-1',
      userId: 'user-1',
    });
    expect(mocks.invalidateAiCreditSnapshot).toHaveBeenCalledWith({
      wsId: 'workspace-1',
      userId: 'user-1',
    });
  });

  it('invalidates the snapshot after a fixed-cost reservation commit', async () => {
    mocks.rpc.mockResolvedValue({
      data: [
        {
          success: true,
          credits_deducted: 1,
          remaining_credits: 999,
          error_code: null,
        },
      ],
      error: null,
    });

    const result = await commitFixedAiCreditReservation('reservation-1', {
      wsId: 'workspace-1',
      userId: 'user-1',
      tool: 'image',
    });

    expect(result.success).toBe(true);
    // Settlement runs after the response stream, outside the request scope.
    expect(mocks.createAdminClient).toHaveBeenCalledWith({ noCookie: true });
    expect(mocks.incrementAiCreditChargeInFlight).toHaveBeenCalledWith({
      wsId: 'workspace-1',
      userId: 'user-1',
    });
    expect(mocks.decrementAiCreditChargeInFlight).toHaveBeenCalledWith({
      wsId: 'workspace-1',
      userId: 'user-1',
    });
    expect(mocks.invalidateAiCreditSnapshot).toHaveBeenCalledWith({
      wsId: 'workspace-1',
      userId: 'user-1',
    });
  });

  it('returns a structured reservation failure when the reserve RPC rejects', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    mocks.rpc.mockRejectedValue(new Error('RPC unavailable'));

    const result = await reserveFixedAiCredits({
      wsId: 'workspace-1',
      userId: 'user-1',
      amount: 2,
      modelId: 'gemini-lite',
      feature: 'image_generation',
    });

    expect(result).toEqual({
      success: false,
      reservationId: null,
      remainingCredits: 0,
      errorCode: 'RESERVATION_FAILED',
    });
    expect(mocks.decrementAiCreditChargeInFlight).toHaveBeenCalledWith({
      wsId: 'workspace-1',
      userId: 'user-1',
    });

    consoleErrorSpy.mockRestore();
  });

  it('returns a structured commit failure when the commit RPC rejects', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    mocks.rpc.mockRejectedValue(new Error('RPC unavailable'));

    const result = await commitFixedAiCreditReservation('reservation-1', {
      wsId: 'workspace-1',
      userId: 'user-1',
      tool: 'image',
    });

    expect(result).toEqual({
      success: false,
      creditsDeducted: 0,
      remainingCredits: 0,
      errorCode: 'COMMIT_FAILED',
    });
    expect(mocks.decrementAiCreditChargeInFlight).toHaveBeenCalledWith({
      wsId: 'workspace-1',
      userId: 'user-1',
    });

    consoleErrorSpy.mockRestore();
  });

  it('records an unbilled chat charge with the settlement pricing', async () => {
    mocks.createAdminClient.mockResolvedValue({ rpc: mocks.rpc });
    mocks.rpc.mockResolvedValue({ data: true, error: null });

    await expect(
      recordUnbilledAiCharge({
        wsId: 'workspace-1',
        userId: 'user-1',
        modelId: 'gemini-lite',
        inputTokens: 100,
        outputTokens: 20,
        reasoningTokens: 8,
        searchCount: 2,
        feature: 'chat',
        chatMessageId: 'message-1',
        errorCode: 'INSUFFICIENT_CREDITS',
      })
    ).resolves.toBe(true);
    expect(mocks.createAdminClient).toHaveBeenCalledWith({ noCookie: true });
    expect(mocks.rpc).toHaveBeenCalledWith(
      'record_unbilled_ai_charge',
      expect.objectContaining({
        p_chat_message_id: 'message-1',
        p_ws_id: 'workspace-1',
        p_user_id: 'user-1',
        p_feature: 'chat',
        p_input_tokens: 100,
        // The ledger prices reasoning separately from visible output.
        p_output_tokens: 12,
        p_reasoning_tokens: 8,
        p_search_count: 2,
        p_error_code: 'INSUFFICIENT_CREDITS',
      })
    );
  });

  it('never throws and skips charges it cannot settle', async () => {
    const charge = {
      modelId: 'gemini-lite',
      inputTokens: 1,
      outputTokens: 1,
      feature: 'chat' as const,
    };
    await expect(
      recordUnbilledAiCharge({ ...charge, chatMessageId: 'message-1' })
    ).resolves.toBe(false);
    await expect(
      recordUnbilledAiCharge({ ...charge, wsId: 'workspace-1' })
    ).resolves.toBe(false);
    await expect(
      recordUnbilledAiCharge({
        ...charge,
        wsId: 'workspace-1',
        chatMessageId: 'message-1',
      })
    ).resolves.toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();

    mocks.createAdminClient.mockRejectedValueOnce(new Error('unavailable'));
    await expect(
      recordUnbilledAiCharge({
        ...charge,
        wsId: 'workspace-1',
        userId: 'user-1',
        chatMessageId: 'message-1',
      })
    ).resolves.toBe(false);

    mocks.createAdminClient.mockResolvedValue({ rpc: mocks.rpc });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    await expect(
      recordUnbilledAiCharge({
        ...charge,
        wsId: 'workspace-1',
        userId: 'user-1',
        chatMessageId: 'message-1',
      })
    ).resolves.toBe(false);
  });
});
