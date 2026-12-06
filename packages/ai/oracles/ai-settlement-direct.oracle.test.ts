/**
 * This oracle owns direct reservation settlement, fallback commits, and
 * post-settlement search deductions in
 * `packages/ai/src/chat/google/route-credits-settlement.ts#settleOrReleaseChatCreditReservation`.
 *
 * Law: Zero-usage calls release holds without charging; token usage settles
 * the reservation; expired holds fall back to direct deduction + unbilled
 * retry on failure/throw; unexpected settlement errors commit the hold and
 * enqueue unbilled retries only on unambiguous uncommitted codes (never on
 * ambiguous `COMMIT_FAILED`); search-only or post-settlement search usage
 * deducts search credits and enqueues unbilled retry on failure/throw.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { SupabaseClient } from '@tuturuuu/supabase';
import * as fc from 'fast-check';
import { vi } from 'vitest';

let directSettlementSeq = 0;

const {
  mockDeductAiCredits,
  mockRecordUnbilled,
  mockSettleMetered,
  mockCommitFixed,
  mockReleaseFixed,
} = vi.hoisted(() => ({
  mockDeductAiCredits: vi.fn(),
  mockRecordUnbilled: vi.fn(),
  mockSettleMetered: vi.fn(),
  mockCommitFixed: vi.fn(),
  mockReleaseFixed: vi.fn(),
}));

vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  deductAiCredits: mockDeductAiCredits,
  recordUnbilledAiCharge: mockRecordUnbilled,
}));

vi.mock('@tuturuuu/ai/credits/reservations', () => ({
  settleMeteredAiCreditReservation: mockSettleMetered,
  commitFixedAiCreditReservation: mockCommitFixed,
  releaseFixedAiCreditReservation: mockReleaseFixed,
}));

import { settleOrReleaseChatCreditReservation } from '../src/chat/google/route-credits-settlement';

type DirectKind =
  | 'zero-usage-releases'
  | 'search-only-releases-and-deducts-search'
  | 'tokens-and-search-success'
  | 'tokens-and-search-fails-queues-unbilled'
  | 'tokens-and-search-throws-logs-and-queues-unbilled'
  | 'expired-hold-direct-deduct-success-with-search'
  | 'expired-hold-direct-deduct-fails-queues-unbilled'
  | 'expired-hold-direct-deduct-throws-logs-and-queues'
  | 'ambiguous-commit-failed-no-unbilled-retry'
  | 'unambiguous-commit-expired-with-search-queues-unbilled';

const DIRECT_KINDS: DirectKind[] = [
  'zero-usage-releases',
  'search-only-releases-and-deducts-search',
  'tokens-and-search-success',
  'tokens-and-search-fails-queues-unbilled',
  'tokens-and-search-throws-logs-and-queues-unbilled',
  'expired-hold-direct-deduct-success-with-search',
  'expired-hold-direct-deduct-fails-queues-unbilled',
  'expired-hold-direct-deduct-throws-logs-and-queues',
  'ambiguous-commit-failed-no-unbilled-retry',
  'unambiguous-commit-expired-with-search-queues-unbilled',
];

oracleProperty({
  id: 'ai-chat-direct-reservation-settlement',
  work: { ratio: 1.0 },
  owns: [
    'packages/ai/src/chat/google/route-credits-settlement.ts#settleOrReleaseChatCreditReservation',
  ],
  law: {
    statement:
      'Direct reservation settlement releases zero-usage holds, settles token usage with exact metadata, handles expired holds via direct deduction + unbilled fallback, commits holds on unexpected failures without double-queuing ambiguous COMMIT_FAILED, and settles post-settlement search usage with unbilled fallback on failure/throw.',
    authority: 'packages/ai/src/chat/google/route-credits-settlement.ts',
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<DirectKind>(...DIRECT_KINDS),
    }),
    runs: 30,
    bases: 1,
    fixedSeeds: [20261206],
    states: DIRECT_KINDS,
    constructed: DIRECT_KINDS.map((kind) => ({
      name: kind,
      enters: [kind],
      build: () => ({ kind }),
    })),
  },
  resolve: (h) => ({ history: h }),
  model: ({ history: h }) => {
    switch (h.kind) {
      case 'zero-usage-releases':
        return {
          settles: 0,
          releases: 1,
          deducts: 0,
          commits: 0,
          unbilled: 0,
          argsOk: true,
        };
      case 'search-only-releases-and-deducts-search':
        return {
          settles: 0,
          releases: 1,
          deducts: 1,
          commits: 0,
          unbilled: 0,
          argsOk: true,
        };
      case 'tokens-and-search-success':
      case 'expired-hold-direct-deduct-success-with-search':
        return {
          settles: 1,
          releases: 0,
          deducts: 1,
          commits: 0,
          unbilled: 0,
          argsOk: true,
        };
      case 'tokens-and-search-fails-queues-unbilled':
      case 'tokens-and-search-throws-logs-and-queues-unbilled':
      case 'expired-hold-direct-deduct-fails-queues-unbilled':
      case 'expired-hold-direct-deduct-throws-logs-and-queues':
        return {
          settles: 1,
          releases: 0,
          deducts: 1,
          commits: 0,
          unbilled: 1,
          argsOk: true,
        };
      case 'ambiguous-commit-failed-no-unbilled-retry':
        return {
          settles: 1,
          releases: 0,
          deducts: 0,
          commits: 1,
          unbilled: 0,
          argsOk: true,
        };
      case 'unambiguous-commit-expired-with-search-queues-unbilled':
        return {
          settles: 3,
          releases: 0,
          deducts: 0,
          commits: 3,
          unbilled: 2,
          argsOk: true,
        };
    }
  },
  reached: (plan) => [plan.history.kind],
  driver: async ({ history: h }, observe) => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mockDeductAiCredits.mockReset();
      mockRecordUnbilled.mockReset();
      mockSettleMetered.mockReset();
      mockCommitFixed.mockReset();
      mockReleaseFixed.mockReset();
      mockSettleMetered.mockResolvedValue({
        success: true,
        creditsDeducted: 2,
        remainingCredits: 98,
      });
      mockReleaseFixed.mockResolvedValue({
        success: true,
        remainingCredits: 100,
      });
      mockDeductAiCredits.mockResolvedValue({
        success: true,
        creditsDeducted: 1,
        remainingCredits: 97,
        errorCode: null,
      });
      mockRecordUnbilled.mockResolvedValue(true);

      const sbAdmin = { marker: 'sb' } as unknown as SupabaseClient;
      const reservationId = `res-${++directSettlementSeq}`;
      const base = {
        sbAdmin,
        reservationId,
        wsId: 'ws-1',
        userId: 'u-1',
        modelId: 'gemini-2.5-flash',
        chatMessageId: 'msg-1',
      };
      let argsOk = false;

      if (h.kind === 'zero-usage-releases') {
        await settleOrReleaseChatCreditReservation({
          ...base,
          inputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          searchCount: 0,
        });
        const rCall = mockReleaseFixed.mock.calls[0];
        argsOk =
          rCall?.[0] === reservationId &&
          rCall?.[1]?.source === 'chat_settlement' &&
          rCall?.[1]?.wsId === 'ws-1' &&
          rCall?.[1]?.userId === 'u-1' &&
          rCall?.[1]?.chatMessageId === 'msg-1' &&
          rCall?.[2] === sbAdmin;
      } else if (h.kind === 'search-only-releases-and-deducts-search') {
        await settleOrReleaseChatCreditReservation({
          ...base,
          wsId: undefined,
          inputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          searchCount: 2,
        });
        const dArg = mockDeductAiCredits.mock.calls[0]?.[0];
        argsOk =
          mockReleaseFixed.mock.calls[0]?.[0] === reservationId &&
          dArg?.wsId === undefined &&
          dArg?.userId === 'u-1' &&
          dArg?.modelId === 'gemini-2.5-flash' &&
          dArg?.inputTokens === 0 &&
          dArg?.outputTokens === 0 &&
          dArg?.reasoningTokens === 0 &&
          dArg?.searchCount === 2 &&
          dArg?.feature === 'chat' &&
          dArg?.chatMessageId === 'msg-1';
      } else if (h.kind === 'tokens-and-search-success') {
        await settleOrReleaseChatCreditReservation({
          ...base,
          inputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 15,
          searchCount: 1,
        });
        const sArg = mockSettleMetered.mock.calls[0]?.[1];
        const dArg = mockDeductAiCredits.mock.calls[0]?.[0];
        argsOk =
          sArg?.reasoningTokens === 15 &&
          sArg?.metadata?.source === 'chat_settlement' &&
          dArg?.wsId === 'ws-1' &&
          dArg?.searchCount === 1;
      } else if (h.kind === 'tokens-and-search-fails-queues-unbilled') {
        mockDeductAiCredits.mockResolvedValueOnce({
          success: false,
          creditsDeducted: 0,
          remainingCredits: 0,
          errorCode: null,
        });
        await settleOrReleaseChatCreditReservation({
          ...base,
          inputTokens: 10,
          outputTokens: 20,
          reasoningTokens: 0,
          searchCount: 3,
        });
        const uArg = mockRecordUnbilled.mock.calls[0]?.[0];
        argsOk =
          uArg?.wsId === 'ws-1' &&
          uArg?.userId === 'u-1' &&
          uArg?.modelId === 'gemini-2.5-flash' &&
          uArg?.inputTokens === 0 &&
          uArg?.outputTokens === 0 &&
          uArg?.reasoningTokens === 0 &&
          uArg?.searchCount === 3 &&
          uArg?.feature === 'chat' &&
          uArg?.chatMessageId === 'msg-1' &&
          uArg?.errorCode === 'DEDUCTION_FAILED';
      } else if (
        h.kind === 'tokens-and-search-throws-logs-and-queues-unbilled'
      ) {
        mockDeductAiCredits.mockRejectedValueOnce(new TypeError('search boom'));
        await settleOrReleaseChatCreditReservation({
          ...base,
          inputTokens: 10,
          outputTokens: 20,
          reasoningTokens: 0,
          searchCount: 2,
        });
        const log = errSpy.mock.calls[0];
        const uArg = mockRecordUnbilled.mock.calls[0]?.[0];
        argsOk =
          log?.[0] === 'Post-settlement chat search deduction threw.' &&
          log?.[1]?.reservationId === reservationId &&
          log?.[1]?.wsId === 'ws-1' &&
          log?.[1]?.userId === 'u-1' &&
          log?.[1]?.chatMessageId === 'msg-1' &&
          log?.[1]?.modelId === 'gemini-2.5-flash' &&
          log?.[1]?.searchCount === 2 &&
          log?.[1]?.errorName === 'TypeError' &&
          uArg?.errorCode === 'DEDUCTION_THROWN';
      } else if (h.kind === 'expired-hold-direct-deduct-success-with-search') {
        mockSettleMetered.mockResolvedValueOnce({
          success: false,
          errorCode: 'RESERVATION_EXPIRED',
        });
        await settleOrReleaseChatCreditReservation({
          ...base,
          inputTokens: 100,
          outputTokens: 50,
          reasoningTokens: 5,
          searchCount: 2,
        });
        const dArg = mockDeductAiCredits.mock.calls[0]?.[0];
        argsOk =
          dArg?.wsId === 'ws-1' &&
          dArg?.userId === 'u-1' &&
          dArg?.modelId === 'gemini-2.5-flash' &&
          dArg?.inputTokens === 100 &&
          dArg?.outputTokens === 50 &&
          dArg?.reasoningTokens === 5 &&
          dArg?.feature === 'chat' &&
          dArg?.chatMessageId === 'msg-1' &&
          dArg?.searchCount === 2;
      } else if (
        h.kind === 'expired-hold-direct-deduct-fails-queues-unbilled'
      ) {
        mockSettleMetered.mockResolvedValueOnce({
          success: false,
          errorCode: 'RESERVATION_EXPIRED',
        });
        mockDeductAiCredits.mockResolvedValueOnce({
          success: false,
          creditsDeducted: 0,
          remainingCredits: 0,
          errorCode: null,
        });
        await settleOrReleaseChatCreditReservation({
          ...base,
          inputTokens: 40,
          outputTokens: 20,
          reasoningTokens: 4,
          searchCount: 1,
        });
        const uArg = mockRecordUnbilled.mock.calls[0]?.[0];
        argsOk =
          uArg?.wsId === 'ws-1' &&
          uArg?.userId === 'u-1' &&
          uArg?.modelId === 'gemini-2.5-flash' &&
          uArg?.inputTokens === 40 &&
          uArg?.outputTokens === 20 &&
          uArg?.reasoningTokens === 4 &&
          uArg?.feature === 'chat' &&
          uArg?.chatMessageId === 'msg-1' &&
          uArg?.searchCount === 1 &&
          uArg?.errorCode === 'DEDUCTION_FAILED';
      } else if (
        h.kind === 'expired-hold-direct-deduct-throws-logs-and-queues'
      ) {
        mockSettleMetered.mockResolvedValueOnce({
          success: false,
          errorCode: 'RESERVATION_NOT_FOUND',
        });
        mockDeductAiCredits.mockRejectedValueOnce(new Error('rpc crashed'));
        await settleOrReleaseChatCreditReservation({
          ...base,
          inputTokens: 30,
          outputTokens: 15,
          reasoningTokens: 0,
          searchCount: 0,
        });
        const log = errSpy.mock.calls[0];
        const uArg = mockRecordUnbilled.mock.calls[0]?.[0];
        argsOk =
          log?.[0] === 'Expired-hold direct chat credit deduction threw.' &&
          log?.[1]?.reservationId === reservationId &&
          log?.[1]?.wsId === 'ws-1' &&
          log?.[1]?.userId === 'u-1' &&
          log?.[1]?.chatMessageId === 'msg-1' &&
          log?.[1]?.modelId === 'gemini-2.5-flash' &&
          log?.[1]?.errorName === 'Error' &&
          uArg?.errorCode === 'DEDUCTION_THROWN' &&
          uArg?.searchCount === undefined;
      } else if (h.kind === 'ambiguous-commit-failed-no-unbilled-retry') {
        mockSettleMetered.mockResolvedValueOnce({
          success: false,
          errorCode: undefined,
        });
        mockCommitFixed.mockResolvedValueOnce({
          success: false,
          errorCode: 'COMMIT_FAILED',
        });
        await settleOrReleaseChatCreditReservation({
          ...base,
          inputTokens: 100,
          outputTokens: 50,
          reasoningTokens: 0,
          searchCount: 0,
        });
        const cMeta = mockCommitFixed.mock.calls[0]?.[1];
        const log = errSpy.mock.calls[0];
        argsOk =
          cMeta?.settlementFallback === 'SETTLEMENT_FAILED' &&
          log?.[0] ===
            'Metered chat credit settlement fell back to reservation commit.' &&
          log?.[1]?.reservationId === reservationId &&
          log?.[1]?.wsId === 'ws-1' &&
          log?.[1]?.userId === 'u-1' &&
          log?.[1]?.chatMessageId === 'msg-1' &&
          log?.[1]?.modelId === 'gemini-2.5-flash' &&
          log?.[1]?.settlementError === undefined &&
          log?.[1]?.committedHold === false &&
          log?.[1]?.commitError === 'COMMIT_FAILED';
      } else {
        mockSettleMetered.mockResolvedValueOnce({
          success: false,
          errorCode: 'DB_ERR',
        });
        mockCommitFixed.mockResolvedValueOnce({
          success: false,
          errorCode: 'RESERVATION_EXPIRED',
        });
        await settleOrReleaseChatCreditReservation({
          ...base,
          inputTokens: 80,
          outputTokens: 40,
          reasoningTokens: 8,
          searchCount: 2,
        });
        mockSettleMetered.mockResolvedValueOnce({
          success: false,
          errorCode: 'DB_ERR_2',
        });
        mockCommitFixed.mockResolvedValueOnce({
          success: true,
          errorCode: 'RESERVATION_EXPIRED',
        });
        await settleOrReleaseChatCreditReservation({
          ...base,
          reservationId: `${reservationId}-2`,
          inputTokens: 10,
          outputTokens: 10,
          reasoningTokens: 0,
          searchCount: 0,
        });
        mockSettleMetered.mockResolvedValueOnce({
          success: false,
          errorCode: 'DB_ERR_3',
        });
        mockCommitFixed.mockResolvedValueOnce({
          success: false,
          errorCode: 'RESERVATION_NOT_FOUND',
        });
        await settleOrReleaseChatCreditReservation({
          ...base,
          reservationId: `${reservationId}-3`,
          inputTokens: 10,
          outputTokens: 10,
          reasoningTokens: 0,
          searchCount: 0,
        });
        const cMeta = mockCommitFixed.mock.calls[0]?.[1];
        const uArg = mockRecordUnbilled.mock.calls[0]?.[0];
        const uArg2 = mockRecordUnbilled.mock.calls[1]?.[0];
        const log0 = errSpy.mock.calls[0];
        argsOk =
          cMeta?.settlementFallback === 'DB_ERR' &&
          log0?.[1]?.settlementError === 'DB_ERR' &&
          uArg?.wsId === 'ws-1' &&
          uArg?.userId === 'u-1' &&
          uArg?.modelId === 'gemini-2.5-flash' &&
          uArg?.chatMessageId === 'msg-1' &&
          uArg?.inputTokens === 80 &&
          uArg?.outputTokens === 40 &&
          uArg?.reasoningTokens === 8 &&
          uArg?.feature === 'chat' &&
          uArg?.searchCount === 2 &&
          uArg?.errorCode === 'RESERVATION_EXPIRED' &&
          uArg2?.searchCount === undefined &&
          uArg2?.errorCode === 'RESERVATION_NOT_FOUND';
      }

      observe('settles', mockSettleMetered.mock.calls.length);
      observe('releases', mockReleaseFixed.mock.calls.length);
      observe('deducts', mockDeductAiCredits.mock.calls.length);
      observe('commits', mockCommitFixed.mock.calls.length);
      observe('unbilled', mockRecordUnbilled.mock.calls.length);
      observe('argsOk', argsOk);
    } catch (error) {
      observe(
        'error',
        error instanceof Error ? error : new Error(String(error))
      );
    } finally {
      errSpy.mockRestore();
    }
  },
  check: (_plan, observations, expected) => {
    const err = observations.find((o) => o.checkpoint === 'error');
    if (err) return differs('error', 'no-throw', err.value, null) ?? pass;
    const get = (cp: string) =>
      observations.find((o) => o.checkpoint === cp)?.value;
    return (
      differs(
        'settles',
        'settlement-count',
        get('settles'),
        expected.settles
      ) ??
      differs(
        'releases',
        'release-count',
        get('releases'),
        expected.releases
      ) ??
      differs('deducts', 'deduct-count', get('deducts'), expected.deducts) ??
      differs('commits', 'commit-count', get('commits'), expected.commits) ??
      differs(
        'unbilled',
        'unbilled-count',
        get('unbilled'),
        expected.unbilled
      ) ??
      differs('argsOk', 'settlement-args', get('argsOk'), expected.argsOk) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'rejects enqueuing duplicate unbilled charge after ambiguous COMMIT_FAILED',
      law: 'unbilled-count',
      history: { constructed: 'ambiguous-commit-failed-no-unbilled-retry' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'unbilled' ? { ...o, value: 1 } : o
        ),
    },
  ],
});
