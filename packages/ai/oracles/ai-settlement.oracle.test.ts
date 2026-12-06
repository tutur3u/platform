/**
 * This oracle owns stream credit finalization and once-only reservation /
 * PAYG settlement wrappers in
 * `packages/ai/src/chat/google/route-credits-settlement.ts`. It owns
 * `packages/ai/src/chat/google/route-credits-settlement.ts#createChatStreamCreditFinalizer`
 * and
 * `packages/ai/src/chat/google/route-credits-settlement.ts#createChatReservationSettlement`.
 *
 * Law: Stream finalization sums token and search usage across steps, releases
 * holds on zero usage, catches and logs settlement errors without throwing,
 * and `createChatReservationSettlement` settles or releases strictly once per
 * hold/PAYG budget, enqueuing unbilled retries on PAYG deduction failures or
 * throws and logging when retry enqueueing fails.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { SupabaseClient } from '@tuturuuu/supabase';
import * as fc from 'fast-check';
import { vi } from 'vitest';

const {
  mockDeductAiCredits,
  mockRecordUnbilled,
  mockSettleMetered,
  mockCommitFixed,
  mockReleaseFixed,
  mockCountSearch,
} = vi.hoisted(() => ({
  mockDeductAiCredits: vi.fn(),
  mockRecordUnbilled: vi.fn(),
  mockSettleMetered: vi.fn(),
  mockCommitFixed: vi.fn(),
  mockReleaseFixed: vi.fn(),
  mockCountSearch: vi.fn(),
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

vi.mock('../src/chat/google/google-search-usage', () => ({
  countGoogleSearchQueries: mockCountSearch,
}));

import {
  createChatReservationSettlement,
  createChatStreamCreditFinalizer,
} from '../src/chat/google/route-credits-settlement';

type WrapperKind =
  | 'reserved-settle-once-with-exact-args'
  | 'reserved-release-once-with-exact-args'
  | 'no-reservation-zero-reserved-credits'
  | 'payg-success-with-search-and-default-key'
  | 'payg-zero-usage-no-charge'
  | 'payg-deduct-fails-unbilled-queued'
  | 'payg-deduct-throws-unbilled-fails-logs'
  | 'finalizer-usage-and-search-step'
  | 'finalizer-zero-usage-releases'
  | 'finalizer-settle-throws-logs-error';

const WRAPPER_KINDS: WrapperKind[] = [
  'reserved-settle-once-with-exact-args',
  'reserved-release-once-with-exact-args',
  'no-reservation-zero-reserved-credits',
  'payg-success-with-search-and-default-key',
  'payg-zero-usage-no-charge',
  'payg-deduct-fails-unbilled-queued',
  'payg-deduct-throws-unbilled-fails-logs',
  'finalizer-usage-and-search-step',
  'finalizer-zero-usage-releases',
  'finalizer-settle-throws-logs-error',
];

oracleProperty({
  id: 'ai-chat-settlement-wrappers-and-finalizer',
  work: { ratio: 1.0 },
  owns: [
    'packages/ai/src/chat/google/route-credits-settlement.ts#createChatStreamCreditFinalizer',
    'packages/ai/src/chat/google/route-credits-settlement.ts#createChatReservationSettlement',
  ],
  law: {
    statement:
      'Reservation/PAYG settlement wrappers charge or release strictly once with exact attribution metadata, return settle:undefined for non-positive unreserved budgets, enqueue unbilled retries on PAYG failures/throws, and stream finalizers accumulate usage/search steps and log errors without throwing.',
    authority: 'packages/ai/src/chat/google/route-credits-settlement.ts',
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<WrapperKind>(...WRAPPER_KINDS),
    }),
    runs: 30,
    bases: 1,
    fixedSeeds: [20261206],
    states: WRAPPER_KINDS,
    constructed: WRAPPER_KINDS.map((kind) => ({
      name: kind,
      enters: [kind],
      build: () => ({ kind }),
    })),
  },
  resolve: (h) => ({ history: h }),
  model: ({ history: h }) => {
    switch (h.kind) {
      case 'reserved-settle-once-with-exact-args':
        return {
          settles: 1,
          releases: 0,
          deducts: 0,
          unbilled: 0,
          argsOk: true,
        };
      case 'reserved-release-once-with-exact-args':
        return {
          settles: 0,
          releases: 1,
          deducts: 0,
          unbilled: 0,
          argsOk: true,
        };
      case 'no-reservation-zero-reserved-credits':
        return {
          settles: 0,
          releases: 0,
          deducts: 0,
          unbilled: 0,
          argsOk: true,
        };
      case 'payg-success-with-search-and-default-key':
        return {
          settles: 0,
          releases: 0,
          deducts: 1,
          unbilled: 0,
          argsOk: true,
        };
      case 'payg-zero-usage-no-charge':
        return {
          settles: 0,
          releases: 0,
          deducts: 0,
          unbilled: 0,
          argsOk: true,
        };
      case 'payg-deduct-fails-unbilled-queued':
      case 'payg-deduct-throws-unbilled-fails-logs':
        return {
          settles: 0,
          releases: 0,
          deducts: 1,
          unbilled: 1,
          argsOk: true,
        };
      case 'finalizer-usage-and-search-step':
        return {
          settles: 1,
          releases: 0,
          deducts: 1,
          unbilled: 0,
          argsOk: true,
        };
      case 'finalizer-zero-usage-releases':
        return {
          settles: 0,
          releases: 1,
          deducts: 0,
          unbilled: 0,
          argsOk: true,
        };
      case 'finalizer-settle-throws-logs-error':
        return {
          settles: 1,
          releases: 0,
          deducts: 0,
          unbilled: 0,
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
      mockCountSearch.mockReset();
      mockCountSearch.mockReturnValue(0);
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
        creditsDeducted: 2,
        remainingCredits: 98,
        errorCode: null,
      });
      mockRecordUnbilled.mockResolvedValue(true);

      const sbAdmin = { marker: 'sb' } as unknown as SupabaseClient;
      let argsOk = false;

      if (h.kind === 'reserved-settle-once-with-exact-args') {
        const s = createChatReservationSettlement({
          budget: { reservationId: 'res-1', reservedCredits: 10 },
          sbAdmin,
          wsId: 'ws-1',
          userId: 'u-1',
          modelId: 'gemini-2.5-flash',
        });
        await s.settle?.({
          chatMessageId: 'msg-1',
          inputTokens: 100,
          outputTokens: 50,
          reasoningTokens: 10,
          searchCount: 0,
        });
        await s.settle?.({
          chatMessageId: 'msg-1',
          inputTokens: 100,
          outputTokens: 50,
          reasoningTokens: 10,
          searchCount: 0,
        });
        await s.release();
        const call = mockSettleMetered.mock.calls[0];
        argsOk =
          call?.[0] === 'res-1' &&
          call?.[1]?.inputTokens === 100 &&
          call?.[1]?.outputTokens === 50 &&
          call?.[1]?.reasoningTokens === 10 &&
          call?.[1]?.metadata?.wsId === 'ws-1' &&
          call?.[1]?.metadata?.userId === 'u-1' &&
          call?.[1]?.metadata?.chatMessageId === 'msg-1' &&
          call?.[2] === sbAdmin;
      } else if (h.kind === 'reserved-release-once-with-exact-args') {
        const s = createChatReservationSettlement({
          budget: { reservationId: 'res-2', reservedCredits: 10 },
          sbAdmin,
          wsId: 'ws-1',
          userId: 'u-1',
          modelId: 'gemini-2.5-flash',
        });
        await s.release();
        await s.release();
        await s.settle?.({
          inputTokens: 10,
          outputTokens: 10,
          reasoningTokens: 0,
          searchCount: 0,
        });
        const call = mockReleaseFixed.mock.calls[0];
        argsOk =
          call?.[0] === 'res-2' &&
          call?.[1]?.source === 'chat_preflight_release' &&
          call?.[1]?.wsId === 'ws-1' &&
          call?.[1]?.userId === 'u-1' &&
          call?.[2] === sbAdmin;
      } else if (h.kind === 'no-reservation-zero-reserved-credits') {
        const s0 = createChatReservationSettlement({
          budget: { reservedCredits: 0 },
          sbAdmin,
          wsId: 'ws-1',
          userId: 'u-1',
          modelId: 'gemini-2.5-flash',
        });
        const sNeg = createChatReservationSettlement({
          budget: { reservedCredits: -1 },
          sbAdmin,
          wsId: 'ws-1',
          userId: 'u-1',
          modelId: 'gemini-2.5-flash',
        });
        await s0.release();
        argsOk =
          typeof s0.release === 'function' &&
          'settle' in s0 &&
          s0.settle === undefined &&
          sNeg.settle === undefined;
      } else if (h.kind === 'payg-success-with-search-and-default-key') {
        const s = createChatReservationSettlement({
          budget: { reservedCredits: 10 },
          sbAdmin,
          wsId: 'ws-1',
          userId: 'u-1',
          modelId: 'gemini-2.5-flash',
        });
        await s.settle?.({
          chatMessageId: 'msg-payg',
          inputTokens: 100,
          outputTokens: 50,
          reasoningTokens: 5,
          searchCount: 2,
        });
        await s.settle?.({
          chatMessageId: 'msg-payg',
          inputTokens: 100,
          outputTokens: 50,
          reasoningTokens: 5,
          searchCount: 2,
        });
        const dArg = mockDeductAiCredits.mock.calls[0]?.[0];
        argsOk =
          typeof s.release === 'function' &&
          dArg?.wsId === 'ws-1' &&
          dArg?.userId === 'u-1' &&
          dArg?.modelId === 'gemini-2.5-flash' &&
          dArg?.inputTokens === 100 &&
          dArg?.outputTokens === 50 &&
          dArg?.reasoningTokens === 5 &&
          dArg?.feature === 'chat' &&
          dArg?.chatMessageId === 'msg-payg' &&
          dArg?.searchCount === 2 &&
          dArg?.metadata?.source === 'chat_payg_settlement' &&
          dArg?.metadata?.chatMessageId === 'msg-payg' &&
          typeof dArg?.metadata?.chargeKey === 'string' &&
          dArg.metadata.chargeKey.length > 0;
      } else if (h.kind === 'payg-zero-usage-no-charge') {
        const s = createChatReservationSettlement({
          budget: { reservedCredits: 10 },
          sbAdmin,
          wsId: 'ws-1',
          userId: 'u-1',
          modelId: 'gemini-2.5-flash',
          chargeKey: 'ck-zero',
        });
        await s.settle?.({
          inputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          searchCount: 0,
        });
        argsOk = errSpy.mock.calls.length === 0;
      } else if (h.kind === 'payg-deduct-fails-unbilled-queued') {
        mockDeductAiCredits.mockResolvedValueOnce({
          success: false,
          creditsDeducted: 0,
          remainingCredits: 0,
          errorCode: null,
        });
        mockRecordUnbilled.mockResolvedValueOnce(true);
        const s = createChatReservationSettlement({
          budget: { reservedCredits: 10 },
          sbAdmin,
          wsId: 'ws-1',
          userId: 'u-1',
          modelId: 'gemini-2.5-flash',
          chargeKey: 'ck-fail',
        });
        await s.settle?.({
          chatMessageId: 'msg-fail',
          inputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          searchCount: 1,
        });
        const uArg = mockRecordUnbilled.mock.calls[0]?.[0];
        argsOk =
          uArg?.wsId === 'ws-1' &&
          uArg?.userId === 'u-1' &&
          uArg?.modelId === 'gemini-2.5-flash' &&
          uArg?.inputTokens === 0 &&
          uArg?.outputTokens === 0 &&
          uArg?.reasoningTokens === 0 &&
          uArg?.feature === 'chat' &&
          uArg?.chatMessageId === 'msg-fail' &&
          uArg?.searchCount === 1 &&
          uArg?.errorCode === 'DEDUCTION_FAILED' &&
          errSpy.mock.calls.length === 0;
      } else if (h.kind === 'payg-deduct-throws-unbilled-fails-logs') {
        mockDeductAiCredits.mockRejectedValueOnce(new TypeError('db crash'));
        mockRecordUnbilled.mockResolvedValueOnce(false);
        const s = createChatReservationSettlement({
          budget: { reservedCredits: 10 },
          sbAdmin,
          wsId: 'ws-1',
          userId: 'u-1',
          modelId: 'gemini-2.5-flash',
          chargeKey: 'ck-throw',
        });
        await s.settle?.({
          chatMessageId: 'msg-throw',
          inputTokens: 10,
          outputTokens: 20,
          reasoningTokens: 3,
          searchCount: 0,
        });
        const log1 = errSpy.mock.calls[0];
        const log2 = errSpy.mock.calls[1];
        const uArg = mockRecordUnbilled.mock.calls[0]?.[0];
        argsOk =
          log1?.[0] === 'Paid PAYG chat credit deduction threw.' &&
          log1?.[1]?.chargeKey === 'ck-throw' &&
          log1?.[1]?.wsId === 'ws-1' &&
          log1?.[1]?.userId === 'u-1' &&
          log1?.[1]?.chatMessageId === 'msg-throw' &&
          log1?.[1]?.modelId === 'gemini-2.5-flash' &&
          log1?.[1]?.errorName === 'TypeError' &&
          uArg?.errorCode === 'DEDUCTION_THROWN' &&
          uArg?.searchCount === undefined &&
          log2?.[0] === 'Paid PAYG chat credit settlement failed.' &&
          log2?.[1]?.chargeKey === 'ck-throw' &&
          log2?.[1]?.wsId === 'ws-1' &&
          log2?.[1]?.userId === 'u-1' &&
          log2?.[1]?.chatMessageId === 'msg-throw' &&
          log2?.[1]?.modelId === 'gemini-2.5-flash' &&
          log2?.[1]?.errorCode === 'DEDUCTION_THROWN';
      } else if (h.kind === 'finalizer-usage-and-search-step') {
        mockCountSearch.mockReturnValue(2);
        const s = createChatReservationSettlement({
          budget: { reservationId: 'res-f1', reservedCredits: 10 },
          sbAdmin,
          wsId: 'ws-1',
          userId: 'u-1',
          modelId: 'gemini-2.5-flash',
        });
        const finalizer = createChatStreamCreditFinalizer(
          'gemini-2.5-flash',
          s
        );
        finalizer.recordStep({
          usage: {
            inputTokens: 50,
            outputTokens: 25,
            outputTokenDetails: { reasoningTokens: 5 },
          },
        } as never);
        await finalizer.finalize();
        await finalizer.finalize();
        const settleCall = mockSettleMetered.mock.calls[0]?.[1];
        const deductCall = mockDeductAiCredits.mock.calls[0]?.[0];
        argsOk =
          settleCall?.inputTokens === 50 &&
          settleCall?.outputTokens === 25 &&
          settleCall?.reasoningTokens === 5 &&
          deductCall?.modelId === 'gemini-2.5-flash' &&
          deductCall?.searchCount === 2 &&
          Array.isArray(mockCountSearch.mock.calls[0]?.[2]);
      } else if (h.kind === 'finalizer-zero-usage-releases') {
        const s = createChatReservationSettlement({
          budget: { reservationId: 'res-f0', reservedCredits: 10 },
          sbAdmin,
          wsId: 'ws-1',
          userId: 'u-1',
          modelId: 'gemini-2.5-flash',
        });
        const finalizer = createChatStreamCreditFinalizer(
          'gemini-2.5-flash',
          s
        );
        await finalizer.finalize();
        argsOk = mockReleaseFixed.mock.calls[0]?.[0] === 'res-f0';
      } else {
        mockSettleMetered.mockRejectedValueOnce(new RangeError('settle crash'));
        const s = createChatReservationSettlement({
          budget: { reservationId: 'res-ferr', reservedCredits: 10 },
          sbAdmin,
          wsId: 'ws-1',
          userId: 'u-1',
          modelId: 'gemini-2.5-flash',
        });
        const finalizer = createChatStreamCreditFinalizer(
          'gemini-2.5-flash',
          s
        );
        finalizer.recordStep({
          usage: { inputTokens: 10, outputTokens: 10 },
          toolCalls: [],
        } as never);
        await finalizer.finalize();
        argsOk =
          errSpy.mock.calls[0]?.[0] ===
            'Failed to finalize AI chat credit reservation.' &&
          errSpy.mock.calls[0]?.[1]?.errorName === 'Error';
      }

      observe('settles', mockSettleMetered.mock.calls.length);
      observe('releases', mockReleaseFixed.mock.calls.length);
      observe('deducts', mockDeductAiCredits.mock.calls.length);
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
      name: 'rejects double-charging on duplicate settle call',
      law: 'settlement-count',
      history: { constructed: 'reserved-settle-once-with-exact-args' },
      corrupt: (trace) =>
        trace.map((o) => (o.checkpoint === 'settles' ? { ...o, value: 2 } : o)),
    },
    {
      name: 'rejects dropping PAYG unbilled retry on deduction failure',
      law: 'unbilled-count',
      history: { constructed: 'payg-deduct-fails-unbilled-queued' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'unbilled' ? { ...o, value: 0 } : o
        ),
    },
  ],
});
