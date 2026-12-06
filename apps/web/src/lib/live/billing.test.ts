import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: unknown[]) => mocks.createAdminClient(...args),
}));

import {
  abortLiveBillingSession,
  beginLiveBillingSession,
  type LiveBillingError,
  markLiveTokenIssued,
  settleLiveBillingSession,
} from './billing';

const usage = {
  inputAudioTokens: 10,
  inputImageTokens: 0,
  inputTextTokens: 20,
  inputVideoTokens: 0,
  outputAudioTokens: 30,
  outputTextTokens: 40,
  searchQueries: 1,
  thinkingTokens: 5,
};

describe('Live billing service', () => {
  const rpc = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createAdminClient.mockResolvedValue({
      schema: vi.fn(() => ({ rpc })),
    });
  });

  it('creates the allowance, reservation, and billing session atomically', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          live_session_id: 'live-1',
          reservation_id: 'reservation-1',
          reserved_credits: '2000',
          success: true,
        },
      ],
      error: null,
    });

    await expect(
      beginLiveBillingSession({
        accessWsId: 'access-1',
        billingWsId: 'billing-1',
        expiresAt: '2026-08-03T12:05:00.000Z',
        model: 'gemini-3.1-flash-live-preview',
        userId: 'user-1',
      })
    ).resolves.toEqual({
      liveSessionId: 'live-1',
      reservationId: 'reservation-1',
      reservedCredits: 2_000,
    });
    expect(rpc).toHaveBeenCalledWith('begin_ai_live_session', {
      p_access_ws_id: 'access-1',
      p_billing_ws_id: 'billing-1',
      p_expires_at: '2026-08-03T12:05:00.000Z',
      p_model_id: 'gemini-3.1-flash-live-preview',
      p_user_id: 'user-1',
    });
  });

  it('requires at least 500 available credits', async () => {
    rpc.mockResolvedValue({
      data: [{ error_code: 'INSUFFICIENT_CREDITS', success: false }],
      error: null,
    });

    await expect(
      beginLiveBillingSession({
        accessWsId: 'access-1',
        billingWsId: 'billing-1',
        expiresAt: '2026-08-03T12:05:00.000Z',
        model: 'gemini-3.1-flash-live-preview',
        userId: 'user-1',
      })
    ).rejects.toMatchObject({
      code: 'INSUFFICIENT_CREDITS',
      status: 402,
    } satisfies Partial<LiveBillingError>);
  });

  it('passes cumulative usage and sequence to the atomic settlement RPC', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          billed_credits: '125.5',
          closed: false,
          provider_cost_usd: '0.01255',
          remaining_reserved_credits: '1874.5',
          success: true,
        },
      ],
      error: null,
    });

    await expect(
      settleLiveBillingSession({
        close: false,
        liveSessionId: 'live-1',
        sequence: 3,
        usage,
        userId: 'user-1',
      })
    ).resolves.toEqual({
      billedCredits: 125.5,
      closed: false,
      providerCostUsd: 0.01255,
      remainingReservedCredits: 1874.5,
    });
    expect(rpc).toHaveBeenCalledWith('settle_ai_live_session', {
      p_close: false,
      p_live_session_id: 'live-1',
      p_sequence: 3,
      p_usage: usage,
      p_user_id: 'user-1',
    });
  });

  describe('server abort after a failed mint', () => {
    it('releases the hold through the abort function and sends no client usage', async () => {
      rpc.mockResolvedValue({
        data: [{ billed_credits: 0, closed: true, success: true }],
        error: null,
      });

      await expect(
        abortLiveBillingSession({ liveSessionId: 'live-1', userId: 'user-1' })
      ).resolves.toEqual({
        billedCredits: 0,
        closed: true,
        providerCostUsd: 0,
        remainingReservedCredits: 0,
      });
      expect(rpc).toHaveBeenCalledExactlyOnceWith('abort_ai_live_session', {
        p_live_session_id: 'live-1',
        p_user_id: 'user-1',
      });
    });

    it('is refused once a token was issued and never falls back to a free close', async () => {
      rpc.mockResolvedValue({
        data: [{ error_code: 'TOKEN_ISSUED', success: false }],
        error: null,
      });

      await expect(
        abortLiveBillingSession({ liveSessionId: 'live-1', userId: 'user-1' })
      ).rejects.toMatchObject({ code: 'TOKEN_ISSUED', status: 409 });
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(rpc).not.toHaveBeenCalledWith(
        'settle_ai_live_session',
        expect.anything()
      );
    });

    it('does not treat a database error as a released hold', async () => {
      rpc.mockResolvedValue({ data: null, error: { code: '57014' } });

      await expect(
        abortLiveBillingSession({ liveSessionId: 'live-1', userId: 'user-1' })
      ).rejects.toMatchObject({ code: 'LIVE_ABORT_FAILED' });
      expect(rpc).toHaveBeenCalledTimes(1);
    });

    it('uses the zero-usage close only when the abort function does not exist yet', async () => {
      rpc
        .mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } })
        .mockResolvedValueOnce({
          data: [{ billed_credits: 0, closed: true, success: true }],
          error: null,
        });

      await expect(
        abortLiveBillingSession({ liveSessionId: 'live-1', userId: 'user-1' })
      ).resolves.toMatchObject({ closed: true });
      expect(rpc).toHaveBeenNthCalledWith(2, 'settle_ai_live_session', {
        p_close: true,
        p_live_session_id: 'live-1',
        p_sequence: 0,
        p_usage: expect.objectContaining({ inputAudioTokens: 0 }),
        p_user_id: 'user-1',
      });
    });
  });

  describe('token issuance record', () => {
    it('records the session and user through the mark function', async () => {
      rpc.mockResolvedValue({ data: true, error: null });

      await expect(
        markLiveTokenIssued({ liveSessionId: 'live-1', userId: 'user-1' })
      ).resolves.toBeUndefined();
      expect(rpc).toHaveBeenCalledExactlyOnceWith('mark_ai_live_token_issued', {
        p_live_session_id: 'live-1',
        p_user_id: 'user-1',
      });
    });

    it('fails when the record was not written, so the token is not handed out', async () => {
      rpc.mockResolvedValue({ data: false, error: null });
      await expect(
        markLiveTokenIssued({ liveSessionId: 'live-1', userId: 'user-1' })
      ).rejects.toMatchObject({ code: 'LIVE_TOKEN_MARK_FAILED' });

      rpc.mockResolvedValue({ data: null, error: { code: '57014' } });
      await expect(
        markLiveTokenIssued({ liveSessionId: 'live-1', userId: 'user-1' })
      ).rejects.toMatchObject({ code: 'LIVE_TOKEN_MARK_FAILED' });
    });

    it('tolerates a schema that does not have the mark function yet', async () => {
      rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
      await expect(
        markLiveTokenIssued({ liveSessionId: 'live-1', userId: 'user-1' })
      ).resolves.toBeUndefined();
    });
  });
});
