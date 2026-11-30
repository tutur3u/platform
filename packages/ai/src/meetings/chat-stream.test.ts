import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { expect, it, vi } from 'vitest';
import { streamMeetChat } from './chat-stream';

it('releases a rated Gemini segment before the model finishes', async () => {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
  });
  function send(text: string, stop = false) {
    controller?.enqueue(
      encoder.encode(
        'data: ' +
          JSON.stringify({
            candidates: [
              {
                content: { role: 'model', parts: [{ text }] },
                safetyRatings: [
                  { category: 'HARM_CATEGORY_HARASSMENT', probability: 'LOW' },
                ],
                ...(stop ? { finishReason: 'STOP' } : {}),
              },
            ],
            ...(stop
              ? {
                  usageMetadata: {
                    promptTokenCount: 4,
                    candidatesTokenCount: 2,
                    totalTokenCount: 6,
                  },
                }
              : {}),
          }) +
          '\n\n'
      )
    );
  }
  const model = createGoogleGenerativeAI({
    apiKey: 'mock',
    fetch: async () =>
      new Response(body, {
        headers: { 'Content-Type': 'text/event-stream' },
      }),
  })('gemini-3.1-flash-lite');
  const authorizeSegment = vi.fn(async () => {});
  const onProgress = vi.fn((event) => {
    if (event.type === 'token_delta' && event.delta === 'First.') {
      send(' Second.', true);
      controller?.close();
    }
  });
  const answer = streamMeetChat(
    {
      model,
      prompt: 'Synthetic question',
      includeRawChunks: true,
      abortSignal: AbortSignal.timeout(3000),
    },
    { authorizeSegment, onProgress }
  );
  send('First.');
  await expect(answer).resolves.toMatchObject({ text: 'First. Second.' });
  expect(onProgress).toHaveBeenCalledWith({
    type: 'token_delta',
    delta: 'First.',
  });
  expect(authorizeSegment).toHaveBeenCalledBefore(onProgress);
});
