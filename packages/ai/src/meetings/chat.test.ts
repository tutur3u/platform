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
  observedAt: '2026-09-09T04:00:00Z',
  timezone: 'Asia/Ho_Chi_Minh',
  participantCount: 2,
  deviceCount: 3,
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
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
it('provides live tools, truthful time context, and a bounded generation loop', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue(result());
  const answer = await answerMeetChat(
    [],
    900,
    'what day is today?',
    model,
    context
  );
  const input = mocks.generate.mock.calls[0]![0];
  expect(input.tools).not.toHaveProperty('select_workspace_tools');
  expect(input.tools).toHaveProperty('get_current_time');
  expect(input.tools).toHaveProperty('get_meeting_context');
  expect(input.tools).not.toHaveProperty('google_search');
  expect(input.system).not.toContain('google_search');
  expect(input.maxOutputTokens).toBe(225);
  expect(input.messages[0].content).toContain('currentUtc');
  expect(input.prepareStep({ stepNumber: 2 })).toMatchObject({
    toolChoice: 'none',
  });
  expect(answer.privateResult).toBe(false);
});
it('keeps pending workspace approvals private even if no normal tool-call list is emitted', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue({
    ...result(),
    content: [
      {
        type: 'tool-approval-request',
        approvalId: 'approval',
        toolCall: { toolName: 'create_task', input: { name: 'Test' } },
      },
    ],
  });
  const workspaceTools = {
    create_task: { inputSchema: {}, execute: vi.fn() },
  } as never;
  const answer = await answerMeetChat(
    [],
    900,
    'create a task',
    model,
    context,
    { workspaceTools }
  );
  const input = mocks.generate.mock.calls[0]![0];
  expect(input.toolApproval({ toolCall: { toolName: 'create_task' } })).toBe(
    'user-approval'
  );
  expect(answer.privateResult).toBe(true);
  expect(answer.approvals).toEqual([
    { id: 'approval', toolName: 'create_task', input: { name: 'Test' } },
  ]);
});
it('disables web search when continuing private workspace data and keeps the result private', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue(result());
  const answer = await answerMeetChat([], 900, 'summarize', model, context, {
    messages: [{ role: 'user', content: 'Private result' }],
    search: true,
  });
  expect(mocks.generate).toHaveBeenCalledOnce();
  expect(mocks.generate.mock.calls[0]![0].tools).not.toHaveProperty(
    'google_search'
  );
  expect(answer.privateResult).toBe(true);
});
it('appends only provider-returned web sources', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue({
    ...result(),
    sources: [
      {
        sourceType: 'url',
        url: 'https://example.com/info',
        title: 'Official information',
      },
      { sourceType: 'url', url: 'javascript:alert(1)', title: 'Bad' },
      { sourceType: 'url', url: 'https://[bad' },
    ],
  });
  const answer = await answerMeetChat([], 900, 'lookup', model, context);
  expect(answer.text).toContain(
    '[Official information](<https://example.com/info>)'
  );
  expect(answer.text).not.toContain('javascript:');
});

it('reports an explicit search with no grounded sources without asking the answering model', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValueOnce({ ...result(), text: 'Unverified' });
  const answer = await answerMeetChat([], 900, 'RMIT news', model, context, {
    search: true,
  });
  expect(mocks.generate).toHaveBeenCalledOnce();
  expect(answer.text).toContain('did not return verified sources');
  expect(answer.text).not.toContain('Unverified');
  expect(answer.usage.inputTokens).toBe(100);
});

it('keeps private audience rules explicit and gives the model no search tool', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue(result());
  await answerMeetChat(
    [],
    900,
    'what is a personal loan?',
    model,
    { ...context, title: 'Personal conversation' },
    { audience: 'private' }
  );
  const input = mocks.generate.mock.calls[0]![0];
  expect(input.system).toContain('Never publish to room chat');
  expect(input.tools).not.toHaveProperty('get_meeting_context');
  expect(input.tools).not.toHaveProperty('google_search');
  expect(mocks.generate).toHaveBeenCalledOnce();
});

