/**
 * Test support: plan tiers, plan default chat models and their gateway prices,
 * read from checked-in migrations so tool-loop budget tests follow the
 * catalog instead of hand-copied numbers.
 */
import { readFileSync } from 'node:fs';
import { PLATFORM_LANGUAGE_MODEL_ID } from '@tuturuuu/utils/ai-model-defaults';
import { MockLanguageModelV3 } from 'ai/test';
import { estimateTokenCredits } from '../../credits/cap-output-tokens';
import { AI_REQUEST_MAX_OUTPUT_TOKENS } from '../../credits/constants';
import {
  defaultsByTier,
  getCatalogPrices,
} from '../../test-fixtures/tool-first';
import {
  type ChatStepCreditBudget,
  FINAL_ANSWER_RESERVE_TOKENS,
  TOOL_LOOP_PROMPT_OVERHEAD_TOKENS,
  TOOL_RESULT_ALLOWANCE_TOKENS,
} from './chat-step-budget';

const tierAllocations = readFileSync(
  new URL(
    '../../../../../apps/database/supabase/migrations/20260214120000_add_ai_credit_system.sql',
    import.meta.url
  ),
  'utf8'
);

/** Gateway rates for served defaults with no checked-in price row. */
const GATEWAY_PRICE_FIXTURES: Record<
  string,
  { inputPricePerToken: number; outputPricePerToken: number }
> = {
  'google/gemini-3.6-flash': {
    inputPricePerToken: 0.5 / 1e6,
    outputPricePerToken: 3 / 1e6,
  },
};

/** Defaults that production has served on any tier and may switch back to. */
const KNOWN_PLAN_DEFAULTS = [
  'google/gemini-3.1-flash-lite',
  'google/gemini-3.5-flash-lite',
  'google/gemini-3.6-flash',
];

export type PlanTier = 'FREE' | 'PLUS' | 'PRO' | 'ENTERPRISE';

export type PlanDefaultModel = {
  id: string;
  inputPricePerToken: number;
  outputPricePerToken: number;
};

/** Per-request output caps and markups seeded for each plan tier. */
export function readPlanTierPolicies(): Record<
  PlanTier,
  { maxOutputTokens: number; markupMultiplier: number }
