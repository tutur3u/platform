import { expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock('./chat-tools', async () => {
  const { tool } = await import('ai');
  const { z } = await import('zod');
  return {
    meetAssistantTools: () => ({
      get_current_time: tool({
        inputSchema: z.object({}),
        execute: () => f.execute('time'),
      }),
      get_meeting_context: tool({
        inputSchema: z.object({}),
        execute: () => f.execute('context'),
      }),
    }),
  };
});
import { answerMeetChat } from './chat';

it('executes independent tools in the same model step concurrently', async () => {
  let finish = () => {};
  const bothStarted = new Promise<void>((resolve) => {
    finish = resolve;
  });
  f.execute.mockImplementation(async () => {
    if (f.execute.mock.calls.length === 2) finish();
    await bothStarted;
    return {};
  });
  let calls = 0;
  const fetchProvider: typeof fetch = async () => {
    calls++;
    const parts =
      calls === 1
        ? [
            { functionCall: { name: 'get_current_time', args: {} } },
            { functionCall: { name: 'get_meeting_context', args: {} } },
          ]
        : [{ text: 'Done.' }];
    return Response.json({
      candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
    });
  };

  const result = await answerMeetChat(
    [],
    256,
    'What time is it and how many people are here?',
    {
      id: 'google/gemini-3.1-flash-lite',
      providerModelId: 'gemini-3.1-flash-lite',
      inputPricePerToken: 0.001,
      outputPricePerToken: 0.001,
      cacheReadPricePerToken: null,
      tieredPricing: false,
    },
    {
      title: 'Synthetic meeting',
      observedAt: new Date().toISOString(),
      timezone: 'UTC',
      participantCount: 1,
      deviceCount: 1,
      participants: [],
    },
    { provider: { apiKey: 'mock', fetch: fetchProvider }, allowSearch: false }
  );
  expect(result.text).toBe('Done.');
  expect(f.execute.mock.calls.flat().sort()).toEqual(['context', 'time']);
  expect(calls).toBe(2);
});
