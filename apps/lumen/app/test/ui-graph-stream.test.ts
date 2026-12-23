import { describe, expect, test } from 'bun:test';
import { ApiError, apiStream } from '../src/ui/api';
import { convertRecord } from '../src/ui/lib/records';
import type { Field } from '../src/ui/types';

describe('import onto relation fields', () => {
  const from: Field[] = [{ key: 'owners', label: 'owners', type: 'longtext' }];
  const to: Field[] = [
    { key: 'title', label: 'Title', type: 'text' },
    { key: 'owners', label: 'Owners', type: 'relation', target: 'team' },
  ];
  test('text is passed on as distinct names for the server to match, only when asked', () => {
    const mapping = { title: null, owners: 'owners' };
    expect(convertRecord({ owners: ' Ada; Grace , Ada,' }, from, to, mapping, { relationText: true }).owners).toBe('Ada,Grace');
    expect(convertRecord({ owners: ' ; ' }, from, to, mapping, { relationText: true }).owners).toBeNull();
    expect(convertRecord({ owners: 'Ada' }, from, to, mapping).owners).toBeNull();
  });
});

describe('reading a streamed reply', () => {
  const serve = (chunks: string[]) =>
    (async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
            controller.close();
          },
        }),
        { headers: { 'content-type': 'application/x-ndjson' } }
      )) as unknown as typeof fetch;

  test('events split across chunks arrive whole and in order', async () => {
    const fetch = serve(['{"type":"started","total":2}\n{"type":"rec', 'ord","index":0,"data":{"t":"a"}}\n', '{"type":"done","received":1,"skipped":0}']);
    const events: { type: string }[] = [];
    await apiStream('/x', { body: {}, fetch, onEvent: (event) => events.push(event) });
    expect(events.map((event) => event.type)).toEqual(['started', 'record', 'done']);
  });

  test('an error event ends the stream with its code; a refused request throws its code', async () => {
    const fetch = serve(['{"type":"started","total":2}\n{"type":"error","code":"provider_timeout"}\n']);
    const failed = await apiStream('/x', { body: {}, fetch, onEvent: () => undefined }).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(ApiError);
    expect((failed as ApiError).code).toBe('provider_timeout');

    const refused = (async () => Response.json({ error: 'generation_busy' }, { status: 409 })) as unknown as typeof fetch;
    const busy = await apiStream('/x', { body: {}, fetch: refused, onEvent: () => undefined }).catch((error: unknown) => error);
    expect((busy as ApiError).code).toBe('generation_busy');
  });
});
