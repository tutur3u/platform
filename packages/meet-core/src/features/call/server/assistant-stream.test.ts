import { expect, it } from 'vitest';
import { streamAssistantResponse } from './assistant-stream';

it('delivers a private delta before generation and settlement finish', async () => {
  let finish = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const request = new Request('https://meet.example/assistant/personal', {
    headers: { Accept: 'application/x-ndjson' },
  });
  const response = await streamAssistantResponse(request, async (emit) => {
    emit?.({ type: 'token_delta', delta: 'Hello' });
    await pending;
    return Response.json({ text: 'Hello' });
  });
  const reader = response
    .body!.pipeThrough(new TextDecoderStream())
    .getReader();
  try {
    expect(JSON.parse((await reader.read()).value!)).toEqual({
      type: 'token_delta',
      delta: 'Hello',
    });
  } finally {
    finish();
  }
  expect(JSON.parse((await reader.read()).value!)).toEqual({
    type: 'completion',
    status: 200,
    payload: { text: 'Hello' },
  });
  expect((await reader.read()).done).toBe(true);
});
