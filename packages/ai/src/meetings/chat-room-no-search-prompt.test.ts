import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: mocks.generate,
}));

import { answerMeetChat, ROOM_NO_SEARCH_PROMPT } from './chat';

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
  observedAt: '2026-12-05T02:00:00Z',
  timezone: 'Asia/Ho_Chi_Minh',
  participantCount: 2,
  deviceCount: 2,
  participants: [{ displayName: 'Lan Pham', role: 'host' }],
};
const privacy = {
  names: ['Lan Pham'],
  workspaces: ['Acme'],
  projects: [],
  ticketKeys: [],
  identifiers: [],
  quoted: [],
};
const answered = {
  text: 'Python 3.13 may not be the newest release; check python.org.',
  finishReason: 'stop',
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
};
const question = '@mira what is the latest Python release?';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

async function systemFor(options: Parameters<typeof answerMeetChat>[5]) {
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'synthetic');
  mocks.generate.mockResolvedValueOnce(answered);
  await answerMeetChat([], 2048, question, model, context, options);
  return mocks.generate.mock.calls[0]![0] as {
    system: string;
    tools: Record<string, unknown>;
  };
}

it('tells a room answer without Search that it has no live web and may be stale', async () => {
  const request = await systemFor({});

  expect(request.system).toContain(ROOM_NO_SEARCH_PROMPT);
  expect(request.system).toContain('no live web access');
  expect(request.system).toContain('may be out of date');
  expect(request.system).not.toContain('You can search the web');
  // The warning changes no tools: the room keeps its time and meeting tools.
  expect(Object.keys(request.tools)).toEqual(
    expect.arrayContaining(['get_current_time', 'get_meeting_context'])
  );
  expect(request.tools).not.toHaveProperty('google_search');
});

it('warns a room whose explicit search could not run', async () => {
  const request = await systemFor({ search: true, allowSearch: false });

  expect(request.system).toContain(ROOM_NO_SEARCH_PROMPT);
});

it('keeps the no-web warning out of a room answer that can search', async () => {
  const request = await systemFor({
    automaticSearch: true,
    allowSearch: true,
    searchPrivacy: privacy,
  });

  expect(request.system).toContain('You can search the web');
  expect(request.system).not.toContain(ROOM_NO_SEARCH_PROMPT);
  expect(request.tools).toHaveProperty('google_search');
});

it('keeps the room warning out of private Mira', async () => {
  const request = await systemFor({ audience: 'private' });

  expect(request.system).not.toContain(ROOM_NO_SEARCH_PROMPT);
  expect(request.system).toContain('cannot be verified');
});
