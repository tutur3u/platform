import { estimateTokenCredits } from '@tuturuuu/ai/credits/cap-output-tokens';
import { stepCountIs, streamText, tool } from 'ai';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  type ChatStepCreditBudget,
  createChatCreditStepGuard,
  MIN_TOOL_STEP_OUTPUT_TOKENS,
} from './chat-step-budget';
import {
  createToolFirstModel,
  type PlanDefaultModel,
  type PlanTier,
  type PreflightHoldBudget,
  preflightHoldBudget,
  readPlanDefaultModels,
  readPlanTierPolicies,
  settledTurnCredits,
} from './plan-default-budget-fixtures';

const tierPolicies = readPlanTierPolicies();
const tiers: PlanTier[] = ['FREE', 'PLUS', 'PRO'];
const cases = tiers.flatMap((tier) =>
  readPlanDefaultModels().map((model) => ({ tier, model }))
);
const toolNames = ['search_tools', 'select_tools', 'get_my_tasks'] as const;
const tools = Object.fromEntries(
  toolNames.map((name) => [
    name,
    tool({
      inputSchema: z.object({}).passthrough(),
      execute: async () => ({ ok: true }),
    }),
  ])
);

/**
 * A hold that covers the first tool round (8,000 input tokens, 240 output and
 * 200 reasoning tokens), its replay, and about 1,500 tokens of final answer:
 * too little for a second tool round with the final-answer reserve.
 */
function oneRoundHold(
  model: PlanDefaultModel,
  cappedMaxOutput: number
): PreflightHoldBudget {
  const price = {
    inputPricePerToken: model.inputPricePerToken,
    outputPricePerToken: model.outputPricePerToken,
    markupMultiplier: 1,
  };
  const reservedCredits = Math.ceil(
    estimateTokenCredits({
      inputTokens: 8_000 + 8_600,
      outputTokens: 240 + 1_500,
      reasoningTokens: 200 + 1_500,
      ...price,
    })
  );
  return { cappedMaxOutput, reservedCredits, ...price };
}

function runGuardedTurn(
  budget: ChatStepCreditBudget,
  model: ReturnType<typeof createToolFirstModel>,
  maxSteps = 25
) {
  const guard = createChatCreditStepGuard(budget, { maxSteps });
  return streamText({
    model,
    prompt: 'What should I do today?',
    maxOutputTokens: budget.cappedMaxOutput ?? undefined,
    tools,
    stopWhen: [stepCountIs(maxSteps), guard.stopWhen],
    prepareStep: ({ steps }) => guard.limitStep(steps, undefined),
  });
}

describe('multi-tool chains under a held budget', () => {
  it.each(cases)(
    '$tier $model.id runs three tool rounds, then answers within the hold',
    async ({ tier, model }) => {
      const hold = preflightHoldBudget(model, tierPolicies[tier], 50);
      const languageModel = createToolFirstModel({
        toolName: 'search_tools',
        firstStepInputTokens: 8_000,
        script: toolNames,
      });
      const result = runGuardedTurn(hold, languageModel);

      expect((await result.text).length).toBeGreaterThan(0);
      const steps = await result.steps;
      expect(steps.map((step) => step.toolCalls[0]?.toolName)).toEqual([
        ...toolNames,
        undefined,
      ]);
      for (const call of languageModel.doStreamCalls.slice(1, -1)) {
        expect(call.maxOutputTokens).toBeGreaterThanOrEqual(
          MIN_TOOL_STEP_OUTPUT_TOKENS
        );
        expect(call.maxOutputTokens).toBeLessThanOrEqual(hold.cappedMaxOutput!);
      }
      expect(settledTurnCredits(steps, hold)).toBeLessThanOrEqual(
        hold.reservedCredits
      );
    }
  );

  it.each(cases)(
    '$tier $model.id falls back to one tool round and a final answer when only one fits',
    async ({ tier, model }) => {
      const hold = oneRoundHold(model, tierPolicies[tier].maxOutputTokens);
      const languageModel = createToolFirstModel({
        toolName: 'search_tools',
        firstStepInputTokens: 8_000,
        script: toolNames,
      });
      const result = runGuardedTurn(hold, languageModel);

      expect((await result.text).length).toBeGreaterThan(0);
      const steps = await result.steps;
      expect(steps).toHaveLength(2);
      expect(languageModel.doStreamCalls.at(-1)?.tools ?? []).toEqual([]);
      expect(settledTurnCredits(steps, hold)).toBeLessThanOrEqual(
        hold.reservedCredits
      );
    }
  );

  it.each(cases)(
    '$tier $model.id keeps worst-case tool rounds within the hold and still answers',
    async ({ tier, model }) => {
      // Prompts within the per-step overhead allowance always reach a text
      // answer; a larger prompt may stop early, but never past the hold.
      for (const [firstStepInputTokens, answers] of [
        [2_000, true],
        [8_000, true],
        [20_000, false],
      ] as const) {
        const hold = preflightHoldBudget(model, tierPolicies[tier], 50);
        const languageModel = createToolFirstModel({
          toolName: 'search_tools',
          firstStepInputTokens,
          worstCaseToolSteps: true,
        });
        const result = runGuardedTurn(hold, languageModel);

        if (answers) {
          expect((await result.text).length).toBeGreaterThan(0);
          expect(languageModel.doStreamCalls.at(-1)?.tools ?? []).toEqual([]);
        }
        expect(
          settledTurnCredits(await result.steps, hold)
        ).toBeLessThanOrEqual(hold.reservedCredits);
      }
    }
  );

  it('overspends the hold and never answers without the guard', async () => {
    const [model] = readPlanDefaultModels();
    const hold = preflightHoldBudget(model!, tierPolicies.FREE, 50);
    const result = streamText({
      model: createToolFirstModel({
        toolName: 'search_tools',
        firstStepInputTokens: 8_000,
        worstCaseToolSteps: true,
      }),
      prompt: 'What should I do today?',
      maxOutputTokens: hold.cappedMaxOutput ?? undefined,
      tools,
      stopWhen: stepCountIs(25),
    });

    expect(await result.text).toBe('');
    expect(settledTurnCredits(await result.steps, hold)).toBeGreaterThan(
      hold.reservedCredits
    );
  });

  it('makes the last allowed step a text answer on unheld turns', async () => {
    const languageModel = createToolFirstModel({
      toolName: 'search_tools',
      firstStepInputTokens: 2_000,
    });
    const result = runGuardedTurn({ cappedMaxOutput: null }, languageModel, 4);

    expect((await result.text).length).toBeGreaterThan(0);
    expect(await result.steps).toHaveLength(4);
    const finalCall = languageModel.doStreamCalls.at(-1);
    expect(finalCall?.tools ?? []).toEqual([]);
    expect(finalCall?.toolChoice).toEqual({ type: 'none' });
  });
});
