import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: mocks.generate,
}));

import { answerMeetChat } from './chat';

const model = {
  id: 'google/gemini-3.1-flash-lite',
  providerModelId: 'gemini-3.1-flash-lite',
  inputPricePerToken: 0.25 / 1e6,
  outputPricePerToken: 1.5 / 1e6,
  cacheReadPricePerToken: null,
  tieredPricing: false,
};
const context = {
  title: 'Test',
  observedAt: '2026-12-04T04:00:00Z',
  timezone: 'Asia/Ho_Chi_Minh',
  participantCount: 2,
  deviceCount: 2,
  participants: [],
};
const result = () => ({
  text: 'Answer',
  sources: [],
  content: [],
  toolCalls: [],
  responseMessages: [],
  steps: [
    {
      toolCalls: [],
      providerMetadata: {
        google: {
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 },
        },
      },
    },
  ],
});
type StepCheck = (input: { steps: unknown[] }) => boolean;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

/** Both answers are admitted for search; only the single pass forgoes it. */
const ask = (singlePass: boolean) =>
  answerMeetChat([], 900, 'When is EduFest?', model, context, {
    audience: 'private',
    automaticSearch: true,
    allowSearch: true,
    singlePass,
  });

it('keeps a single-pass answer to one tool-free step, without search', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue(result());
  await ask(true);
  expect(mocks.generate).toHaveBeenCalledTimes(1);
  const input = mocks.generate.mock.calls[0]![0];
  expect(input.tools).toEqual({});
  const [steps] = input.stopWhen as StepCheck[];
  expect(steps!({ steps: [{}] })).toBe(true);
  expect(input.prepareStep({ stepNumber: 0 })).toEqual({ toolChoice: 'none' });
  expect(input.system).toContain('You have no tools in this answer');
  expect(input.system).not.toContain('google_search');
});

it('keeps search and its grounding stop for an answer that is not single-pass', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue(result());
  await ask(false);
  const input = mocks.generate.mock.calls[0]![0];
  expect(input.tools).toHaveProperty('google_search');
  const [steps, grounded] = input.stopWhen as StepCheck[];
  expect(steps!({ steps: [{}] })).toBe(false);
  expect(steps!({ steps: [{}, {}, {}] })).toBe(true);
  expect(grounded).toBeTypeOf('function');
  expect(input.system).toContain('call google_search');
  expect(input.system).not.toContain('You have no tools in this answer');
});
