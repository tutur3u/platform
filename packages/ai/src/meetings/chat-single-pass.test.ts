import { MockLanguageModelV3 } from 'ai/test';
import { afterEach, expect, it, vi } from 'vitest';
import { fastGoogleThinkingConfig } from '../chat/google/reasoning-settings';

const mocks = vi.hoisted(() => ({ model: null as unknown }));
vi.mock('@ai-sdk/google', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ai-sdk/google')>()),
  createGoogleGenerativeAI: () => () => mocks.model,
}));

import { answerMeetChat } from './chat';

const context = {
  title: 'Biology 10A',
  observedAt: '2026-12-03T15:00:00Z',
  timezone: 'Asia/Ho_Chi_Minh',
  participantCount: 2,
  deviceCount: 2,
  participants: [{ displayName: 'An', role: 'host' }],
};

afterEach(() => vi.unstubAllEnvs());

it('answers a single-pass turn in one tool-free call with minimal thinking', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  const calls: Array<{
    tools: number;
    providerOptions: unknown;
    prompt: string;
  }> = [];
  mocks.model = new MockLanguageModelV3({
    doGenerate: async (options) => {
      calls.push({
        tools: options.tools?.length ?? 0,
        providerOptions: options.providerOptions,
        prompt: JSON.stringify(options.prompt),
      });
      return {
        content: [{ type: 'text' as const, text: 'Osmosis moves water.' }],
        finishReason: { unified: 'stop' as const, raw: 'STOP' },
        usage: {
          inputTokens: {
            total: 900,
            noCache: 900,
            cacheRead: 0,
            cacheWrite: 0,
          },
          outputTokens: { total: 8, text: 8, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
  const answer = await answerMeetChat(
    [],
    2048,
    'What is osmosis?',
    {
      id: 'google/gemini-2.5-flash',
      providerModelId: 'gemini-2.5-flash',
      inputPricePerToken: 0.0000003,
      outputPricePerToken: 0.0000025,
      cacheReadPricePerToken: null,
      tieredPricing: false,
    },
    context,
    { singlePass: true }
  );
  expect(answer.text).toBe('Osmosis moves water.');
  expect(calls).toHaveLength(1);
  expect(calls[0]?.tools).toBe(0);
  expect(calls[0]?.providerOptions).toMatchObject({
    google: { thinkingConfig: { thinkingBudget: 0 } },
  });
  // Meeting details travel in the prompt instead of a tool round.
  expect(calls[0]?.prompt).toContain('Biology 10A');
  expect(calls[0]?.prompt).toContain('You have no tools in this answer');
});

it('picks each catalogued model’s lowest thinking and leaves unknown models alone', () => {
  expect(fastGoogleThinkingConfig('google/gemini-2.5-flash')).toEqual({
    thinkingBudget: 0,
  });
  expect(fastGoogleThinkingConfig('gemini-2.5-pro')).toEqual({
    thinkingBudget: 128,
  });
  expect(fastGoogleThinkingConfig('google/gemini-3-flash')).toEqual({
    thinkingLevel: 'minimal',
  });
  expect(fastGoogleThinkingConfig('gemini-3-pro')).toEqual({
    thinkingLevel: 'low',
  });
  expect(fastGoogleThinkingConfig('gemini-2.0-flash')).toBeUndefined();
  expect(fastGoogleThinkingConfig('gemini-99-unknown')).toBeUndefined();
});
