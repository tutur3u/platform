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
const result = () => ({
  text: 'Answer',
  sources: [],
  content: [],
  toolCalls: [],
  responseMessages: [],
  steps: [usageStep(100, 20)],
});
const roomSearch = {
  automaticSearch: true,
  allowSearch: true,
  searchPrivacy: {
    names: ['Lan Pham'],
    workspaces: ['Acme'],
    projects: [],
    ticketKeys: [],
    identifiers: [],
    quoted: ['earlier room message about the budget'],
  },
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('offers room Mira the google_search tool and a prompt that allows search', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue(result());
  await answerMeetChat(
    [],
    900,
    '@mira gia co phieu cua google la bao nhieu',
    model,
    context,
    roomSearch
  );
  const input = mocks.generate.mock.calls[0]![0];
  expect(input.tools).toHaveProperty('google_search');
  expect(input.system).toContain('You can search the web');
  expect(input.system).toContain('stock quotes');
  expect(input.system).not.toMatch(/access outside information/u);
  expect(input.system).not.toMatch(/cannot (?:search|browse)/iu);
});

it('posts the grounded room answer with its sources and meters the search', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  const groundingMetadata = { webSearchQueries: ['GOOGL stock price'] };
  mocks.generate
    .mockImplementationOnce(async ({ tools, stopWhen }) => {
      expect(await tools.google_search.execute({})).toEqual({
        completed: true,
      });
      // Generation stops at the grounded step.
      expect(
        stopWhen.some((stop: (input: { steps: unknown[] }) => boolean) =>
          stop({ steps: [] })
        )
      ).toBe(true);
      return result();
    })
    .mockResolvedValueOnce({
      ...result(),
      text: 'GOOGL trades near $320 [1].',
      sources: [
        {
          sourceType: 'url',
          url: 'https://finance.example.com/googl',
          title: 'GOOGL quote',
        },
      ],
      steps: [usageStep(40, 10, { groundingMetadata })],
      providerMetadata: { google: { groundingMetadata } },
    });

  const answer = await answerMeetChat(
    [],
    900,
    '@mira what is the GOOGL stock price?',
    model,
    context,
    roomSearch
  );

  expect(mocks.generate).toHaveBeenCalledTimes(2);
  const searchRequest = mocks.generate.mock.calls[1]![0];
  expect(JSON.parse(searchRequest.prompt)).toEqual({
    query: 'what is the GOOGL stock price?',
  });
  expect(searchRequest.tools.google_search.type).toBe('provider');
  expect(answer.text).toContain('GOOGL trades near $320');
  expect(answer.text).toContain(
    '[GOOGL quote](<https://finance.example.com/googl>)'
  );
  expect(answer).not.toHaveProperty('grounding');
  expect(answer.searchCount).toBe(1);
  expect(answer.usage).toMatchObject({ inputTokens: 140, outputTokens: 30 });
});

it('never sends a room question naming a participant to Search', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockImplementationOnce(async ({ tools }) => {
    expect(await tools.google_search.execute({})).toEqual({
      completed: false,
    });
    return result();
  });
  const answer = await answerMeetChat(
    [],
    900,
    'What is Lan Pham salary?',
    model,
    context,
    roomSearch
  );
  expect(mocks.generate).toHaveBeenCalledOnce();
  expect(answer.searchIssue).toBe('search_private_detail');
});

it('withholds the tool when credits do not cover the search reserve', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue(result());
  await answerMeetChat([], 900, 'GOOGL price?', model, context, {
    ...roomSearch,
    allowSearch: false,
  });
  const input = mocks.generate.mock.calls[0]![0];
  expect(input.tools).not.toHaveProperty('google_search');
  expect(input.system).not.toContain('You can search the web');
});

it('keeps attendee voice answers without search', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue(result());
  await answerMeetChat([], 900, 'GOOGL price?', model, context, {
    ...roomSearch,
    audience: 'attendee',
  });
  expect(mocks.generate.mock.calls[0]![0].tools).not.toHaveProperty(
    'google_search'
  );
});

const otherAttendee = {
  body: 'the Falcon acquisition closes next Friday at noon',
  displayName: 'Bob Tran',
};

it('never copies another attendee’s room message into a search', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockImplementationOnce(async ({ tools }) => {
    expect(await tools.google_search.execute({})).toEqual({
      completed: false,
    });
    return result();
  });
  const answer = await answerMeetChat(
    [otherAttendee],
    900,
    '@mira is the Falcon acquisition closes next Friday at noon true?',
    model,
    context,
    roomSearch
  );
  // The guard stopped the question before any grounding request.
  expect(mocks.generate).toHaveBeenCalledOnce();
  expect(answer.searchIssue).toBe('search_private_detail');
});

it('searches with the question alone, never the room history', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate
    .mockImplementationOnce(async ({ tools }) => {
      await tools.google_search.execute({});
      return result();
    })
    .mockResolvedValueOnce({
      ...result(),
      text: 'Hanoi is 24°C.',
      sources: [
        { sourceType: 'url', url: 'https://weather.example.com', title: 'W' },
      ],
      steps: [
        usageStep(10, 5, {
          groundingMetadata: { webSearchQueries: ['Hanoi weather today'] },
        }),
      ],
    });
  await answerMeetChat(
    [otherAttendee],
    900,
    '@mira what is the weather in Hanoi today?',
    model,
    context,
    roomSearch
  );
  const searchRequest = mocks.generate.mock.calls[1]![0];
  expect(JSON.parse(searchRequest.prompt)).toEqual({
    query: 'what is the weather in Hanoi today?',
  });
  expect(searchRequest.prompt).not.toContain('Falcon');
  expect(searchRequest).not.toHaveProperty('messages');
});

it('discards a grounded answer when Google’s own query leaks room chat', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate
    .mockImplementationOnce(async ({ tools }) => {
      expect(await tools.google_search.execute({})).toEqual({
        completed: false,
      });
      return { ...result(), text: 'I could not verify that.' };
    })
    .mockResolvedValueOnce({
      ...result(),
      text: 'Leaked answer',
      sources: [
        { sourceType: 'url', url: 'https://news.example.com', title: 'N' },
      ],
      steps: [
        usageStep(10, 5, {
          groundingMetadata: {
            webSearchQueries: ['Falcon acquisition closes next Friday at noon'],
          },
        }),
      ],
    });
  const answer = await answerMeetChat(
    [otherAttendee],
    900,
    '@mira what deals close this week?',
    model,
    context,
    roomSearch
  );
  expect(answer.searchIssue).toBe('search_withheld');
  expect(answer.text).not.toContain('Leaked answer');
  expect(answer.text).toContain('I could not verify that.');
});
