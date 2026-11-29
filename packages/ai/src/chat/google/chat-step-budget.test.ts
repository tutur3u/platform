import { estimateTokenCredits } from '@tuturuuu/ai/credits/cap-output-tokens';
import { stepCountIs, streamText, tool } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  type ChatStepCreditBudget,
  type ChatStepUsageLike,
  createChatCreditStepGuard,
  hasExhaustedChatCreditBudget,
  MIN_FINAL_ANSWER_OUTPUT_TOKENS,
  minFinalAnswerOutputTokens,
  resolveNextChatStepBudget,
} from './chat-step-budget';

// Gemini 3.5 Flash Lite gateway prices on the Free plan (4,096 output cap).
const FLASH_LITE_PRICES = {
  inputPricePerToken: 0.0000003,
  outputPricePerToken: 0.0000025,
  markupMultiplier: 1,
};
const FREE_CAP = 4096;

/** Hold sized the way preflight sizes it: one step of input plus capped output and reasoning. */
function oneStepHold(estimatedInputTokens: number, cap = FREE_CAP) {
  return Math.ceil(
    estimateTokenCredits({
      inputTokens: estimatedInputTokens,
      outputTokens: cap,
      reasoningTokens: cap,
      ...FLASH_LITE_PRICES,
    })
  );
}

function freeBudget(reservedCredits = oneStepHold(100)): ChatStepCreditBudget {
  return { cappedMaxOutput: FREE_CAP, reservedCredits, ...FLASH_LITE_PRICES };
}

const toolStep: ChatStepUsageLike = {
  toolResults: [{ output: { ok: true }, toolName: 'no_action_needed' }],
  usage: {
    inputTokens: 15_000,
    outputTokens: 240,
    outputTokenDetails: { reasoningTokens: 200 },
  },
};

function spentCredits(steps: readonly ChatStepUsageLike[]) {
  return steps.reduce(
    (sum, step) =>
      sum +
      estimateTokenCredits({
        inputTokens: step.usage?.inputTokens ?? 0,
        outputTokens: step.usage?.outputTokens ?? 0,
        reasoningTokens: step.usage?.outputTokenDetails?.reasoningTokens ?? 0,
        ...FLASH_LITE_PRICES,
      }),
    0
  );
}

