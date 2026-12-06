/**
 * This oracle owns pre-flight credit allowance checks, credit deduction, and
 * unbilled-charge recording in `packages/ai/src/credits/check-credits.ts`. It
 * owns `packages/ai/src/credits/check-credits.ts#checkAiCredits`,
 * `packages/ai/src/credits/check-credits.ts#deductAiCredits`, and
 * `packages/ai/src/credits/check-credits.ts#recordUnbilledAiCharge`.
 *
 * Law: Never admit a billed call without verified positive allowance: missing
 * `wsId`, RPC errors, missing rows, non-boolean `allowed`, or zero, negative,
 * blank, or non-finite balances always return `allowed: false`; deductions
 * balance in-flight tracking and invalidate snapshots only on success; unbilled
 * charge recording requires `wsId`, `chatMessageId`, and `userId` and never
 * throws.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import * as fc from 'fast-check';
import { vi } from 'vitest';
import {
  modelCheckAiCredits,
  modelNormalizeTokenUsage,
  modelToLegacyTokenPricing,
} from './ai-admission-model';

const {
  mockCreateAdminClient,
  mockIncInFlight,
  mockDecInFlight,
  mockInvalidateSnapshot,
} = vi.hoisted(() => ({
  mockCreateAdminClient: vi.fn(),
  mockIncInFlight: vi.fn(async () => true),
  mockDecInFlight: vi.fn(async () => {}),
  mockInvalidateSnapshot: vi.fn(async () => {}),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mockCreateAdminClient,
}));

vi.mock('@tuturuuu/utils/ai-temp-auth', () => ({
  incrementAiCreditChargeInFlight: mockIncInFlight,
  decrementAiCreditChargeInFlight: mockDecInFlight,
  invalidateAiCreditSnapshot: mockInvalidateSnapshot,
}));

import {
  checkAiCredits,
  deductAiCredits,
  recordUnbilledAiCharge,
} from '../src/credits/check-credits';

type CheckKind =
  | 'missing-ws'
  | 'rpc-error'
  | 'empty-row'
  | 'non-boolean-allowed'
  | 'blank-string-balance'
  | 'negative-balance'
  | 'zero-balance-denied'
  | 'string-balance-allowed-array'
  | 'single-row-denied-by-rpc'
  | 'deduct-success-in-flight-and-invalidate'
  | 'deduct-in-flight-not-marked-and-fail'
  | 'deduct-missing-ws-and-rpc-error-and-no-result'
  | 'record-unbilled-guards-and-success'
  | 'record-unbilled-rpc-error-and-throw';

const CHECK_KINDS: CheckKind[] = [
  'missing-ws',
  'rpc-error',
  'empty-row',
  'non-boolean-allowed',
  'blank-string-balance',
  'negative-balance',
  'zero-balance-denied',
  'string-balance-allowed-array',
  'single-row-denied-by-rpc',
  'deduct-success-in-flight-and-invalidate',
  'deduct-in-flight-not-marked-and-fail',
  'deduct-missing-ws-and-rpc-error-and-no-result',
  'record-unbilled-guards-and-success',
  'record-unbilled-rpc-error-and-throw',
];

oracleProperty({
  id: 'ai-check-deduct-and-unbilled-credits',
  work: { ratio: 1.0 },
  owns: [
    'packages/ai/src/credits/check-credits.ts#checkAiCredits',
    'packages/ai/src/credits/check-credits.ts#deductAiCredits',
    'packages/ai/src/credits/check-credits.ts#recordUnbilledAiCharge',
  ],
  law: {
    statement:
      'Credit allowance checks fail closed on missing wsId, RPC error, malformed row, non-boolean allowed, or <=0/non-finite balance; deductions balance in-flight counters and invalidate snapshots only on success; unbilled charge recording requires wsId, chatMessageId, and userId and never throws.',
    authority: 'packages/ai/src/credits/check-credits.ts',
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<CheckKind>(...CHECK_KINDS),
      credits: fc.integer({ min: 1, max: 5000 }),
      inputTokens: fc.integer({ min: 0, max: 2000 }),
      outputTokens: fc.integer({ min: 10, max: 2000 }),
      reasoningTokens: fc.integer({ min: 0, max: 500 }),
    }),
    runs: 56,
    bases: 1,
    fixedSeeds: [20261206],
    states: CHECK_KINDS,
    constructed: CHECK_KINDS.map((kind) => ({
      name: kind,
      enters: [kind],
      build: () => ({
        kind,
        credits: 250,
        inputTokens: 120,
        outputTokens: 80,
        reasoningTokens: 20,
      }),
    })),
  },
  resolve: (h) => ({ history: h }),
  model: ({ history: h }) => {
    const legacy = modelToLegacyTokenPricing(
      modelNormalizeTokenUsage({
        inputTokens: h.inputTokens,
        outputTokens: h.outputTokens,
        reasoningTokens: h.reasoningTokens,
      })
    );
    switch (h.kind) {
      case 'missing-ws':
        return {
          check: modelCheckAiCredits({ wsId: undefined }),
          rpcCalled: false,
        };
      case 'rpc-error':
        return {
          check: modelCheckAiCredits({ wsId: 'ws-1', rpcError: true }),
          rpcCalled: true,
          adminArg: { noCookie: true },
          loggedErr: ['Error checking AI credits:', { code: '57014' }],
        };
      case 'empty-row':
        return {
          check: modelCheckAiCredits({ wsId: 'ws-1', row: null }),
          rpcCalled: true,
        };
      case 'non-boolean-allowed':
        return {
          check: modelCheckAiCredits({
            wsId: 'ws-1',
            row: { allowed: 'true', remaining_credits: h.credits },
          }),
          rpcCalled: true,
        };
      case 'blank-string-balance':
        return {
          check: modelCheckAiCredits({
            wsId: 'ws-1',
            row: { allowed: true, remaining_credits: '   ' },
          }),
          rpcCalled: true,
        };
      case 'negative-balance':
        return {
          check: modelCheckAiCredits({
            wsId: 'ws-1',
            row: { allowed: true, remaining_credits: -5 },
          }),
          rpcCalled: true,
        };
      case 'zero-balance-denied':
        return {
          check: modelCheckAiCredits({
            wsId: 'ws-1',
            row: {
              allowed: true,
              remaining_credits: 0,
              tier: 'PRO',
              max_output_tokens: 4096,
              error_code: 'INSUFFICIENT_CREDITS',
              error_message: 'empty',
            },
          }),
          rpcCalled: true,
        };
      case 'string-balance-allowed-array':
        return {
          check: modelCheckAiCredits({
            wsId: 'ws-1',
            row: {
              allowed: true,
              remaining_credits: String(h.credits),
              tier: 'PLUS',
              max_output_tokens: 8192,
            },
          }),
          rpcArgs: {
            p_ws_id: 'ws-1',
            p_model_id: 'google/gemini-2.5-flash',
            p_feature: 'chat',
            p_estimated_input_tokens: 0,
            p_user_id: 'u-1',
          },
          rpcCalled: true,
        };
      case 'single-row-denied-by-rpc':
        return {
          check: modelCheckAiCredits({
            wsId: 'ws-1',
            row: {
              allowed: false,
              remaining_credits: h.credits,
              error_code: 'DAILY_LIMIT_REACHED',
              error_message: 'limit',
            },
          }),
          rpcCalled: true,
        };
      case 'deduct-success-in-flight-and-invalidate':
        return {
          deduct: {
            success: true,
            creditsDeducted: 4.5,
            remainingCredits: h.credits,
            errorCode: null,
          },
          adminArg: { noCookie: true },
          incArg: { wsId: 'ws-1', userId: 'u-1' },
          decArg: { wsId: 'ws-1', userId: 'u-1' },
          invArg: { wsId: 'ws-1', userId: 'u-1' },
          rpcArgs: {
            p_ws_id: 'ws-1',
            p_model_id: 'google/gemini-2.5-flash',
            p_input_tokens: legacy.inputTokens,
            p_output_tokens: legacy.outputTokens,
            p_reasoning_tokens: legacy.reasoningTokens,
            p_feature: 'chat',
            p_execution_id: 'exec-1',
            p_chat_message_id: 'msg-1',
            p_metadata: { source: 'test' },
            p_user_id: 'u-1',
            p_image_count: 1,
            p_search_count: 2,
          },
        };
      case 'deduct-in-flight-not-marked-and-fail':
        return {
          deduct: {
            success: false,
            creditsDeducted: 0,
            remainingCredits: 0,
            errorCode: null,
          },
          incCalls: 1,
          decCalls: 0,
          invCalls: 0,
          threwBeforeMarkDecCalls: 0,
        };
      case 'deduct-missing-ws-and-rpc-error-and-no-result':
        return {
          missingWs: {
            success: false,
            creditsDeducted: 0,
            remainingCredits: 0,
            errorCode: 'DEDUCTION_FAILED',
          },
          rpcErr: {
            success: false,
            creditsDeducted: 0,
            remainingCredits: 0,
            errorCode: 'DEDUCTION_FAILED',
          },
          loggedDeductErr: ['Error deducting AI credits:', { code: 'XX000' }],
          noResult: {
            success: false,
            creditsDeducted: 0,
            remainingCredits: 0,
            errorCode: 'NO_RESULT',
          },
        };
      case 'record-unbilled-guards-and-success':
        return {
          missingWs: false,
          missingMsg: false,
          missingUser: false,
          ok: true,
          falseData: false,
          adminArg: { noCookie: true },
          rpcArgs: {
            p_chat_message_id: 'msg-1',
            p_ws_id: 'ws-1',
            p_user_id: 'u-1',
            p_model_id: 'google/gemini-2.5-flash',
            p_feature: 'chat',
            p_input_tokens: legacy.inputTokens,
            p_output_tokens: legacy.outputTokens,
            p_reasoning_tokens: legacy.reasoningTokens,
            p_search_count: 1,
            p_error_code: 'RPC_TIMEOUT',
          },
        };
      case 'record-unbilled-rpc-error-and-throw':
        return {
          onError: false,
          onThrow: false,
        };
    }
  },
  reached: (plan) => [plan.history.kind],
  driver: async ({ history: h }, observe) => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mockCreateAdminClient.mockReset();
      mockIncInFlight.mockReset();
      mockDecInFlight.mockReset();
      mockInvalidateSnapshot.mockReset();
      mockIncInFlight.mockResolvedValue(true);

      const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
      const setRpc = (
        impl: (
          fn: string,
          args: Record<string, unknown>
        ) => Promise<{ data: unknown; error: unknown }>
      ) => {
        mockCreateAdminClient.mockResolvedValue({
          rpc: async (fn: string, args: Record<string, unknown>) => {
            rpcCalls.push({ fn, args });
            return impl(fn, args);
          },
        });
      };

      let result: Record<string, unknown>;
      if (h.kind === 'missing-ws') {
        setRpc(async () => ({ data: [], error: null }));
        result = {
          check: await checkAiCredits(undefined, 'gemini-2.5-flash', 'chat'),
          rpcCalled: rpcCalls.length > 0,
        };
      } else if (h.kind === 'rpc-error') {
        setRpc(async () => ({
          data: null,
          error: { code: '57014', message: 'timeout' },
        }));
        result = {
          check: await checkAiCredits('ws-1', 'gemini-2.5-flash', 'chat'),
          rpcCalled: rpcCalls.length > 0,
          adminArg: mockCreateAdminClient.mock.calls[0]?.[0],
          loggedErr: errSpy.mock.calls[0],
        };
      } else if (h.kind === 'empty-row') {
        setRpc(async () => ({ data: [], error: null }));
        result = {
          check: await checkAiCredits('ws-1', 'gemini-2.5-flash', 'chat'),
          rpcCalled: rpcCalls.length > 0,
        };
      } else if (h.kind === 'non-boolean-allowed') {
        setRpc(async () => ({
          data: [{ allowed: 'true', remaining_credits: h.credits }],
          error: null,
        }));
        result = {
          check: await checkAiCredits('ws-1', 'gemini-2.5-flash', 'chat'),
          rpcCalled: rpcCalls.length > 0,
        };
      } else if (h.kind === 'blank-string-balance') {
        setRpc(async () => ({
          data: [{ allowed: true, remaining_credits: '   ' }],
          error: null,
        }));
        result = {
          check: await checkAiCredits('ws-1', 'gemini-2.5-flash', 'chat'),
          rpcCalled: rpcCalls.length > 0,
        };
      } else if (h.kind === 'negative-balance') {
        setRpc(async () => ({
          data: [{ allowed: true, remaining_credits: -5 }],
          error: null,
        }));
        result = {
          check: await checkAiCredits('ws-1', 'gemini-2.5-flash', 'chat'),
          rpcCalled: rpcCalls.length > 0,
        };
      } else if (h.kind === 'zero-balance-denied') {
        setRpc(async () => ({
          data: [
            {
              allowed: true,
              remaining_credits: 0,
              tier: 'PRO',
              max_output_tokens: 4096,
              error_code: 'INSUFFICIENT_CREDITS',
              error_message: 'empty',
            },
          ],
          error: null,
        }));
        result = {
          check: await checkAiCredits('ws-1', 'gemini-2.5-flash', 'chat'),
          rpcCalled: rpcCalls.length > 0,
        };
      } else if (h.kind === 'string-balance-allowed-array') {
        setRpc(async () => ({
          data: [
            {
              allowed: true,
              remaining_credits: String(h.credits),
              tier: 'PLUS',
              max_output_tokens: 8192,
            },
          ],
          error: null,
        }));
        const check = await checkAiCredits('ws-1', 'gemini-2.5-flash', 'chat', {
          estimatedInputTokens: 0,
          userId: 'u-1',
        });
        result = {
          check,
          rpcArgs: rpcCalls[0]?.args,
          rpcCalled: rpcCalls.length > 0,
        };
      } else if (h.kind === 'single-row-denied-by-rpc') {
        setRpc(async () => ({
          data: {
            allowed: false,
            remaining_credits: h.credits,
            error_code: 'DAILY_LIMIT_REACHED',
            error_message: 'limit',
          },
          error: null,
        }));
        result = {
          check: await checkAiCredits('ws-1', 'gemini-2.5-flash', 'chat'),
          rpcCalled: rpcCalls.length > 0,
        };
      } else if (h.kind === 'deduct-success-in-flight-and-invalidate') {
        setRpc(async () => ({
          data: [
            {
              success: true,
              credits_deducted: '4.5',
              remaining_credits: String(h.credits),
              error_code: null,
            },
          ],
          error: null,
        }));
        const deduct = await deductAiCredits({
          wsId: 'ws-1',
          modelId: 'gemini-2.5-flash',
          inputTokens: h.inputTokens,
          outputTokens: h.outputTokens,
          reasoningTokens: h.reasoningTokens,
          feature: 'chat',
          executionId: 'exec-1',
          chatMessageId: 'msg-1',
          metadata: { source: 'test' },
          userId: 'u-1',
          imageCount: 1,
          searchCount: 2,
        });
        result = {
          deduct,
          adminArg: mockCreateAdminClient.mock.calls[0]?.[0],
          incArg: mockIncInFlight.mock.calls[0]?.[0],
          decArg: mockDecInFlight.mock.calls[0]?.[0],
          invArg: mockInvalidateSnapshot.mock.calls[0]?.[0],
          rpcArgs: rpcCalls[0]?.args,
        };
      } else if (h.kind === 'deduct-in-flight-not-marked-and-fail') {
        mockIncInFlight.mockResolvedValueOnce(false);
        setRpc(async () => ({ data: {}, error: null }));
        const deduct = await deductAiCredits({
          wsId: 'ws-1',
          modelId: 'gemini-2.5-flash',
          inputTokens: 10,
          outputTokens: 10,
          feature: 'chat',
          userId: 'u-1',
        });
        const incCalls = mockIncInFlight.mock.calls.length;
        const decCalls = mockDecInFlight.mock.calls.length;
        const invCalls = mockInvalidateSnapshot.mock.calls.length;
        mockDecInFlight.mockReset();
        await deductAiCredits({
          wsId: 'ws-1',
          modelId: 'gemini-2.5-flash',
          inputTokens: 10,
          outputTokens: 10,
          feature: 'chat',
        });
        const threwBeforeMarkDecCalls = mockDecInFlight.mock.calls.length;
        result = {
          deduct,
          incCalls,
          decCalls,
          invCalls,
          threwBeforeMarkDecCalls,
        };
      } else if (h.kind === 'deduct-missing-ws-and-rpc-error-and-no-result') {
        const missingWs = await deductAiCredits({
          wsId: '',
          modelId: 'gemini-2.5-flash',
          inputTokens: 10,
          outputTokens: 10,
          feature: 'chat',
        });
        setRpc(async () => ({
          data: null,
          error: { code: 'XX000', message: 'boom' },
        }));
        const rpcErr = await deductAiCredits({
          wsId: 'ws-1',
          modelId: 'gemini-2.5-flash',
          inputTokens: 10,
          outputTokens: 10,
          feature: 'chat',
        });
        const loggedDeductErr = errSpy.mock.calls[0];
        setRpc(async () => ({ data: [], error: null }));
        const noResult = await deductAiCredits({
          wsId: 'ws-1',
          modelId: 'gemini-2.5-flash',
          inputTokens: 10,
          outputTokens: 10,
          feature: 'chat',
        });
        result = { missingWs, rpcErr, loggedDeductErr, noResult };
      } else if (h.kind === 'record-unbilled-guards-and-success') {
        const base = {
          wsId: 'ws-1',
          modelId: 'gemini-2.5-flash',
          inputTokens: h.inputTokens,
          outputTokens: h.outputTokens,
          reasoningTokens: h.reasoningTokens,
          feature: 'chat' as const,
          chatMessageId: 'msg-1',
          userId: 'u-1',
          searchCount: 1,
          errorCode: 'RPC_TIMEOUT',
        };
        const missingWs = await recordUnbilledAiCharge({ ...base, wsId: '' });
        const missingMsg = await recordUnbilledAiCharge({
          ...base,
          chatMessageId: undefined,
        });
        const missingUser = await recordUnbilledAiCharge({
          ...base,
          userId: undefined,
        });
        setRpc(async () => ({ data: true, error: null }));
        const ok = await recordUnbilledAiCharge(base);
        const adminArg = mockCreateAdminClient.mock.calls[0]?.[0];
        const recordedArgs = rpcCalls[0]?.args;
        setRpc(async () => ({ data: false, error: null }));
        const falseData = await recordUnbilledAiCharge({
          ...base,
          searchCount: undefined,
          errorCode: undefined,
        });
        result = {
          missingWs,
          missingMsg,
          missingUser,
          ok,
          falseData,
          adminArg,
          rpcArgs: recordedArgs,
        };
      } else {
        setRpc(async () => ({
          data: true,
          error: { message: 'db error' },
        }));
        const onError = await recordUnbilledAiCharge({
          wsId: 'ws-1',
          modelId: 'gemini-2.5-flash',
          inputTokens: 10,
          outputTokens: 10,
          feature: 'chat',
          chatMessageId: 'msg-1',
          userId: 'u-1',
        });
        mockCreateAdminClient.mockRejectedValueOnce(new Error('network down'));
        const onThrow = await recordUnbilledAiCharge({
          wsId: 'ws-1',
          modelId: 'gemini-2.5-flash',
          inputTokens: 10,
          outputTokens: 10,
          feature: 'chat',
          chatMessageId: 'msg-1',
          userId: 'u-1',
        });
        result = { onError, onThrow };
      }

      observe('result', result);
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
    const got = observations.find((o) => o.checkpoint === 'result')?.value;
    return differs('result', 'check-credits', got, expected) ?? pass;
  },
  calibrations: [
    {
      name: 'rejects admitting a call with zero balance',
      law: 'check-credits',
      history: { constructed: 'zero-balance-denied' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'result'
            ? {
                ...o,
                value: {
                  ...(o.value as Record<string, unknown>),
                  check: {
                    ...((o.value as Record<string, unknown>).check as Record<
                      string,
                      unknown
                    >),
                    allowed: true,
                  },
                },
              }
            : o
        ),
    },
    {
      name: 'rejects recording unbilled charge without user attribution',
      law: 'check-credits',
      history: { constructed: 'record-unbilled-guards-and-success' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'result'
            ? {
                ...o,
                value: {
                  ...(o.value as Record<string, unknown>),
                  missingUser: true,
                },
              }
            : o
        ),
    },
  ],
});
