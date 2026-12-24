// An answer that takes several requests, while the page leaves, comes back, stops it or a record is deleted. Everything is invented.
import { afterEach, expect, test } from 'bun:test';
import { observedChat, type RunningAnswer } from '../src/chat/types';
import { WIRE, type Event } from './fixtures/answer-wire';
import { cleanUp, NEEDLE, type Request_, search, town } from './fixtures/lookup-town';
import { asks, says } from './fixtures/lookup-wire';

afterEach(cleanUp);
type Town = Awaited<ReturnType<typeof town>>;

/** A model that keeps a request waiting until the test lets it answer. */
function gate() {
  let open = () => {};
  const ready = new Promise<void>((resolve) => { open = resolve; });
  return { open: () => open(), wait: ({ signal }: Request_) => new Promise<void>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    void ready.then(resolve);
  }) };
}
const until = async (ready: () => boolean) => { for (let tries = 0; tries < 300 && !ready(); tries++) await Bun.sleep(10); expect(ready()).toBe(true); };

/** What a page hears, until it leaves. */
function listen(response: Response) {
  const events: Event[] = [];
  const reader = response.body!.getReader();
  const ended = (async () => {
    const decoder = new TextDecoder();
    let rest = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
      rest = lines.pop()!;
      events.push(...lines.map((line) => JSON.parse(line) as Event));
    }
  })();
  return { events, ended, leave: () => reader.cancel(), has: (type: Event['type']) => events.some((event) => event.type === type) };
}
const send = async (own: Town, chat: string) => {
  const run = crypto.randomUUID();
  return { run, ...listen(await own.request(`/api/chat/${chat}/send`, { question: NEEDLE, provider: 'google', model: WIRE.google!.model, run, observed: observedChat(await own.detail(chat)) }) as Response) };
};
const join = async (own: Town, chat: string) => listen(await own.request(`/api/chat/${chat}/answer`) as Response);
const list = (own: Town) => own.request('/api/answers') as Promise<RunningAnswer[]>;
const first = () => asks('google', [search('Ines Vale')], 1, 'One moment, turnstone. ');

test('the page leaves during the first request: the look-ups and every later request go on, once each, and an update waits for all of it', async () => {
  const [one, two] = [gate(), gate()];
  const own = await town('google', [async (request) => { await one.wait(request); return first(); }, () => asks('google', [search('Copper Mill')], 2),
    async (request) => { await two.wait(request); return says('google', 'Ines Vale keeps it.'); }]);
  const chat = await own.open();
  const page = await send(own, chat);
  await until(() => own.calls.length === 1);
  await page.leave();
  one.open();
  await until(() => own.calls.length === 3);
  expect(own.app.held()).toContainEqual({ why: 'answering' });
  expect(await list(own)).toMatchObject([{ chat, run: page.run, state: 'writing' }]);
  // Coming and going asks nobody anything.
  for (let times = 0; times < 3; times++) { const again = await join(own, chat); await until(() => again.has('joined')); await again.leave(); }
  two.open();
  await until(() => !own.app.held().some(({ why }) => why === 'answering'));
  expect(own.calls).toHaveLength(3);
  expect((await own.detail(chat)).turns).toMatchObject([{ answer: 'Ines Vale keeps it.' }]);
  expect(own.usage()).toHaveLength(3);
}, 60_000);

test('a page that comes later sees the look-ups, and not the words that only led to one', async () => {
  const two = gate();
  const own = await town('google', [first, async (request) => { await two.wait(request); return says('google', 'Ines Vale keeps it.'); }]);
  const chat = await own.open();
  const page = await send(own, chat);
  await until(() => own.calls.length === 2);
  expect(JSON.stringify(page.events)).toContain('turnstone');
  await page.leave();
  const later = await join(own, chat);
  await until(() => later.has('joined'));
  const joined = later.events[0] as Extract<Event, { type: 'joined' }>;
  expect(joined.far.text).toBe('');
  expect(joined.far.word).toBeUndefined();
  // The model reads again, now with what was found.
  expect(joined.far.read).toBeUndefined();
  expect(joined.far.steps).toContainEqual(expect.objectContaining({ lookup: expect.objectContaining({ kind: 'search', words: 'Ines Vale' }) }));
  expect(JSON.stringify(joined)).not.toContain('turnstone');
  two.open();
  await later.ended;
  expect(later.events.at(-1)).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'Ines Vale keeps it.' }] } });
}, 60_000);

test('Stop ends all of it, also after the page was left: no later request goes out and nothing is stored', async () => {
  const two = gate();
  const own = await town('google', [first, async (request) => { await two.wait(request); return asks('google', [search('Copper Mill')], 2); }, () => says('google', 'Never.')]);
  const chat = await own.open();
  const page = await send(own, chat);
  await until(() => own.calls.length === 2);
  await page.leave();
  await own.request(`/api/chat/${chat}/stop`, { run: page.run });
  expect(own.calls[1]!.signal.aborted).toBe(true);
  two.open();
  await Bun.sleep(100);
  expect(own.calls).toHaveLength(2);
  expect((await own.detail(chat)).turns).toEqual([]);
  expect(await list(own)).toEqual([]);
  expect(own.app.held()).not.toContainEqual({ why: 'answering' });
}, 60_000);

test('a record deleted for good between two requests ends all of it with no page open, and nothing of it can be read again', async () => {
  const two = gate();
  const own = await town('google', [first, async (request) => { await two.wait(request); return asks('google', [search('Copper Mill')], 2); }, () => says('google', 'Never.')]);
  const chat = await own.open();
  const page = await send(own, chat);
  await until(() => own.calls.length === 2);
  await page.leave();
  await own.erase(own.lantern);
  await until(() => own.calls[1]!.signal.aborted);
  two.open();
  await Bun.sleep(100);
  expect(own.calls).toHaveLength(2);
  expect((await own.detail(chat)).turns).toEqual([]);
  expect(await list(own)).toEqual([]);
  await expect(join(own, chat)).rejects.toMatchObject({ code: 'not_found' });
}, 60_000);

test('deleting the chat between two requests ends all of it', async () => {
  const two = gate();
  const own = await town('google', [first, async (request) => { await two.wait(request); return asks('google', [search('Copper Mill')], 2); }, () => says('google', 'Never.')]);
  const chat = await own.open();
  const page = await send(own, chat);
  await until(() => own.calls.length === 2);
  await own.request(`/api/chat/${chat}`, {}, 'DELETE');
  await page.ended;
  expect(own.calls[1]!.signal.aborted).toBe(true);
  two.open();
  await Bun.sleep(100);
  expect(own.calls).toHaveLength(2);
  expect(await list(own)).toEqual([]);
}, 60_000);

test('an answer that failed after a look-up keeps no word that was searched for', async () => {
  const own = await town('google', [first, () => new Response('broken', { status: 500 })]);
  const chat = await own.open();
  const page = await send(own, chat);
  await page.ended;
  expect(JSON.stringify(page.events)).toContain('Ines Vale');
  const later = await join(own, chat);
  await later.ended;
  expect(later.events).toMatchObject([{ type: 'joined' }, { type: 'error' }]);
  expect(JSON.stringify(later.events)).toContain('"lookup"');
  expect(JSON.stringify(later.events)).not.toContain('Ines Vale');
}, 60_000);