describe('resolveNextChatStepBudget', () => {
  it('admits a tools-disabled final answer after a tool step on a one-step hold', () => {
    const budget = freeBudget();

    // The full-step check alone ends the turn before any text is produced.
    expect(hasExhaustedChatCreditBudget([toolStep], budget)).toBe(true);

    const decision = resolveNextChatStepBudget([toolStep], budget);
    expect(decision.kind).toBe('final');
    if (decision.kind !== 'final') return;
    expect(decision.maxOutputTokens).toBeGreaterThanOrEqual(
      MIN_FINAL_ANSWER_OUTPUT_TOKENS
    );
    expect(decision.maxOutputTokens).toBeLessThan(FREE_CAP);

    const guard = createChatCreditStepGuard(budget);
    expect(guard.stopWhen({ steps: [toolStep] })).toBe(false);
    expect(
      guard.limitStep([toolStep], {
        activeTools: ['search_tools', 'no_action_needed'],
        toolChoice: 'required' as const,
      })
    ).toEqual({
      activeTools: [],
      maxOutputTokens: decision.maxOutputTokens,
      toolChoice: 'none',
    });
  });

  it('keeps worst-case spend of the final step within the hold', () => {
    for (const inputTokens of [500, 5_000, 15_000, 25_000, 30_000]) {
      for (const reservedCredits of [60, 120, oneStepHold(100), 400]) {
        const step: ChatStepUsageLike = {
          ...toolStep,
          usage: { ...toolStep.usage, inputTokens },
        };
        const budget = freeBudget(reservedCredits);
        const decision = resolveNextChatStepBudget([step], budget);
        if (decision.kind === 'stop') continue;
        const cap =
          decision.kind === 'final' || decision.kind === 'tool'
            ? decision.maxOutputTokens
            : FREE_CAP;
        // Worst case: the next prompt is the estimated replay and the model
        // spends the whole cap on both output and reasoning.
        const nextInput =
          inputTokens +
          (step.usage?.outputTokens ?? 0) +
          (step.usage?.outputTokenDetails?.reasoningTokens ?? 0) +
          Math.ceil(JSON.stringify(step.toolResults).length / 3);
        const worstCaseTotal =
          spentCredits([step]) +
          estimateTokenCredits({
            inputTokens: nextInput,
            outputTokens: cap,
            reasoningTokens: cap,
            ...FLASH_LITE_PRICES,
          });
        expect(worstCaseTotal).toBeLessThanOrEqual(reservedCredits);
      }
    }
  });

  it('allows full tool steps while the hold covers them', () => {
    expect(resolveNextChatStepBudget([toolStep], freeBudget(1_000))).toEqual({
      kind: 'full',
    });
    expect(hasExhaustedChatCreditBudget([toolStep], freeBudget(1_000))).toBe(
      false
    );
  });

  it('stops when not even a minimal final answer fits', () => {
    const budget = freeBudget(100);
    expect(resolveNextChatStepBudget([toolStep], budget)).toEqual({
      kind: 'stop',
    });
    const guard = createChatCreditStepGuard(budget);
    expect(guard.stopWhen({ steps: [toolStep] })).toBe(true);
    expect(() => guard.limitStep([toolStep], { activeTools: [] })).toThrow();
  });

  it('scales the final-answer floor down for small plan output caps', () => {
    expect(minFinalAnswerOutputTokens(4096)).toBe(
      MIN_FINAL_ANSWER_OUTPUT_TOKENS
    );
    expect(minFinalAnswerOutputTokens(64)).toBe(32);
    expect(minFinalAnswerOutputTokens(1)).toBe(1);

    const smallCap = { ...freeBudget(0), cappedMaxOutput: 64 };
    const committed =
      spentCredits([toolStep]) +
      estimateTokenCredits({
        inputTokens:
          15_000 +
          240 +
          200 +
          Math.ceil(JSON.stringify(toolStep.toolResults).length / 3),
        ...FLASH_LITE_PRICES,
      });
    const holdFor = (tokens: number) =>
      committed +
      estimateTokenCredits({
        outputTokens: tokens,
        reasoningTokens: tokens,
        ...FLASH_LITE_PRICES,
      });
    expect(
      resolveNextChatStepBudget([toolStep], {
        ...smallCap,
        reservedCredits: holdFor(40),
      })
    ).toEqual({ kind: 'final', maxOutputTokens: 40 });
    expect(
      resolveNextChatStepBudget([toolStep], {
        ...smallCap,
        reservedCredits: holdFor(20),
      })
    ).toEqual({ kind: 'stop' });
  });

  it('fails closed when a held turn lacks pricing or an output cap', () => {
    for (const missing of [
      { inputPricePerToken: null },
      { outputPricePerToken: null },
      { inputPricePerToken: undefined },
      { cappedMaxOutput: null },
      { cappedMaxOutput: 0 },
      { markupMultiplier: 0.5 },
    ]) {
      const budget = { ...freeBudget(10_000), ...missing };
      expect(resolveNextChatStepBudget([toolStep], budget)).toEqual({
        kind: 'stop',
      });
      expect(hasExhaustedChatCreditBudget([toolStep], budget)).toBe(true);
    }
  });

  it('leaves the first step to preflight and unheld turns unguarded', () => {
    expect(resolveNextChatStepBudget([], freeBudget())).toEqual({
      kind: 'full',
    });
    expect(
      resolveNextChatStepBudget([toolStep], {
        cappedMaxOutput: null,
        inputPricePerToken: null,
      })
    ).toEqual({ kind: 'unbounded' });
    const guard = createChatCreditStepGuard({ cappedMaxOutput: null });
    const settings = { activeTools: ['search_tools'] };
    expect(guard.limitStep([toolStep], settings)).toBe(settings);
  });
});

type StreamPart =
  Awaited<
    ReturnType<MockLanguageModelV3['doStream']>
  >['stream'] extends ReadableStream<infer Part>
    ? Part
    : never;

