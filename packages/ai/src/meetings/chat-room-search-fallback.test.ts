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
  title: 'Weekly sync',
  observedAt: '2026-12-04T16:00:00Z',
  timezone: 'Asia/Ho_Chi_Minh',
  participantCount: 2,
  deviceCount: 2,
  participants: [{ displayName: 'Lan Pham', role: 'host' }],
};
const usageStep = (input: number, output: number, extra = {}) => ({
  toolCalls: [],
  providerMetadata: {
    google: {
      usageMetadata: {
        promptTokenCount: input,
        candidatesTokenCount: output,
      },
      ...extra,
    },
  },
});
const result = (text: string) => ({
  text,
  sources: [],
  content: [],
  toolCalls: [],
  responseMessages: [],
  steps: [usageStep(100, 20)],
});
const groundingMetadata = { webSearchQueries: ['latest Python release'] };
// Google grounded the question but returned no answer text, as when the
// output budget runs out before any text is written.
const emptyGrounded = () => ({
  ...result(''),
  finishReason: 'length',
  sources: [
    {
      sourceType: 'url',
      url: 'https://www.python.org/downloads/',
      title: 'Python downloads',
    },
  ],
  steps: [usageStep(40, 512, { groundingMetadata })],
  providerMetadata: { google: { groundingMetadata } },
});
const privacy = {
  names: ['Lan Pham'],
  workspaces: ['Acme'],
  projects: [],
  ticketKeys: [],
  identifiers: [],
  quoted: [],
};
const question = '@mira what is the current Python release?';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it('answers an automatic room search whose grounded response has no text', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate
    .mockImplementationOnce(async ({ tools }) => {
      // The tool reports no completed answer, so the model keeps answering.
      expect(await tools.google_search.execute({})).toEqual({
        completed: false,
      });
      return result('');
    })
    .mockResolvedValueOnce(emptyGrounded())
    .mockImplementationOnce(async (input) => {
      // The fallback has no tools, keeps thinking short so text fits its
      // budget, and never promises a search it cannot run.
      expect(input.tools).toEqual({});
      expect(input.providerOptions?.google?.thinkingConfig).toBeDefined();
      expect(input.system).not.toContain('You can search the web');
      expect(input.system).toContain('cannot be verified');
      // The no-web warning belongs to rooms without Search, not this fallback.
      expect(input.system).not.toContain('no live web access');
      return result('Python 3.14 is the current release.');
    });

  const answer = await answerMeetChat([], 2048, question, model, context, {
    automaticSearch: true,
    allowSearch: true,
    searchPrivacy: privacy,
  });

  expect(mocks.generate).toHaveBeenCalledTimes(3);
  expect(answer.text).toBe('Python 3.14 is the current release.');
  expect(answer.searchIssue).toBe('search_grounding_unavailable');
  // The grounded call and the fallback are both metered.
  expect(answer.usage).toMatchObject({
    inputTokens: 240,
    outputTokens: 552,
  });
});

it('keeps room search thinking short so the grounded answer fits the step budget', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate
    .mockImplementationOnce(async ({ tools }) => {
      await tools.google_search.execute({});
      return result('');
    })
    .mockResolvedValueOnce({
      ...emptyGrounded(),
      text: 'Python 3.14 is the latest release.',
      finishReason: 'stop',
    });

  const answer = await answerMeetChat([], 2048, question, model, context, {
    automaticSearch: true,
    allowSearch: true,
    searchPrivacy: privacy,
  });

  const searchRequest = mocks.generate.mock.calls[1]![0];
  expect(searchRequest.providerOptions?.google?.thinkingConfig).toBeDefined();
  expect(answer.text).toContain('Python 3.14 is the latest release.');
  expect(answer.text).toContain('python.org');
});

it('answers an explicit room search whose grounded response has no text', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate
    .mockResolvedValueOnce(emptyGrounded())
    .mockResolvedValueOnce(result('Python 3.14 is the current release.'));

  const answer = await answerMeetChat([], 2048, question, model, context, {
    search: true,
    allowSearch: true,
    searchPrivacy: privacy,
  });

  expect(answer.text).toBe('Python 3.14 is the current release.');
  expect(answer.searchIssue).toBe('search_grounding_unavailable');
});

it('does not answer again after the provider filtered the reply', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate
    .mockImplementationOnce(async ({ tools }) => {
      await tools.google_search.execute({});
      return { ...result(''), finishReason: 'content-filter' };
    })
    .mockResolvedValueOnce(emptyGrounded());

  const answer = await answerMeetChat([], 2048, question, model, context, {
    automaticSearch: true,
    allowSearch: true,
    searchPrivacy: privacy,
  });

  expect(mocks.generate).toHaveBeenCalledTimes(2);
  expect(answer.finishReason).toBe('content-filter');
  expect(answer.text).toBe('');
});
