import { estimateTokenCredits } from '@tuturuuu/ai/credits/cap-output-tokens';

/**
 * Smallest output allowance worth spending on a tools-disabled final answer.
 * Below it the turn stops instead of producing a truncated reply.
 */
export const MIN_FINAL_ANSWER_OUTPUT_TOKENS = 256;

/**
 * The final-answer floor for a plan output cap. Caps below twice the floor
 * scale it to half the cap, so small-cap plans can still answer.
 */
export function minFinalAnswerOutputTokens(cappedMaxOutput: number): number {
  return Math.min(
    MIN_FINAL_ANSWER_OUTPUT_TOKENS,
    Math.max(1, Math.floor(cappedMaxOutput / 2))
  );
}

/**
 * Allowance for system instructions and tool schemas per tool-loop step, which
 * the preflight message estimate does not include.
 */
export const TOOL_LOOP_PROMPT_OVERHEAD_TOKENS = 8_000;

export type ChatStepCreditBudget = {
  cappedMaxOutput: number | null;
  reservedCredits?: number;
  markupMultiplier?: number;
  inputPricePerToken?: number | null;
  outputPricePerToken?: number | null;
};

export type ChatStepUsageLike = {
  toolResults?: readonly unknown[];
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    reasoningTokens?: number;
    outputTokenDetails?: {
      reasoningTokens?: number;
    };
  };
};

/**
 * Output tokens held back for the tools-disabled answer that ends a tool loop.
 * A further tool step runs only while this answer still fits after it.
 */
export const FINAL_ANSWER_RESERVE_TOKENS = 1_024;

/** Smallest output cap worth giving an intermediate tool step. */
export const MIN_TOOL_STEP_OUTPUT_TOKENS = 1_024;

/** Tool-result tokens a tool step may add to the final answer's prompt. */
export const TOOL_RESULT_ALLOWANCE_TOKENS = 4_000;

/**
 * What the held credits allow for the next model step.
 * - `unbounded`: no hold backs this turn, so no per-step credit guard applies.
 * - `full`: a tool step at the preflight output cap fits with the final-answer
 *   reserve still held.
 * - `tool`: a tool step fits only with its output capped at `maxOutputTokens`.
 * - `final`: only a tools-disabled answer capped at `maxOutputTokens` fits.
 * - `stop`: not even a minimal final answer fits; end the turn.
 */
export type ChatStepBudgetDecision =
  | { kind: 'unbounded' }
  | { kind: 'full' }
  | { kind: 'tool'; maxOutputTokens: number }
  | { kind: 'final'; maxOutputTokens: number }
  | { kind: 'stop' };

function estimateSerializedTokens(value: unknown): number {
  if (!value) return 0;
  try {
    const serialized = JSON.stringify(value);
    return serialized ? Math.ceil(serialized.length / 3) : 0;
  } catch {
    return 1024;
  }
}

function summarizeSteps(steps: readonly ChatStepUsageLike[]) {
  let totalInput = 0;
  let totalOutput = 0;
  let totalReasoning = 0;
  let nextStepEstimatedInput = 0;
  for (const step of steps) {
    const stepIn = Math.max(0, step.usage?.inputTokens ?? 0);
    const stepOut = Math.max(0, step.usage?.outputTokens ?? 0);
    const stepReason = Math.max(
      0,
      step.usage?.outputTokenDetails?.reasoningTokens ??
        step.usage?.reasoningTokens ??
        0
    );
    const stepToolResultTokens = step.toolResults?.length
      ? estimateSerializedTokens(step.toolResults)
      : 0;
    totalInput += stepIn;
    totalOutput += stepOut;
    totalReasoning += stepReason;
    // The next prompt replays this step's prompt, its output (including any
    // reasoning carried back to the provider) and its tool results.
    nextStepEstimatedInput = Math.max(
      nextStepEstimatedInput,
      stepIn + stepOut + stepReason + stepToolResultTokens
    );
  }
  return { totalInput, totalOutput, totalReasoning, nextStepEstimatedInput };
}

