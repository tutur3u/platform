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
  expect(input.tools).toHaveProperty('google_search');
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
  });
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

it('does not publish an outer-model answer when its search returned no grounded sources', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate
    .mockImplementationOnce(async (input) => {
      await input.tools.google_search.execute(
        {},
        {
          toolCallId: 'search',
          messages: [],
          context: {},
        }
      );
      return { ...result(), text: 'Invented current facts' };
    })
    .mockResolvedValueOnce({ ...result(), text: 'Unverified search facts' });
  const answer = await answerMeetChat([], 900, 'RMIT news', model, context);
  expect(answer.text).toContain('did not return verified sources');
  expect(answer.text).not.toContain('Invented');
  expect(answer.text).not.toContain('Unverified');
  expect(answer.usage.available).toBe(true);
  expect(answer.usage.inputTokens).toBe(200);
});

it('keeps private audience rules explicit and permits searches containing synthetic title words', async () => {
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
  await input.tools.google_search.execute(
    {},
    { toolCallId: 'search', messages: [] }
  );
  expect(mocks.generate).toHaveBeenCalledTimes(2);
});

it('reuses the grounded public answer when final synthesis is empty without another paid call', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate
    .mockImplementationOnce(async (input) => {
      await input.tools.google_search.execute(
        {},
        { toolCallId: 'search', messages: [], context: {} }
      );
      return { ...result(), text: '  ' };
    })
    .mockResolvedValueOnce({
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
    [],
    900,
    'Public organization',
    model,
    context
  );
  expect(answer.text).toContain('Grounded public answer');
  expect(answer.text).toContain('https://example.com/info');
  expect(mocks.generate).toHaveBeenCalledTimes(2);
  expect(answer.usage.inputTokens).toBe(200);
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

it('never substitutes a public search answer for a pending private approval', async () => {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate
    .mockImplementationOnce(async (input) => {
      await input.tools.google_search.execute(
        {},
        { toolCallId: 'search', messages: [], context: {} }
      );
      return {
        ...result(),
        text: '',
        content: [
          {
            type: 'tool-approval-request',
            approvalId: 'approve',
            toolCall: { toolName: 'create_task', input: { name: 'Draft' } },
          },
        ],
      };
    })
    .mockResolvedValueOnce({
      ...result(),
      text: 'Public answer',
      sources: [{ sourceType: 'url', id: 'ref', url: 'https://example.com' }],
    });
  const answer = await answerMeetChat(
    [],
    900,
    'public question',
    model,
    context,
    {
      workspaceTools: {
        create_task: { inputSchema: {}, execute: vi.fn() },
      } as never,
    }
  );
  expect(answer.privateResult).toBe(true);
  expect(answer.approvals).toHaveLength(1);
  expect(answer.text).toBe('');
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
    options
  );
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
  });
  const input = mocks.generate.mock.calls[0]![0];
  expect(Object.keys(input.tools).sort()).toEqual([
    'get_current_time',
    'get_meeting_context',
  ]);
  expect(input.system).toContain('meeting attendee');
  expect(input.system).not.toMatch(/google_search|workspace tools/i);
});

it('reports completed grounding usage when the enclosing generation fails', async () => {
  const onStreamFailure = vi.fn();
  mocks.generate
    .mockImplementationOnce(async (input) => {
      await input.tools.google_search.execute(
        {},
        { toolCallId: 'search', messages: [], context: {} }
      );
      throw new Error('later generation failed');
    })
    .mockResolvedValueOnce({
      ...result(),
      sources: [{ sourceType: 'url', id: 'ref', url: 'https://example.com' }],
    });
  await expect(
    answerMeetChat([], 900, 'Public question', model, context, {
      audience: 'private',
      provider: { apiKey: 'mock' },
      onStreamFailure,
    })
  ).rejects.toThrow();
  expect(onStreamFailure).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      searchCount: 1,
      usage: { available: true, inputTokens: 100, outputTokens: 20 },
    })
  );
});