function streamOf(parts: StreamPart[]) {
  return new ReadableStream<StreamPart>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

const toolCallTurn: StreamPart[] = [
  { type: 'stream-start', warnings: [] },
  {
    type: 'tool-call',
    toolCallId: 'call-1',
    toolName: 'no_action_needed',
    input: JSON.stringify({ reason: 'Pure conversational response' }),
  },
  {
    type: 'finish',
    finishReason: { unified: 'tool-calls', raw: 'STOP' },
    usage: {
      inputTokens: {
        total: 15_000,
        noCache: 15_000,
        cacheRead: 0,
        cacheWrite: 0,
      },
      outputTokens: { total: 240, text: 40, reasoning: 200 },
    },
  },
];

const textTurn: StreamPart[] = [
  { type: 'stream-start', warnings: [] },
  { type: 'text-start', id: 't1' },
  { type: 'text-delta', id: 't1', delta: 'Hi there!' },
  { type: 'text-end', id: 't1' },
  {
    type: 'finish',
    finishReason: { unified: 'stop', raw: 'STOP' },
    usage: {
      inputTokens: {
        total: 15_300,
        noCache: 15_300,
        cacheRead: 0,
        cacheWrite: 0,
      },
      outputTokens: { total: 10, text: 10, reasoning: 0 },
    },
  },
];

function toolThenTextModel() {
  let call = 0;
  return new MockLanguageModelV3({
    doStream: async () => ({
      stream: streamOf(call++ === 0 ? toolCallTurn : textTurn),
    }),
  });
}

const tools = {
  no_action_needed: tool({
    inputSchema: z.object({ reason: z.string() }),
    execute: async () => ({ ok: true }),
  }),
};

describe('tool loop under a one-step credit hold', () => {
  it('answers with text after a tool step, with tools disabled and a capped output', async () => {
    const budget = freeBudget();
    const guard = createChatCreditStepGuard(budget);
    const model = toolThenTextModel();

    const result = streamText({
      model,
      prompt: 'hello',
      maxOutputTokens: FREE_CAP,
      tools,
      toolChoice: 'auto',
      stopWhen: [stepCountIs(25), guard.stopWhen],
      prepareStep: ({ steps }) =>
        guard.limitStep(steps, {
          activeTools: ['no_action_needed' as const],
        }),
    });

    expect(await result.text).toBe('Hi there!');
    expect(await result.finishReason).toBe('stop');
    const steps = await result.steps;
    expect(steps).toHaveLength(2);

    const [firstCall, finalCall] = model.doStreamCalls;
    expect(firstCall?.maxOutputTokens).toBe(FREE_CAP);
    expect(firstCall?.tools?.map((t) => t.name)).toEqual(['no_action_needed']);
    expect(finalCall?.tools ?? []).toEqual([]);
    expect(finalCall?.maxOutputTokens).toBeGreaterThanOrEqual(
      MIN_FINAL_ANSWER_OUTPUT_TOKENS
    );
    expect(finalCall?.maxOutputTokens).toBeLessThan(FREE_CAP);

    // Settled usage stays within the hold.
    const settled = steps.reduce(
      (sum, step) =>
        sum +
        estimateTokenCredits({
          inputTokens: step.usage.inputTokens ?? 0,
          outputTokens: step.usage.outputTokens ?? 0,
          reasoningTokens: step.usage.outputTokenDetails?.reasoningTokens ?? 0,
          ...FLASH_LITE_PRICES,
        }),
      0
    );
    expect(settled).toBeLessThanOrEqual(budget.reservedCredits ?? 0);
  });

  it('ends after the tool step without text under the full-step stop alone', async () => {
    const budget = freeBudget();
    const model = toolThenTextModel();

    const result = streamText({
      model,
      prompt: 'hello',
      maxOutputTokens: FREE_CAP,
      tools,
      stopWhen: [
        stepCountIs(25),
        ({ steps }) => hasExhaustedChatCreditBudget(steps, budget),
      ],
    });

    expect(await result.text).toBe('');
    expect(await result.finishReason).toBe('tool-calls');
    expect(model.doStreamCalls).toHaveLength(1);
  });
});
