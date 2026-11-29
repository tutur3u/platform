/**
 * Test support: plan tiers, plan default chat models and their gateway prices,
 * read from the database migrations so tool-loop budget tests follow the
 * catalog instead of hand-copied numbers.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PLATFORM_LANGUAGE_MODEL_ID } from '@tuturuuu/utils/ai-model-defaults';
import { MockLanguageModelV3 } from 'ai/test';
import { estimateTokenCredits } from '../../credits/cap-output-tokens';
import { AI_REQUEST_MAX_OUTPUT_TOKENS } from '../../credits/constants';
import {
  type ChatStepCreditBudget,
  TOOL_LOOP_PROMPT_OVERHEAD_TOKENS,
} from './chat-step-budget';

const MIGRATIONS_DIR = fileURLToPath(
  new URL('../../../../../apps/database/supabase/migrations/', import.meta.url)
);

/**
 * Gateway rates for defaults whose price rows are synced from the gateway
 * catalog rather than seeded by a migration. Migration rows take precedence.
 */
const GATEWAY_PRICE_FIXTURES: Record<
  string,
  { inputPricePerToken: number; outputPricePerToken: number }
> = {
  'google/gemini-3.1-flash-lite': {
    inputPricePerToken: 0.25 / 1e6,
    outputPricePerToken: 1.5 / 1e6,
  },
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

function readMigrations() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => readFileSync(`${MIGRATIONS_DIR}${name}`, 'utf8'));
}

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
  for (const sql of readMigrations()) {
    if (!/insert\s+into\s+public\.ai_credit_plan_allocations/i.test(sql)) {
      continue;
    }
    for (const match of sql.matchAll(row)) {
      const [, tier, cap, markup] = match;
      policies[tier!.toUpperCase() as PlanTier] = {
        maxOutputTokens:
          cap!.toUpperCase() === 'NULL'
            ? AI_REQUEST_MAX_OUTPUT_TOKENS
            : Number(cap),
        markupMultiplier: Number(markup),
      };
    }
  }
  return policies;
}

function readMigrationPrice(sqlFiles: string[], id: string) {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const row = new RegExp(
    `'${escaped}'\\s*,\\s*'[^']*'\\s*,\\s*'google'\\s*,\\s*'language'[\\s\\S]*?\\]\\s*,\\s*([\\d.eE-]+)\\s*,\\s*([\\d.eE-]+)`,
    'i'
  );
  let price: PlanDefaultModel | null = null;
  for (const sql of sqlFiles) {
    if (!/ai_gateway_models/i.test(sql)) continue;
    const match = sql.match(row);
    if (match) {
      price = {
        id,
        inputPricePerToken: Number(match[1]),
        outputPricePerToken: Number(match[2]),
      };
    }
  }
  return price;
}

/**
 * Every current or recently served plan default chat model with its price.
 * Throws when a default has no migration price row and no fixture, so a new
 * default cannot skip the tool-loop budget regression.
 */
export function readPlanDefaultModels(): PlanDefaultModel[] {
  const sqlFiles = readMigrations();
  // The newest migration that assigns plan defaults sets the current ones.
  let migrationDefaults: string[] = [];
  for (const sql of sqlFiles) {
    const assigned = [
      ...sql.matchAll(/default_language_model\s*=\s*'(google\/[a-z0-9.-]+)'/gi),
    ].map((match) => match[1]!);
    if (assigned.length > 0) migrationDefaults = assigned;
  }
  const latestDefaults = [
    ...new Set([
      PLATFORM_LANGUAGE_MODEL_ID,
      ...migrationDefaults,
      ...KNOWN_PLAN_DEFAULTS,
    ]),
  ];
  return latestDefaults.map((id) => {
    const price =
      readMigrationPrice(sqlFiles, id) ??
      (GATEWAY_PRICE_FIXTURES[id]
        ? { id, ...GATEWAY_PRICE_FIXTURES[id] }
        : null);
    if (!price) {
      throw new Error(`No gateway price row or fixture for default ${id}`);
    }
    return price;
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
 * and reasoning, plus the final answer's prompt replay and the per-step
 * prompt overhead (`toolLoopAnswer: false` drops that tool-loop allowance).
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
  const reservedCredits = Math.ceil(
    estimateTokenCredits({
      inputTokens: estimatedInputTokens,
      outputTokens: policy.maxOutputTokens,
      reasoningTokens: policy.maxOutputTokens,
      ...price,
    }) +
      (toolLoopAnswer
        ? estimateTokenCredits({
            inputTokens:
              estimatedInputTokens + 2 * TOOL_LOOP_PROMPT_OVERHEAD_TOKENS,
            ...price,
          })
        : 0)
  );
  return { cappedMaxOutput: policy.maxOutputTokens, reservedCredits, ...price };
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
 * A model that opens with a tool call (step 1 is only `toolName`) and keeps
 * calling a tool whenever any is offered. When a step offers no tools it
 * answers in text and spends its whole output cap on both output and
 * reasoning, the worst case the credit hold must absorb.
 */
export function createToolFirstModel({
  toolName,
  firstStepInputTokens,
}: {
  toolName: string;
  firstStepInputTokens: number;
}) {
  let nextInputTokens = firstStepInputTokens;
  return new MockLanguageModelV3({
    doStream: async (options) => {
      const inputTokens = nextInputTokens;
      const offered = (options.tools ?? []).map((tool) => tool.name);
      if (offered.length > 0) {
        const name = offered.includes(toolName) ? toolName : offered[0]!;
        nextInputTokens = inputTokens + 240 + 200 + 50;
        return {
          stream: streamOf([
            { type: 'stream-start', warnings: [] },
            {
              type: 'tool-call',
              toolCallId: `call-${inputTokens}`,
              toolName: name,
              input: JSON.stringify({ reason: 'Pure conversational response' }),
            },
            {
              type: 'finish',
              finishReason: { unified: 'tool-calls', raw: 'STOP' },
              usage: usageOf(inputTokens, 240, 200),
            },
          ]),
        };
      }
      const cap = options.maxOutputTokens ?? AI_REQUEST_MAX_OUTPUT_TOKENS;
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