> {
  const policies = {} as Record<
    PlanTier,
    { maxOutputTokens: number; markupMultiplier: number }
  >;
  const row =
    /\(\s*'(FREE|PLUS|PRO|ENTERPRISE)'\s*,\s*\d+\s*,\s*(?:\d+|NULL)\s*,\s*(\d+|NULL)\s*,\s*([\d.]+)\s*,/gi;
  for (const [, tier, cap, markup] of tierAllocations.matchAll(row)) {
    policies[tier!.toUpperCase() as PlanTier] = {
      maxOutputTokens:
        cap!.toUpperCase() === 'NULL'
          ? AI_REQUEST_MAX_OUTPUT_TOKENS
          : Number(cap),
      markupMultiplier: Number(markup),
    };
  }
  return policies;
}

/**
 * Every current or recently served plan default chat model with its price.
 * Checked-in catalog rates come from the tool-first fixture, which throws for a
 * default without a price row, so a new default cannot skip this regression.
 */
export function readPlanDefaultModels(): PlanDefaultModel[] {
  const ids = new Set([
    PLATFORM_LANGUAGE_MODEL_ID,
    ...defaultsByTier.map(({ modelId }) => modelId),
    ...KNOWN_PLAN_DEFAULTS,
  ]);
  return [...ids].map((id) => {
    const fixture = GATEWAY_PRICE_FIXTURES[id];
    if (fixture) return { id, ...fixture };
    const rates = getCatalogPrices(id);
    return {
      id,
      inputPricePerToken: rates.input_price_per_token,
      outputPricePerToken: rates.output_price_per_token,
    };
  });
}

/** A held budget whose hold and prices are always known. */
export type PreflightHoldBudget = ChatStepCreditBudget & {
  reservedCredits: number;
  inputPricePerToken: number;
  outputPricePerToken: number;
  markupMultiplier: number;
};

/**
 * The hold `performCreditPreflight` takes for a tool-loop turn with ample
 * credits: estimated message input plus the tier output cap for both output
 * and reasoning, plus the final-answer reserve that a first step at the full
 * cap must leave (`toolLoopAnswer: false` takes a single-step hold).
 */
export function preflightHoldBudget(
  model: PlanDefaultModel,
  policy: { maxOutputTokens: number; markupMultiplier: number },
  estimatedInputTokens: number,
  { toolLoopAnswer = true }: { toolLoopAnswer?: boolean } = {}
): PreflightHoldBudget {
  const price = {
    inputPricePerToken: model.inputPricePerToken,
    outputPricePerToken: model.outputPricePerToken,
    markupMultiplier: policy.markupMultiplier,
  };
  const cap = policy.maxOutputTokens;
  const finalTokens = Math.min(cap, FINAL_ANSWER_RESERVE_TOKENS);
  const reservedCredits = Math.ceil(
    estimateTokenCredits({
      inputTokens: estimatedInputTokens,
      outputTokens: cap,
      reasoningTokens: cap,
      ...price,
    }) +
      (toolLoopAnswer
        ? estimateTokenCredits({
            inputTokens:
              estimatedInputTokens +
              2 * TOOL_LOOP_PROMPT_OVERHEAD_TOKENS +
              2 * cap +
              TOOL_RESULT_ALLOWANCE_TOKENS,
            outputTokens: finalTokens,
            reasoningTokens: finalTokens,
            ...price,
          })
        : 0)
  );
  return { cappedMaxOutput: cap, reservedCredits, ...price };
}

type MockStreamPart =
  Awaited<
    ReturnType<MockLanguageModelV3['doStream']>
  >['stream'] extends ReadableStream<infer Part>
    ? Part
    : never;

function streamOf(parts: MockStreamPart[]) {
  return new ReadableStream<MockStreamPart>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

function usageOf(input: number, output: number, reasoning: number) {
  return {
    inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: output, text: output, reasoning },
  };
}

/**
 * A model whose first step is only a tool call. Without `script` it calls a
 * tool (`toolName` when offered) whenever any may be called; with `script` it
 * calls those tools in order and then answers. Text steps, and tool steps with
 * `worstCaseToolSteps`, spend the whole output cap on both output and
 * reasoning: the worst case the credit hold must absorb.
 */
export function createToolFirstModel({
  toolName,
  firstStepInputTokens,
  script,
  worstCaseToolSteps = false,
}: {
  toolName: string;
  firstStepInputTokens: number;
  script?: readonly string[];
  worstCaseToolSteps?: boolean;
}) {
  let nextInputTokens = firstStepInputTokens;
  let round = 0;
  return new MockLanguageModelV3({
    doStream: async (options) => {
      const inputTokens = nextInputTokens;
      const cap = options.maxOutputTokens ?? AI_REQUEST_MAX_OUTPUT_TOKENS;
      const offered =
        options.toolChoice?.type === 'none'
          ? []
          : (options.tools ?? []).map((tool) => tool.name);
      const wanted = script ? script[round] : toolName;
      if (offered.length > 0 && wanted) {
        const name = offered.includes(wanted) ? wanted : offered[0]!;
        const [output, reasoning] = worstCaseToolSteps
          ? [cap, cap]
          : [240, 200];
        nextInputTokens = inputTokens + output + reasoning + 30;
        round += 1;
        return {
          stream: streamOf([
            { type: 'stream-start', warnings: [] },
            {
              type: 'tool-call',
              toolCallId: `call-${round}`,
              toolName: name,
              input: JSON.stringify({ reason: 'Tool round', round }),
            },
            {
              type: 'finish',
              finishReason: { unified: 'tool-calls', raw: 'STOP' },
              usage: usageOf(inputTokens, output, reasoning),
            },
          ]),
        };
      }
      return {
        stream: streamOf([
          { type: 'stream-start', warnings: [] },
          { type: 'text-start', id: 'answer' },
          { type: 'text-delta', id: 'answer', delta: 'Hi! How can I help?' },
          { type: 'text-end', id: 'answer' },
          {
            type: 'finish',
            finishReason: { unified: 'length', raw: 'MAX_TOKENS' },
            usage: usageOf(inputTokens, cap, cap),
          },
        ]),
      };
    },
  });
}

/** Credits the metered settlement charges for a finished turn's steps. */
export function settledTurnCredits(
  steps: ReadonlyArray<{
    usage: {
      inputTokens?: number;
      outputTokens?: number;
      outputTokenDetails?: { reasoningTokens?: number };
    };
  }>,
  price: {
    inputPricePerToken: number;
    outputPricePerToken: number;
    markupMultiplier?: number;
  }
) {
  return estimateTokenCredits({
    inputTokens: steps.reduce((sum, s) => sum + (s.usage.inputTokens ?? 0), 0),
    outputTokens: steps.reduce(
      (sum, s) => sum + (s.usage.outputTokens ?? 0),
      0
    ),
    reasoningTokens: steps.reduce(
      (sum, s) => sum + (s.usage.outputTokenDetails?.reasoningTokens ?? 0),
      0
    ),
    ...price,
  });
}
