import { expect, it, vi } from 'vitest';
import { streamAssistantResponse } from './assistant-stream';

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: () => ({ ctx: { waitUntil: () => {} } }),
}));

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

it('retracts released text and withholds private reasoning on terminal refusal', async () => {
  const response = await streamAssistantResponse(
    request(),
    async (stream) => {
      stream?.open();
      stream?.emit({ type: 'token_delta', delta: 'Rated segment' });
      stream?.emit({ type: 'reasoning_summary', summary: 'Private reasoning' });
      return Response.json(
        { code: 'MIRA_PRIVATE_CONTENT_FILTERED' },
        { status: 422 }
      );
    },
    'private'
  );
  expect(
    (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  ).toEqual([
    { type: 'token_delta', delta: 'Rated segment' },
    { type: 'retract' },
    {
      type: 'refusal',
      status: 422,
      payload: { code: 'MIRA_PRIVATE_CONTENT_FILTERED' },
    },
  ]);
});

it('ends a thrown turn with a retraction and a retryable refusal', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const response = await streamAssistantResponse(
    request(),
    async (stream) => {
      stream?.open();
      stream?.emit({ type: 'token_delta', delta: 'Partial answer' });
      throw new Error('provider failed');
    },
    'private'
  );
  expect(
    (await response.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  ).toEqual([
    { type: 'token_delta', delta: 'Partial answer' },
    { type: 'retract' },
    {
      type: 'refusal',
      status: 500,
      payload: { code: 'MIRA_SERVICE_UNAVAILABLE' },
    },
  ]);
  error.mockRestore();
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

it('suppresses reasoning from any room progress producer', async () => {
  const response = await streamAssistantResponse(request(), async (stream) => {
    stream?.open();
    stream?.emit({ type: 'reasoning_summary', summary: 'Requester context' });
    stream?.emit({ type: 'token_delta', delta: 'Workspace-derived text' });
    return Response.json({ ok: true });
  });
  expect(await response.text()).toBe(
    JSON.stringify({
      type: 'completion',
      status: 200,
      payload: { ok: true },
    }) + '\n'
  );
});

it('emits private reasoning only after the terminal decision', async () => {
  let finish = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const response = await streamAssistantResponse(
    request(),
    async (stream) => {
      stream?.open();
      stream?.emit({ type: 'reasoning_summary', summary: 'Safe summary' });
      stream?.emit({
        type: 'tool_step',
        name: 'google_search',
        status: 'running',
        label: 'google_search',
      });
      await pending;
      return Response.json({ text: 'Answer' });
    },
    'private'
  );
  const reader = response
    .body!.pipeThrough(new TextDecoderStream())
    .getReader();
  try {
    expect(JSON.parse((await reader.read()).value!)).toMatchObject({
      type: 'tool_step',
    });
  } finally {
    finish();
  }
  expect(JSON.parse((await reader.read()).value!)).toEqual({
    type: 'reasoning_summary',
    summary: 'Safe summary',
  });
  expect(JSON.parse((await reader.read()).value!)).toMatchObject({
    type: 'completion',
  });
});
