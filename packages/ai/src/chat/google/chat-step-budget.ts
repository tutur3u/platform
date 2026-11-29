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
 * What the held credits allow for the next model step.
 * - `unbounded`: no hold backs this turn, so no per-step credit guard applies.
 * - `full`: a step at the preflight output cap, tools included, fits the hold.
 * - `final`: only a tools-disabled answer capped at `maxOutputTokens` fits.
 * - `stop`: not even a minimal final answer fits; end the turn.
 */
export type ChatStepBudgetDecision =
  | { kind: 'unbounded' }
  | { kind: 'full' }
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

/**
 * Decide how much of the held reservation the next step may spend.
 *
 * Every non-stop decision keeps `spent + nextInput + 2 * stepOutputCap` priced
 * credits within `reservedCredits`, where output and reasoning are each
 * assumed to reach the step's output cap. The first step is sized by preflight.
 */
export function resolveNextChatStepBudget(
  steps: readonly ChatStepUsageLike[],
  budget: ChatStepCreditBudget
): ChatStepBudgetDecision {
  if (!budget.reservedCredits || budget.reservedCredits <= 0) {
    return { kind: 'unbounded' };
  }
  if (steps.length === 0) return { kind: 'full' };

  // Fail closed if a reservation exists without complete pricing metadata.
  const { inputPricePerToken, outputPricePerToken, cappedMaxOutput } = budget;
  if (
    inputPricePerToken == null ||
    outputPricePerToken == null ||
    !cappedMaxOutput ||
    cappedMaxOutput <= 0
  ) {
    return { kind: 'stop' };
  }

  const markupMultiplier = budget.markupMultiplier ?? 1.0;
  const price = { inputPricePerToken, outputPricePerToken, markupMultiplier };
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

  const committedCredits =
    estimateTokenCredits({
      inputTokens: totalInput,
      outputTokens: totalOutput,
      reasoningTokens: totalReasoning,
      ...price,
    }) +
    estimateTokenCredits({ inputTokens: nextStepEstimatedInput, ...price });
  const reservedCredits = budget.reservedCredits;
  const stepOutputCredits = (outputTokens: number) =>
    estimateTokenCredits({
      outputTokens,
      reasoningTokens: outputTokens,
      ...price,
    });

  if (!Number.isFinite(committedCredits)) return { kind: 'stop' };
  if (
    committedCredits + stepOutputCredits(cappedMaxOutput) <=
    reservedCredits
  ) {
    return { kind: 'full' };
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
    cappedMaxOutput - 1,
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
 * True when the hold cannot afford another full step at the preflight output
 * cap. Use it as the stop condition only for loops that cannot shrink a step.
 */
export function hasExhaustedChatCreditBudget(
  steps: readonly ChatStepUsageLike[],
  budget: ChatStepCreditBudget
): boolean {
  const decision = resolveNextChatStepBudget(steps, budget);
  return decision.kind === 'final' || decision.kind === 'stop';
}

export type ChatFinalAnswerStepLimit = {
  toolChoice: 'none';
  activeTools: never[];
  maxOutputTokens: number;
};

/**
 * Credit guard for tool loops that may finish with a bounded, tools-disabled
 * answer. Use `stopWhen` and `limitStep` together: the stop condition only
 * admits a reduced step because `limitStep` applies that reduction.
 */
export function createChatCreditStepGuard(budget: ChatStepCreditBudget) {
  return {
    stopWhen: ({ steps }: { steps: readonly ChatStepUsageLike[] }) =>
      resolveNextChatStepBudget(steps, budget).kind === 'stop',
    limitStep<T extends object>(
      steps: readonly ChatStepUsageLike[],
      settings: T | undefined
    ):
      | T
      | (Omit<T, keyof ChatFinalAnswerStepLimit> & ChatFinalAnswerStepLimit)
      | undefined {
      const decision = resolveNextChatStepBudget(steps, budget);
      if (decision.kind === 'stop') {
        // stopWhen ends the loop first; never start a step the hold cannot cover.
        throw new Error('Chat credit hold cannot cover another model step.');
      }
      if (decision.kind !== 'final') return settings;
      return {
        ...(settings ?? ({} as T)),
        toolChoice: 'none',
        activeTools: [],
        maxOutputTokens: decision.maxOutputTokens,
      };
    },
  };
}
