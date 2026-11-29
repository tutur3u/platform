import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cap: vi.fn(),
  check: vi.fn(),
  commitReservation: vi.fn(),
  deduct: vi.fn(),
  planPolicy: vi.fn(),
  prices: vi.fn(),
  recordUnbilled: vi.fn(),
  releaseReservation: vi.fn(),
  reserve: vi.fn(),
  settleReservation: vi.fn(),
}));
vi.mock('@tuturuuu/ai/credits/check-credits', () => ({
  checkAiCredits: mocks.check,
  deductAiCredits: mocks.deduct,
  recordUnbilledAiCharge: mocks.recordUnbilled,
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
  commitFixedAiCreditReservation: mocks.commitReservation,
  releaseFixedAiCreditReservation: mocks.releaseReservation,
  reserveFixedAiCredits: mocks.reserve,
  settleMeteredAiCreditReservation: mocks.settleReservation,
}));

import { stepCountIs, streamText, tool } from 'ai';
import { z } from 'zod';
import {
  FINAL_ANSWER_RESERVE_TOKENS,
  TOOL_LOOP_PROMPT_OVERHEAD_TOKENS,
  TOOL_RESULT_ALLOWANCE_TOKENS,
} from './chat-step-budget';
import {
  createToolFirstModel,
  preflightHoldBudget,
  readPlanDefaultModels,
  readPlanTierPolicies,
  settledTurnCredits,
} from './plan-default-budget-fixtures';
import {
  createChatCreditStepGuard,
  createChatReservationSettlement,
  performCreditPreflight,
} from './route-credits';

const preflightArgs = {
  wsId: 'ws',
  model: 'model',
  userId: 'user',
  sbAdmin: {} as Parameters<typeof performCreditPreflight>[0]['sbAdmin'],
  reserveCredits: true,
};

describe('tool-loop preflight hold', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.check.mockResolvedValue({
      allowed: true,
      remainingCredits: 10_000,
      maxOutputTokens: 4096,
      tier: 'FREE',
    });
    mocks.planPolicy.mockResolvedValue({
      markupMultiplier: 1,
      dailyLimit: null,
      maxRequestsPerDay: null,
    });
    mocks.cap.mockImplementation(
      async (_sb, _model, max: number, credits: number, markup, price) =>
        Math.min(max, Math.floor((credits * 0.0001) / markup / price))
    );
    mocks.reserve.mockResolvedValue({
      success: true,
      reservationId: 'res-1',
      remainingCredits: 9_000,
      errorCode: null,
    });
  });

  it.each(readPlanDefaultModels())(
    'holds the $id final-answer reserve without changing the output cap',
    async (model) => {
      mocks.prices.mockResolvedValue({
        inputPricePerToken: model.inputPricePerToken,
        outputPricePerToken: model.outputPricePerToken,
        searchPrice: 0,
      });
      const history = 6_000;
      const single = await performCreditPreflight({
        ...preflightArgs,
        estimatedInputTokens: history,
      });
      const toolLoop = await performCreditPreflight({
        ...preflightArgs,
        estimatedInputTokens: history,
        reserveToolLoopAnswer: true,
      });
      if ('error' in single || 'error' in toolLoop) throw new Error('denied');

      expect(toolLoop.cappedMaxOutput).toBe(single.cappedMaxOutput);
      // Final-answer reserve after a first step at the 4,096-token cap: the
      // replayed prompt with that step's output and tool results, plus the
      // reserved answer's output and reasoning.
      const replay =
        ((history +
          2 * TOOL_LOOP_PROMPT_OVERHEAD_TOKENS +
          2 * 4096 +
          TOOL_RESULT_ALLOWANCE_TOKENS) *
          model.inputPricePerToken +
          2 * FINAL_ANSWER_RESERVE_TOKENS * model.outputPricePerToken) /
        0.0001;
      // Each hold is rounded up to whole credits on its own.
      expect(
        Math.abs(toolLoop.reservedCredits! - single.reservedCredits! - replay)
      ).toBeLessThanOrEqual(1);
      expect(mocks.reserve).toHaveBeenLastCalledWith(
        expect.objectContaining({ amount: toolLoop.reservedCredits }),
        preflightArgs.sbAdmin
      );
    }
  );

  it('never holds more than the remaining credits', async () => {
    mocks.check.mockResolvedValue({
      allowed: true,
      remainingCredits: 120,
      maxOutputTokens: 4096,
      tier: 'FREE',
    });
    const result = await performCreditPreflight({
      ...preflightArgs,
      estimatedInputTokens: 6_000,
      reserveToolLoopAnswer: true,
    });
    if ('error' in result) throw new Error('denied');
    expect(result.reservedCredits).toBeLessThanOrEqual(120);
  });
});

describe('tools-disabled final answer settlement', () => {
  it.each(readPlanDefaultModels())(
    'charges every step of a $id tool-first turn to its hold without an unreserved draw',
    async (model) => {
      vi.clearAllMocks();
      mocks.settleReservation.mockResolvedValue({
        success: true,
        creditsDeducted: 1,
        remainingCredits: 9_000,
      });
      const hold = preflightHoldBudget(model, readPlanTierPolicies().FREE, 50);
      const guard = createChatCreditStepGuard(hold);
      const result = streamText({
        model: createToolFirstModel({
          toolName: 'no_action_needed',
          firstStepInputTokens: 8_000,
        }),
        prompt: 'hi',
        maxOutputTokens: hold.cappedMaxOutput ?? undefined,
        tools: {
          no_action_needed: tool({
            inputSchema: z.object({}).passthrough(),
            execute: async () => ({ ok: true }),
          }),
        },
        stopWhen: [stepCountIs(25), guard.stopWhen],
        prepareStep: ({ steps }) => guard.limitStep(steps, undefined),
      });
      expect((await result.text).length).toBeGreaterThan(0);
      const steps = await result.steps;
      expect(steps.length).toBeGreaterThanOrEqual(2);
      expect(steps.at(-1)?.toolCalls).toEqual([]);

      const totals = {
        inputTokens: steps.reduce(
          (sum, s) => sum + (s.usage.inputTokens ?? 0),
          0
        ),
        outputTokens: steps.reduce(
          (sum, s) => sum + (s.usage.outputTokens ?? 0),
          0
        ),
        reasoningTokens: steps.reduce(
          (sum, s) => sum + (s.usage.outputTokenDetails?.reasoningTokens ?? 0),
          0
        ),
      };
      const settlement = createChatReservationSettlement({
        budget: { ...hold, reservationId: 'reservation-1' },
        sbAdmin: preflightArgs.sbAdmin,
        wsId: 'ws',
        userId: 'user',
        modelId: model.id,
        chargeKey: 'req-1',
      });
      await settlement.settle?.({ ...totals, searchCount: 0 });

      expect(mocks.settleReservation).toHaveBeenCalledOnce();
      expect(mocks.settleReservation).toHaveBeenCalledWith(
        'reservation-1',
        expect.objectContaining(totals),
        preflightArgs.sbAdmin
      );
      expect(mocks.deduct).not.toHaveBeenCalled();
      expect(mocks.commitReservation).not.toHaveBeenCalled();
      expect(settledTurnCredits(steps, hold)).toBeLessThanOrEqual(
        hold.reservedCredits
      );
    }
  );
});