it('answers an explicit search from Google alone, with only the question', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValueOnce({
    ...result(),
    text: 'Grounded public answer',
    sources: [
      {
        sourceType: 'url',
        id: 'ref',
        url: 'https://example.com/info',
        title: 'Source',
      },
    ],
  });
  const answer = await answerMeetChat(
    [{ body: 'Private planning note from the room', displayName: 'Lan' }],
    900,
    '@mira Public organization',
    model,
    context,
    { search: true }
  );
  expect(mocks.generate).toHaveBeenCalledOnce();
  const input = mocks.generate.mock.calls[0]![0];
  expect(Object.keys(input.tools)).toEqual(['google_search']);
  expect(JSON.parse(input.prompt)).toEqual({ query: 'Public organization' });
  expect(JSON.stringify(input)).not.toContain('Private planning note');
  expect(answer.text).toContain('Grounded public answer');
  expect(answer.text).toContain('https://example.com/info');
  expect(answer.privateResult).toBe(false);
  expect(answer).not.toHaveProperty('searchIssue');
});

it.each([
  ['a participant name', 'who is Lan Pham', {}],
  [
    'text copied from room chat',
    'the Hanoi warehouse lease budget numbers',
    {},
  ],
])(
  'answers without the web and reports a question with %s',
  async (_, question) => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
    mocks.generate.mockResolvedValue(result());
    const answer = await answerMeetChat(
      [
        {
          body: 'Our the Hanoi warehouse lease budget numbers are final',
          displayName: 'Lan Pham',
        },
      ],
      900,
      question,
      model,
      {
        ...context,
        participants: [{ displayName: 'Lan Pham', role: 'member' }],
      },
      { search: true }
    );
    expect(mocks.generate).toHaveBeenCalledOnce();
    expect(mocks.generate.mock.calls[0]![0].tools).not.toHaveProperty(
      'google_search'
    );
    expect(answer.searchIssue).toBe('search_private_detail');
  }
);

it('runs no search without the explicit request, whatever the question asks', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue(result());
  await answerMeetChat(
    [],
    900,
    'search Google for the latest RMIT news',
    model,
    context,
    { allowSearch: true }
  );
  expect(mocks.generate).toHaveBeenCalledOnce();
  expect(mocks.generate.mock.calls[0]![0].tools).not.toHaveProperty(
    'google_search'
  );
});

it('leaves an unanswerable empty generation empty for the server error path', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue({
    ...result(),
    text: '',
    sources: [{ sourceType: 'url', id: 'ref', url: 'https://example.com' }],
  });
  expect((await answerMeetChat([], 900, 'question', model, context)).text).toBe(
    ''
  );
});

it('never runs workspace tools in an explicit search answer', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValueOnce({
    ...result(),
    text: 'Public answer',
    sources: [
      {
        sourceType: 'url',
        id: 'ref',
        url: 'https://example.com',
        title: 'Source',
      },
    ],
  });
  const execute = vi.fn();
  const answer = await answerMeetChat(
    [],
    900,
    'public question',
    model,
    context,
    {
      search: true,
      workspaceTools: { create_task: { inputSchema: {}, execute } } as never,
    }
  );
  expect(mocks.generate).toHaveBeenCalledOnce();
  expect(mocks.generate.mock.calls[0]![0].tools).not.toHaveProperty(
    'create_task'
  );
  expect(execute).not.toHaveBeenCalled();
  expect(answer.approvals).toEqual([]);
  expect(answer.privateResult).toBe(false);
});

it.each([
  { scenarioInstructions: 'Synthetic confidential role briefing' },
  { allowSearch: false },
])('disables external search for private simulations: %j', async (options) => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue(result());
  await answerMeetChat(
    [],
    900,
    'Practice a fictional conversation',
    model,
    context,
    { ...options, search: true }
  );
  expect(mocks.generate).toHaveBeenCalledOnce();
  const input = mocks.generate.mock.calls[0]![0];
  expect(input.tools).not.toHaveProperty('google_search');
  expect(input.messages[0].content).not.toContain(
    'Synthetic confidential role briefing'
  );
  if ('scenarioInstructions' in options)
    expect(input.system).toContain(options.scenarioInstructions);
});

it('states the room reply language only when the room caller sets one', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue(result());
  await answerMeetChat([], 900, 'Tóm tắt cuộc họp.', model, context, {
    replyLanguage: 'English',
  });
  const room = mocks.generate.mock.calls[0]![0];
  expect(JSON.parse(room.messages[0].content).replyLanguage).toBe('English');
  expect(room.system).toContain('Write the whole reply in replyLanguage');

  // Quiz, form and personal callers word their own language rules.
  await answerMeetChat(
    [],
    900,
    'Write a quiz in English about <topic>Lịch sử</topic>',
    model,
    context
  );
  const other = mocks.generate.mock.calls[1]![0];
  expect(JSON.parse(other.messages[0].content)).not.toHaveProperty(
    'replyLanguage'
  );
  expect(other.system).not.toContain('replyLanguage');
});

