import { expect, it } from 'vitest';
import { streamAssistantResponse } from './assistant-stream';

const request = () =>
  new Request('https://meet.example/assistant/personal', {
    headers: { Accept: 'application/x-ndjson' },
  });

it('returns the original refusal if admission fails before opening the stream', async () => {
  const response = await streamAssistantResponse(request(), async () =>
    Response.json({ code: 'MIRA_CONSENT_REQUIRED' }, { status: 403 })
  );
  expect(response.status).toBe(403);
  await expect(response.json()).resolves.toEqual({
    code: 'MIRA_CONSENT_REQUIRED',
  });
});

it('withholds private text and reasoning when the terminal decision refuses delivery', async () => {
  const response = await streamAssistantResponse(request(), async (stream) => {
    stream?.open();
    stream?.emit({ type: 'token_delta', delta: 'Unfiltered text' });
    stream?.emit({ type: 'reasoning_summary', summary: 'Private reasoning' });
    return Response.json(
      { code: 'MIRA_PRIVATE_CONTENT_FILTERED' },
      { status: 422 }
    );
  });
  expect(
    (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  ).toEqual([
    {
      type: 'refusal',
      status: 422,
      payload: { code: 'MIRA_PRIVATE_CONTENT_FILTERED' },
    },
  ]);
});

it('aborts provider work when a requester cancels the response', async () => {
  let cancelled!: Promise<unknown>;
  const response = await streamAssistantResponse(request(), async (stream) => {
    if (!stream) throw new Error('Missing stream');
    cancelled = new Promise((resolve) => {
      stream.signal.addEventListener(
        'abort',
        () => resolve(stream.signal.reason),
        { once: true }
      );
    });
    stream.open();
    await cancelled;
    return Response.json(
      { code: 'MIRA_PRIVATE_PROVIDER_FAILED' },
      { status: 502 }
    );
  });
  await response.body?.cancel('disconnected');
  await expect(cancelled).resolves.toBe('disconnected');
});
