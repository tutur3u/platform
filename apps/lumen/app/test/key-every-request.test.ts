// Google can end a reply before it is complete, and the SDK then sends a second request by itself, with the same key
// and records. Every request is checked, that one too. Pretend Google, a stand-in keychain and invented keys only.
import { afterEach, describe, expect, test } from 'bun:test';
import { NO_MODEL } from '../src/local-ai/catalog';
import { dispatch } from '../src/server/router';
import { closeAll, type Event, open, settled, wire, WIRE } from './fixtures/answer-wire';
import { canaryKey } from './helpers';

afterEach(closeAll);
type Opened = Awaited<ReturnType<typeof open>>;
const MODEL = WIRE.google!.model;
const keyOf = (init: RequestInit) => new Headers(init.headers as HeadersInit).get('x-goog-api-key');
const part = (text: string, reason: object = {}) => ({ candidates: [{ content: { role: 'model', parts: text ? [{ text }] : [] }, ...reason }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } });
const MORE = { finishReason: 'CONTINUATION', continuationToken: 't' };

/** A streamed answer that goes on in a second request, with `change` between the two. */
async function asked(change: (opened: Opened) => unknown) {
  const first = wire('google'), second = wire('google');
  const keys: (string | null)[] = [];
  const opened = await open('google', (init, call) => { keys.push(keyOf(init)); return (call === 1 ? first : second).response(); });
  opened.app.store.setSetting('default.ask.provider', 'google');
  opened.app.store.setSetting('default.ask.model', MODEL);
  const reply = await opened.send();
  first.say('First half, ');
  await settled(() => opened.calls.length === 1);
  await change(opened);
  // Once Lumen ended the call, the pretend connection takes nothing more.
  try { first.raw(part('', MORE)); first.close(); } catch { /* ended */ }
  second.say('second half');
  second.end();
  const last = (await reply.until()).at(-1)!;
  return { opened, keys, last, turns: (await opened.detail()).turns };
}

/** Records made in two requests, whole or as a preview. */
async function generated(path: 'generate' | 'generate/stream', change: (opened: Opened) => unknown) {
  let opened!: Opened;
  const keys: (string | null)[] = [];
  opened = await open('google', async (init, call) => {
    keys.push(keyOf(init));
    if (call === 1) await change(opened);
    const event = call === 1 ? part('{"records":[', MORE) : part('{"title":"A","body":"B","tags":"c"}]}', { finishReason: 'STOP' });
    return opened.calls.at(-1)!.url.includes('stream')
      ? new Response(`data: ${JSON.stringify(event)}\n\n`, { headers: { 'content-type': 'text/event-stream' } }) : Response.json(event);
  });
  opened.app.store.setSetting('default.generate.provider', 'google');
  opened.app.store.setSetting('default.generate.model', MODEL);
  const reply = await (dispatch(opened.app.routes, new Request(`http://lumen.test/api/collections/default-notes/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'google', model: MODEL, instruction: 'x', count: 1 }) })) as Promise<Response | object>).catch((error: { code?: string }) => ({ code: error.code }));
  const last = reply instanceof Response ? JSON.parse((await reply.text()).trim().split('\n').at(-1)!) as object : reply;
  return { opened, keys, result: (last as { code?: string }).code ?? 'done' };
}

const CHANGES: [name: string, change: (task: string) => (opened: Opened) => unknown][] = [
  ['its key is replaced', () => ({ app }) => app.secrets.set('google', canaryKey())],
  ['its key is removed', () => ({ app }) => app.secrets.delete('google')],
  ['None is saved', (task) => ({ app }) => app.store.setSetting(`default.${task}.provider`, NO_MODEL)],
];

describe('the second request for one reply', () => {
  test('goes out when nothing changed', async () => {
    const { keys, last, turns } = await asked(() => {});
    expect(last.type).toBe('done');
    expect(turns[0]!.answer).toBe('First half, second half');
    expect(keys).toHaveLength(2);
    for (const path of ['generate', 'generate/stream'] as const) {
      const made = await generated(path, () => {});
      expect([made.keys.length, made.result]).toEqual([2, 'done']);
    }
  }, 20_000);

  test.each(CHANGES)('of an answer is not sent once %s', async (_name, change) => {
    const { opened, keys, last, turns } = await asked(change('ask'));
    expect(keys).toEqual([opened.key]);
    // On a slow computer the look at the running answer can come first.
    const { code } = last as { code: string };
    expect(['reply_stopped', 'answer_turned_off']).toContain(code);
    expect(turns).toEqual([]);
    // The first request left, so it counts.
    expect(opened.usage()).toMatchObject([{ input: 10, error: code }]);
  }, 20_000);

  test('of an answer is not sent once a record was deleted for good', async () => {
    const { keys, last } = await asked(async ({ app }) => {
      const [{ id }] = app.db.query("SELECT id FROM records WHERE data LIKE '%Willow%'").all() as [{ id: string }];
      const request = (body?: object) => dispatch(app.routes, new Request(`http://lumen.test/api/records/${id}/erase`,
        body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})) as Promise<{ token: string }>;
      await request({ token: (await request()).token, confirm: true });
    });
    expect(keys).toHaveLength(1);
    expect(last).toEqual({ type: 'error', code: 'answer_erased' });
  }, 20_000);

  for (const path of ['generate', 'generate/stream'] as const) {
    test.each(CHANGES)(`of ${path} is not sent once %s`, async (_name, change) => {
      const { opened, keys, result } = await generated(path, change('generate'));
      expect(keys).toEqual([opened.key]);
      expect(result).toBe('reply_stopped');
      expect(opened.usage()).toMatchObject([{ error: 'reply_stopped' }]);
    }, 20_000);
  }
});

test('a key split between two blocks of thinking is neither shown nor kept', async () => {
  const pretend = wire('openai');
  const opened = await open('openai', () => pretend.response());
  const reply = await opened.send('summary');
  const block = (index: number, deltas: string[]) => [
    { type: 'response.reasoning_summary_part.added', item_id: 't', output_index: 0, summary_index: index },
    ...deltas.map((delta) => ({ type: 'response.reasoning_summary_text.delta', item_id: 't', output_index: 0, summary_index: index, delta })),
  ];
  const halves = [opened.key.slice(0, 24), opened.key.slice(24)] as const;
  for (const event of [
    { type: 'response.created', response: { id: 'r', created_at: 1, model: 'gpt-6-luna' } },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 't' } },
    ...block(0, ['Start ', halves[0]]), ...block(1, [halves[1], ' end ']),
    { type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 't' } },
    { type: 'response.output_item.added', output_index: 1, item: { type: 'message', id: 'm' } },
  ]) pretend.raw(event);
  pretend.say('It is a willow');
  pretend.end();
  const events: Event[] = await reply.until();
  expect(events.at(-1)?.type).toBe('done');
  expect(events.flatMap((event) => event.type === 'thinking' ? [event.text] : []).join('').trim()).toBe('Start');
  for (const half of halves) expect(JSON.stringify(events) + opened.stored()).not.toContain(half);
}, 20_000);