/**
 * Price completed steps and the next step's replayed input against a hold.
 * Returns null, which callers treat as fail-closed, when pricing, the output
 * cap or the priced total is not usable.
 */
function priceChatSteps(
  steps: readonly ChatStepUsageLike[],
  budget: ChatStepCreditBudget
) {
  const { inputPricePerToken, outputPricePerToken, cappedMaxOutput } = budget;
  if (
    !budget.reservedCredits ||
    inputPricePerToken == null ||
    outputPricePerToken == null ||
    !cappedMaxOutput ||
    cappedMaxOutput <= 0
  ) {
    return null;
  }
  const price = {
    inputPricePerToken,
    outputPricePerToken,
    markupMultiplier: budget.markupMultiplier ?? 1.0,
  };
  const usage = summarizeSteps(steps);
  const inputCredits = (inputTokens: number) =>
    estimateTokenCredits({ inputTokens, ...price });
  const stepOutputCredits = (outputTokens: number) =>
    estimateTokenCredits({
      outputTokens,
      reasoningTokens: outputTokens,
      ...price,
    });
  const committedCredits =
    estimateTokenCredits({
      inputTokens: usage.totalInput,
      outputTokens: usage.totalOutput,
      reasoningTokens: usage.totalReasoning,
      ...price,
    }) + inputCredits(usage.nextStepEstimatedInput);
  if (!Number.isFinite(committedCredits)) return null;
  return {
    cappedMaxOutput,
    committedCredits,
    inputCredits,
    reservedCredits: budget.reservedCredits,
    stepOutputCredits,
    usage,
  };
}

/**
 * Decide how much of the held reservation the next step may spend.
 *
 * Every step after the first is priced at its replayed input plus its output
 * cap spent on both output and reasoning. A tool step (`full` or `tool`) runs
 * only if, after its worst case, the hold still covers the final answer: the
 * replayed prompt grown by that step's output and a tool-result allowance,
 * plus `FINAL_ANSWER_RESERVE_TOKENS` of output and reasoning. The `final`
 * step receives whatever the hold still covers. The first step is sized by
 * preflight, which holds the same final-answer reserve.
 */
export function resolveNextChatStepBudget(
  steps: readonly ChatStepUsageLike[],
  budget: ChatStepCreditBudget,
  { finalStep = false }: { finalStep?: boolean } = {}
): ChatStepBudgetDecision {
  if (!budget.reservedCredits || budget.reservedCredits <= 0) {
    return { kind: 'unbounded' };
  }
  if (steps.length === 0 && !finalStep) return { kind: 'full' };

  const priced = priceChatSteps(steps, budget);
  if (!priced) return { kind: 'stop' };
  const {
    cappedMaxOutput,
    committedCredits,
    inputCredits,
    reservedCredits,
    stepOutputCredits,
    usage,
  } = priced;

  if (!finalStep) {
    const finalOutputTokens = Math.min(
      cappedMaxOutput,
      FINAL_ANSWER_RESERVE_TOKENS
    );
    const toolStepWorstCase = (outputTokens: number) =>
      committedCredits +
      stepOutputCredits(outputTokens) +
      inputCredits(
        usage.nextStepEstimatedInput +
          2 * outputTokens +
          TOOL_RESULT_ALLOWANCE_TOKENS
      ) +
      stepOutputCredits(finalOutputTokens);
    if (toolStepWorstCase(cappedMaxOutput) <= reservedCredits) {
      return { kind: 'full' };
    }
    const fixedCredits = toolStepWorstCase(0);
    const creditsPerToolToken = stepOutputCredits(1) + inputCredits(2);
    if (
      Number.isFinite(fixedCredits) &&
      Number.isFinite(creditsPerToolToken) &&
      creditsPerToolToken > 0
    ) {
      let toolOutputTokens = Math.min(
        cappedMaxOutput - 1,
        Math.floor((reservedCredits - fixedCredits) / creditsPerToolToken)
      );
      // Absorb floating-point rounding so the priced step never exceeds the hold.
      while (
        toolOutputTokens >= MIN_TOOL_STEP_OUTPUT_TOKENS &&
        toolStepWorstCase(toolOutputTokens) > reservedCredits
      ) {
        toolOutputTokens -= 1;
      }
      if (toolOutputTokens >= MIN_TOOL_STEP_OUTPUT_TOKENS) {
        return { kind: 'tool', maxOutputTokens: toolOutputTokens };
      }
    }
  }

  const remainingCredits = reservedCredits - committedCredits;
  const creditsPerOutputToken = stepOutputCredits(1);
  if (
    remainingCredits <= 0 ||
    !Number.isFinite(creditsPerOutputToken) ||
    creditsPerOutputToken <= 0
  ) {
    return { kind: 'stop' };
  }

  let maxOutputTokens = Math.min(
    cappedMaxOutput,
    Math.floor(remainingCredits / creditsPerOutputToken)
  );
  // Absorb floating-point rounding so the priced step never exceeds the hold.
  while (
    maxOutputTokens > 0 &&
    committedCredits + stepOutputCredits(maxOutputTokens) > reservedCredits
  ) {
    maxOutputTokens -= 1;
  }
  if (maxOutputTokens < minFinalAnswerOutputTokens(cappedMaxOutput)) {
    return { kind: 'stop' };
  }
  return { kind: 'final', maxOutputTokens };
}