it('gives attendee generation only the clock and room context tools', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValue(result());
  await answerMeetChat([], 900, 'what time is it?', model, context, {
    audience: 'attendee',
    allowSearch: true,
    search: true,
  });
  expect(mocks.generate).toHaveBeenCalledOnce();
  const input = mocks.generate.mock.calls[0]![0];
  expect(Object.keys(input.tools).sort()).toEqual([
    'get_current_time',
    'get_meeting_context',
  ]);
  expect(input.system).toContain('meeting attendee');
  expect(input.system).not.toMatch(/google_search|workspace tools/i);
});

it('bills a discarded search when the answer that follows fails', async () => {
  const onStreamFailure = vi.fn();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  mocks.generate
    .mockResolvedValueOnce({
      ...result(),
      sources: [{ sourceType: 'url', id: 'ref', url: 'https://example.com' }],
      steps: [
        {
          toolCalls: [],
          providerMetadata: {
            google: {
              usageMetadata: {
                promptTokenCount: 100,
                candidatesTokenCount: 20,
              },
              groundingMetadata: { webSearchQueries: ['Lan Pham salary'] },
            },
          },
        },
      ],
    })
    .mockRejectedValueOnce(new Error('later generation failed'));
  try {
    await expect(
      answerMeetChat([], 900, 'average salary', model, context, {
        provider: { apiKey: 'mock' },
        search: true,
        searchPrivacy: { names: ['Lan Pham'] },
        onStreamFailure,
      })
    ).rejects.toThrow();
  } finally {
    warn.mockRestore();
  }
  expect(mocks.generate).toHaveBeenCalledTimes(2);
  expect(onStreamFailure).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      searchCount: 1,
      usage: { available: true, inputTokens: 100, outputTokens: 20 },
    })
  );
});

it('lets Private Mira search the question alone and returns the unmodified grounded answer', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  const question = '@mira when is EduFest?';
  const source = {
    sourceType: 'url',
    url: 'https://example.com/event',
    title: 'EduFest',
  };
  const renderedContent =
    '<a href="https://www.google.com/search?q=edufest">EduFest</a>';
  const groundingMetadata = {
    webSearchQueries: ['EduFest event date', 'EduFest schedule'],
    searchEntryPoint: { renderedContent },
  };
  mocks.generate
    .mockImplementationOnce(async ({ tools }) => {
      expect(await tools.google_search.execute({})).toEqual({
        completed: true,
      });
      return result();
    })
    .mockResolvedValueOnce({
      ...result(),
      text: 'EduFest starts this Saturday.',
      sources: [source],
      providerMetadata: { google: { groundingMetadata } },
      steps: [
        {
          providerMetadata: {
            google: {
              usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 10 },
              groundingMetadata,
            },
          },
        },
      ],
    });

  const answer = await answerMeetChat(
    [
      {
        body: 'Synthetic private transcript to keep local',
        displayName: 'Participant',
      },
    ],
    900,
    question,
    model,
    context,
    { audience: 'private', automaticSearch: true, allowSearch: true }
  );

  expect(mocks.generate).toHaveBeenCalledTimes(2);
  const searchRequest = mocks.generate.mock.calls[1]![0];
  expect(JSON.parse(searchRequest.prompt)).toEqual({
    query: 'when is EduFest?',
  });
  expect(searchRequest.tools.google_search.type).toBe('provider');
  expect(searchRequest).not.toHaveProperty('messages');
  expect(answer).toMatchObject({
    text: 'EduFest starts this Saturday.',
    grounding: {
      sources: [{ url: source.url, title: source.title }],
      renderedContent,
    },
    searchCount: 2,
    usage: { available: true, inputTokens: 140, outputTokens: 30 },
  });
});

it.each([
  { id: 'anthropic/claude-opus-4', allowSearch: true },
  { id: 'google/gemini-3.1-flash-lite', allowSearch: false },
])(
  'withholds the Private Mira search tool when the provider or admission excludes it (%j)',
  async ({ id, allowSearch }) => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
    mocks.generate.mockResolvedValueOnce(result());
    await answerMeetChat(
      [],
      900,
      'When is EduFest?',
      { ...model, id },
      context,
      {
        audience: 'private',
        automaticSearch: true,
        allowSearch,
      }
    );
    expect(mocks.generate.mock.calls[0]![0].tools).not.toHaveProperty(
      'google_search'
    );
  }
);
