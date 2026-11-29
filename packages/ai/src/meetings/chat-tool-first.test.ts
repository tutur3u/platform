import { MockLanguageModelV3 } from 'ai/test';
import { afterEach, expect, it, vi } from 'vitest';
import { readPlanDefaultModels } from '../chat/google/plan-default-budget-fixtures';

const mocks = vi.hoisted(() => ({ model: null as unknown }));
vi.mock('@ai-sdk/google', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ai-sdk/google')>()),
  createGoogleGenerativeAI: () => () => mocks.model,
}));

import { answerMeetChat } from './chat';

const context = {
  title: 'Standup',
  observedAt: '2026-11-29T15:00:00Z',
  timezone: 'Asia/Ho_Chi_Minh',
  participantCount: 2,
  deviceCount: 2,
  participants: [],
};

const usage = (input: number, output: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: output, text: output, reasoning: 0 },
});

/** Calls a tool whenever one may be called; answers in text only when none may. */
function toolEagerModel() {
  return new MockLanguageModelV3({
    doGenerate: async (options) => {
      const toolsAllowed =
        (options.tools?.length ?? 0) > 0 && options.toolChoice?.type !== 'none';
      return toolsAllowed
        ? {
            content: [
              {
                type: 'tool-call' as const,
                toolCallId: `call-${options.prompt.length}`,
                toolName: 'get_current_time',
                input: '{}',
              },
            ],
            finishReason: { unified: 'tool-calls' as const, raw: 'STOP' },
            usage: usage(1_000, 20),
            warnings: [],
          }
        : {
            content: [{ type: 'text' as const, text: 'It is Sunday evening.' }],
            finishReason: { unified: 'stop' as const, raw: 'STOP' },
            usage: usage(1_200, 10),
            warnings: [],
          };
    },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each(readPlanDefaultModels())(
  'Meet chat on $id answers in text after tool-first steps',
  async (planModel) => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
    const languageModel = toolEagerModel();
    mocks.model = languageModel;

    const answer = await answerMeetChat(
      [],
      900,
      'what day is today?',
      {
        id: planModel.id,
        providerModelId: planModel.id.replace(/^google\//, ''),
        inputPricePerToken: planModel.inputPricePerToken,
        outputPricePerToken: planModel.outputPricePerToken,
        cacheReadPricePerToken: null,
        tieredPricing: false,
      },
      context,
      { allowSearch: false }
    );

    expect(answer.text).toContain('It is Sunday evening.');
    const calls = languageModel.doGenerateCalls;
    expect(calls).toHaveLength(3);
    expect(calls.at(-1)?.toolChoice).toEqual({ type: 'none' });
  }
);