/**
 * True when the hold cannot afford another step at the preflight output cap,
 * without the final-answer reserve. Use it as the stop condition only for
 * loops that cannot shrink a step.
 */
export function hasExhaustedChatCreditBudget(
  steps: readonly ChatStepUsageLike[],
  budget: ChatStepCreditBudget
): boolean {
  if (!budget.reservedCredits || budget.reservedCredits <= 0) return false;
  if (steps.length === 0) return false;
  // Fail closed if a reservation exists without complete pricing metadata.
  const priced = priceChatSteps(steps, budget);
  if (!priced) return true;
  return (
    priced.committedCredits + priced.stepOutputCredits(priced.cappedMaxOutput) >
    priced.reservedCredits
  );
}

export type ChatFinalAnswerStepLimit = {
  toolChoice: 'none';
  activeTools: never[];
  maxOutputTokens?: number;
};

/**
 * Credit guard for tool loops that finish with a tools-disabled answer. Use
 * `stopWhen` and `limitStep` together: the stop condition only admits reduced
 * steps because `limitStep` applies those reductions. With `maxSteps` (the
 * loop's step-count stop), the last allowed step is always the final answer.
 */
export function createChatCreditStepGuard(
  budget: ChatStepCreditBudget,
  { maxSteps }: { maxSteps?: number } = {}
) {
  const isLastStep = (steps: readonly ChatStepUsageLike[]) =>
    maxSteps !== undefined && steps.length + 1 >= maxSteps;
  return {
    stopWhen: ({ steps }: { steps: readonly ChatStepUsageLike[] }) =>
      resolveNextChatStepBudget(steps, budget, {
        finalStep: isLastStep(steps),
      }).kind === 'stop',
    limitStep<T extends object>(
      steps: readonly ChatStepUsageLike[],
      settings: T | undefined
    ):
      | T
      | (Omit<T, 'maxOutputTokens'> & { maxOutputTokens: number })
      | (Omit<T, keyof ChatFinalAnswerStepLimit> & ChatFinalAnswerStepLimit)
      | undefined {
      const finalStep = isLastStep(steps);
      const decision = resolveNextChatStepBudget(steps, budget, { finalStep });
      if (decision.kind === 'stop') {
        // stopWhen ends the loop first; never start a step the hold cannot cover.
        throw new Error('Chat credit hold cannot cover another model step.');
      }
      if (decision.kind === 'tool') {
        return {
          ...(settings ?? ({} as T)),
          maxOutputTokens: decision.maxOutputTokens,
        };
      }
      if (decision.kind === 'final' || finalStep) {
        return {
          ...(settings ?? ({} as T)),
          toolChoice: 'none',
          activeTools: [],
          ...(decision.kind === 'final'
            ? { maxOutputTokens: decision.maxOutputTokens }
            : {}),
        };
      }
      return settings;
    },
  };
}
