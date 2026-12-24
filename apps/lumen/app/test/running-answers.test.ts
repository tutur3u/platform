import { afterEach, beforeEach, expect, test } from 'bun:test';
import { AnswerRuns } from '../src/chat/runs';
import { ChatStore } from '../src/chat/store';
import { type ChatStreamEvent, observedChat, type RunningAnswer } from '../src/chat/types';
import { Eraser } from '../src/data/erase';
import { RawStore } from '../src/data/raw-store';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { GenerationService } from '../src/generate/service';
import type { TextInput } from '../src/generate/types';
import { ModelCatalog } from '../src/model-catalog/service';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import { startServer } from '../src/server/server';
import { newSessionToken } from '../src/server/token';
import { filesOf } from '../src/ui/chat-files';
import { UsageStore } from '../src/usage/service';
import { chunk, fakeStudio, MODEL, openWith } from './fake-lm-studio';
import { temporaryHome } from './helpers';

type Event = ChatStreamEvent | { type: 'error'; code: string };
interface Call { provider: string; input: TextInput; say: (text: string) => void; end: () => void; fail: () => void }
let temp: ReturnType<typeof temporaryHome>;
let store: Store;
let chats: ChatStore;
let runs: AnswerRuns;
let service: GenerationService;
let routes: ReturnType<typeof chatRoutes>;
let calls: Call[];
/** The database cannot say what was deleted. */
let trouble = false;
const cleanup: (() => void)[] = [];

beforeEach(() => {
  temp = temporaryHome();
  store = new Store(openDatabase(':memory:'));
  const usage = new UsageStore(store.db, new ModelCatalog(temp.home));
  chats = new ChatStore(store, usage);
  calls = [];
  /** A model that says nothing until the test lets it. */
  const model = (id: string, local: boolean) => ({
    id, label: id, defaultModel: 'small', local, ready: async () => true, generate: async () => [],
    prepareText: async () => (input: TextInput) => new Promise<string>((resolve, reject) => {
      input.still?.();
      let text = '';
      input.signal.addEventListener('abort', () => reject(new Error('ended')), { once: true });
      calls.push({ provider: id, input, say: (part) => { text += part; input.onDelta?.(part); }, end: () => resolve(text), fail: () => reject(new Error('broken')) });
    }),
  });
  service = new GenerationService(store, [model('online', false), model('here', true)] as never, {}, undefined, undefined, usage);
  trouble = false;
  runs = new AnswerRuns(() => { if (trouble) throw new Error('database is locked'); return chats.erasures(); }, chats.exists);
  routes = chatRoutes(chats, service, undefined, undefined, undefined, runs);
});
afterEach(() => {
  runs.close();
  while (cleanup.length) cleanup.pop()!();
  store.db.close();
  temp.cleanup();
});

const call = async <T = any>(method: string, path: string, body?: unknown) => await dispatch(routes, new Request(`http://localhost${path}`,
  { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as T;
const until = async (ready: () => boolean) => { for (let tries = 0; tries < 200 && !ready(); tries++) await Bun.sleep(10); expect(ready()).toBe(true); };
const newChat = () => chats.create({ scope: { kind: 'all' } }).id;
const list = () => call<RunningAnswer[]>('GET', '/api/answers');

/** What a page hears, until it leaves. */
function listen(response: Response) {
  const events: Event[] = [];
  const reader = response.body!.getReader();
  const ended = (async () => {
    let rest = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      const lines = (rest + new TextDecoder().decode(value)).split('\n');
      rest = lines.pop()!;
      events.push(...lines.map((line) => JSON.parse(line) as Event));
    }
  })();
  return { events, ended, leave: () => reader.cancel(), last: () => events.at(-1), has: (type: Event['type']) => events.some((event) => event.type === type) };
}
const ask = async (chat: string, question: string, more: object = {}) => {
  const run = crypto.randomUUID();
  return { run, ...listen(await call<Response>('POST', `/api/chat/${chat}/send`, { question, provider: 'online', model: 'small', run, observed: observedChat(chats.detail(chat)), ...more })) };
};
const join = async (chat: string, run?: string) => listen(await call<Response>('GET', `/api/chat/${chat}/answer${run ? `?run=${run}` : ''}`));

test('the page leaves, and the answer is written to its end and stored, with one request', async () => {
  const chat = newChat();
  const page = await ask(chat, 'Where is the ferry?');
  await until(() => calls.length === 1);
  calls[0]!.say('At the ');
  await page.leave();
  expect(await list()).toMatchObject([{ chat, run: page.run, state: 'writing', question: 'Where is the ferry?', draft: true }]);
  // A page that closes gives up the draft of its new chat. This one is still needed.
  await call('DELETE', `/api/chat/${chat}/draft`);
  expect(calls[0]!.input.signal.aborted).toBe(false);
  calls[0]!.say('quay.');
  calls[0]!.end();
  await until(() => chats.turns(chat).length === 1);
  expect(chats.turns(chat)[0]).toMatchObject({ question: 'Where is the ferry?', answer: 'At the quay.' });
  expect(await list()).toMatchObject([{ chat, state: 'done', draft: true }]);
  await call('POST', `/api/chat/${chat}/seen`, {});
  expect(await list()).toEqual([]);
  expect(calls).toHaveLength(1);
});

test('pages that come later get everything so far and then the rest, and never ask again', async () => {
  const chat = newChat();
  const page = await ask(chat, 'Where is the ferry?', { thinking: 'summary' });
  await until(() => calls.length === 1);
  calls[0]!.input.onThinking?.('The quay is named', 'full');
  calls[0]!.say('At the ');
  await page.leave();
  const [one, two] = [await join(chat), await join(chat, page.run)];
  await until(() => one.has('joined') && two.has('joined'));
  const { far } = structuredClone(one.events[0]) as Extract<Event, { type: 'joined' }>;
  expect(one.events[0]).toMatchObject({ type: 'joined', waiting: false, far: { text: 'At the ', thinking: { kind: 'full' }, steps: expect.arrayContaining([expect.objectContaining({ kind: 'answer' })]) } });
  expect(far.at).toHaveLength(far.steps.length);
  expect(far.word).toBeLessThanOrEqual(far.age);
  calls[0]!.say('quay.');
  calls[0]!.end();
  await Promise.all([one.ended, two.ended]);
  for (const { events } of [one, two]) {
    expect(events.filter((event) => event.type === 'delta').map((event) => 'text' in event && event.text).join('')).toBe('quay.');
    expect(events.at(-1)).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'At the quay.' }] } });
  }
  // It was stored between two looks: the page gets the stored answer.
  const late = await join(chat, page.run);
  await late.ended;
  expect(late.events).toMatchObject([{ type: 'done', detail: { turns: [{ answer: 'At the quay.' }] } }]);
  await expect(join(chat, crypto.randomUUID())).rejects.toMatchObject({ code: 'not_found' });
  await expect(join(newChat())).rejects.toMatchObject({ code: 'not_found' });
  expect(calls).toHaveLength(1);
});

test('only a stop ends it: nothing is stored, and the chat takes the next question', async () => {
  const chat = newChat();
  const page = await ask(chat, 'Stop this');
  await until(() => calls.length === 1);
  calls[0]!.say('Half');
  // A stop meant for another try leaves this one alone.
  await call('POST', `/api/chat/${chat}/stop`, { run: crypto.randomUUID() });
  expect(calls[0]!.input.signal.aborted).toBe(false);
  await call('POST', `/api/chat/${chat}/stop`, { run: page.run });
  await page.ended;
  expect(page.last()).toEqual({ type: 'error', code: 'cancelled' });
  expect(calls[0]!.input.signal.aborted).toBe(true);
  calls[0]!.end();
  await Bun.sleep(20);
  expect(chats.turns(chat)).toEqual([]);
  expect(await list()).toEqual([]);
  await ask(chat, 'And this?');
  await until(() => calls.length === 2);
  // A second question in the same chat waits for its answer.
  await expect(ask(chat, 'Twice')).rejects.toMatchObject({ code: 'generation_busy' });
});

test('a stop that overtakes its question keeps it from being asked', async () => {
  const chat = newChat();
  const run = crypto.randomUUID();
  await call('POST', `/api/chat/${chat}/stop`, { run });
  await expect(ask(chat, 'Too late', { run })).rejects.toMatchObject({ code: 'cancelled' });
  expect(calls).toHaveLength(0);
  await expect(call('POST', `/api/chat/${chat}/stop`, { run: 'x' })).rejects.toMatchObject({ code: 'invalid_request' });
});

test('three online answers and one on this computer at a time; the next ones wait in their order', async () => {
  const pages: Awaited<ReturnType<typeof ask>>[] = [];
  for (const provider of ['online', 'online', 'online', 'online', 'here', 'here', 'here']) pages.push(await ask(newChat(), `Question ${pages.length}`, { provider }));
  await until(() => calls.length === 4);
  await Bun.sleep(30);
  expect(calls.map(({ provider }) => provider).sort()).toEqual(['here', 'online', 'online', 'online']);
  expect(pages.map(({ has }) => has('waiting'))).toEqual([false, false, false, true, false, true, true]);
  expect((await list()).map(({ state }) => state)).toEqual(['writing', 'writing', 'writing', 'waiting', 'writing', 'waiting', 'waiting']);
  // One that waits can be stopped without being asked, and leaves the order alone.
  const waiting = (await list())[5]!;
  await call('POST', `/api/chat/${waiting.chat}/stop`, { run: waiting.run });
  expect(calls).toHaveLength(4);
  const here = calls.find(({ provider }) => provider === 'here')!;
  here.say('Done');
  here.end();
  await until(() => calls.length === 5);
  expect(calls[4]!.provider).toBe('here');
  expect(JSON.stringify(calls[4]!.input.messages)).toContain('Question 6');
  await until(() => pages[6]!.events.filter((event) => event.type === 'waiting').length === 2);
  expect((await list()).find(({ question }) => question === 'Question 3')?.state).toBe('waiting');
  // Making records by hand still has the place alone.
  await expect(service.workspaceText({ provider: 'online', model: 'small', system: '', prompt: 'x', operation: 'process' })).rejects.toMatchObject({ code: 'generation_busy' });
});

test.each([['None', { provider: 'off' }, 'suggest_no_model'], ['another model', { provider: 'here', model: 'other' }, 'suggest_model_changed']])('a question that waits is checked again before it goes out: %s', async (_name, next: { provider: string; model?: string }, code) => {
  store.setSetting('default.ask.provider', 'here');
  store.setSetting('default.ask.model', 'small');
  const chosen = { provider: 'here', model: 'small' };
  const first = await ask(newChat(), 'First', { provider: 'here', chosen });
  const second = await ask(newChat(), 'Second', { provider: 'here', chosen });
  await until(() => calls.length === 1);
  await second.leave();
  store.setSetting('default.ask.provider', next.provider);
  if (next.model) store.setSetting('default.ask.model', next.model);
  await call('POST', `/api/chat/${(await list())[0]!.chat}/stop`, { run: first.run });
  await until(() => !runs.busy);
  const [failed] = await list();
  expect(failed).toMatchObject({ question: 'Second', state: 'failed' });
  const page = await join(failed!.chat, failed!.run);
  await page.ended;
  expect(page.last()).toEqual({ type: 'error', code });
  expect(calls).toHaveLength(1);
});

test('a record deleted for good ends every answer with no page open, and nothing of it comes back', async () => {
  const [record] = store.createRecords('default-notes', [{ title: 'Zebrafinch', body: 'Costs 40' }]);
  const [chat, other] = [newChat(), newChat()];
  const page = await ask(chat, 'What does it cost?');
  const failed = await ask(other, 'And this?');
  await until(() => calls.length === 2);
  for (const one of calls) one.say('The zebrafinch ');
  calls[1]!.fail();
  await failed.ended;
  await page.leave();
  const watching = await join(chat);
  await until(() => watching.has('joined'));
  store.db.transaction(() => { store.deleteRecord(record!.id); store.markErasure(); })();
  await until(() => calls[0]!.input.signal.aborted);
  await watching.ended;
  expect(watching.last()).toEqual({ type: 'error', code: 'answer_erased' });
  expect(await list()).toEqual([]);
  for (const id of [chat, other]) await expect(join(id)).rejects.toMatchObject({ code: 'not_found' });
  calls[0]!.end();
  await Bun.sleep(20);
  expect(chats.turns(chat)).toEqual([]);
});

test('the words that follow a deletion are not told, even before the next look', async () => {
  const chat = newChat();
  const page = await ask(chat, 'What does it cost?');
  await until(() => calls.length === 1);
  calls[0]!.say('Before ');
  store.markErasure();
  calls[0]!.say('zebrafinch');
  await page.ended;
  expect(JSON.stringify(page.events)).not.toContain('zebrafinch');
});

test('a look that fails is made again: Lumen goes on, and a deletion meanwhile still ends the answer', async () => {
  const [chat, other] = [newChat(), newChat()];
  const page = await ask(chat, 'What does it cost?');
  await until(() => calls.length === 1);
  calls[0]!.say('Forty');
  trouble = true;
  await Bun.sleep(700);
  expect(calls[0]!.input.signal.aborted).toBe(false);
  trouble = false;
  await Bun.sleep(400);
  calls[0]!.end();
  await page.ended;
  expect(chats.turns(chat)[0]!.answer).toBe('Forty');
  const second = await ask(other, 'And this?');
  await until(() => calls.length === 2);
  trouble = true;
  store.markErasure();
  await Bun.sleep(400);
  trouble = false;
  await second.ended;
  expect(second.last()).toEqual({ type: 'error', code: 'answer_erased' });
});

test('an answer nobody has seen keeps no word of its question, and goes with its chat', async () => {
  const [record] = store.createRecords('default-notes', [{ title: 'Zebrafinch', body: 'Costs 40' }]);
  const chat = newChat();
  const page = await ask(chat, '> The Zebrafinch costs 40\n\nWhy is the Zebrafinch so dear?', { record: record!.id });
  await until(() => calls.length === 1);
  await page.leave();
  calls[0]!.say('The Zebrafinch costs 40.');
  calls[0]!.end();
  await until(() => !runs.busy);
  const [done] = await list();
  expect(done).toMatchObject({ chat, run: page.run, state: 'done', question: '' });
  expect(JSON.stringify(done)).not.toContain(record!.id);
  const eraser = new Eraser(temp.home, store, new RawStore(temp.home, store));
  const plan = eraser.plan(record!.id);
  expect(plan.chats.map(({ id }) => id)).toContain(chat);
  eraser.erase(record!.id, { token: plan.token, chats: [chat], backup: false });
  expect(chats.exists(chat)).toBe(false);
  expect(await list()).toEqual([]);
});

test('a chat that is removed because it is old takes its answer along, and one that was never stored keeps its question', async () => {
  const [old, blank] = [newChat(), newChat()];
  chats.append(old, { question: 'Cost?', answer: 'Forty.', sources: [], provider: 'online', model: 'small' });
  const page = await ask(old, 'And now?');
  const failed = await ask(blank, 'What broke?');
  await until(() => calls.length === 2);
  calls[1]!.fail();
  await failed.ended;
  store.db.query('DELETE FROM chat_threads WHERE id = ?').run(old);
  // As when many blank chats were opened since.
  chats.discardDraft(blank);
  await page.ended;
  expect(calls[0]!.input.signal.aborted).toBe(true);
  expect(await list()).toMatchObject([{ chat: blank, state: 'failed', question: 'What broke?' }]);
});

test('a question asked without what was tagged for it before says so to a page that comes later', async () => {
  const [chat, other] = [newChat(), newChat()];
  await ask(chat, 'And without it?', { tagged: false });
  await ask(other, 'And this?');
  await until(() => calls.length === 2);
  expect((await list()).map(({ untagged }) => untagged)).toEqual([true, undefined]);
});

test('deleting the chat ends its answer', async () => {
  const chat = newChat();
  const page = await ask(chat, 'One');
  await until(() => calls.length === 1);
  calls[0]!.say('Yes');
  calls[0]!.end();
  await page.ended;
  const again = await ask(chat, 'Two');
  await until(() => calls.length === 2);
  await call('DELETE', `/api/chat/${chat}`);
  await again.ended;
  expect(calls[1]!.input.signal.aborted).toBe(true);
  expect(await list()).toEqual([]);
  expect(() => chats.detail(chat)).toThrow('not_found');
});

test('a failure while nobody looked keeps the question and what was written until it is seen', async () => {
  const chat = newChat();
  const page = await ask(chat, 'What broke?');
  await until(() => calls.length === 1);
  calls[0]!.say('Half an answer');
  await page.leave();
  calls[0]!.fail();
  await until(() => !runs.busy);
  await call('DELETE', `/api/chat/${chat}/draft`);
  expect(chats.detail(chat).turns).toEqual([]);
  expect(await list()).toMatchObject([{ state: 'failed', question: 'What broke?' }]);
  const later = await join(chat, page.run);
  await later.ended;
  expect(later.events).toMatchObject([{ type: 'joined', far: { text: 'Half an answer' } }, { type: 'error', code: 'generation_failed' }]);
  await call('POST', `/api/chat/${chat}/seen`, {});
  expect(await list()).toEqual([]);
  expect(calls).toHaveLength(1);
});

test('closing Lumen ends what is written, and nothing starts after that', async () => {
  const chat = newChat();
  await ask(chat, 'One');
  await until(() => calls.length === 1);
  runs.close();
  expect(calls[0]!.input.signal.aborted).toBe(true);
  expect(runs.busy).toBe(false);
  await expect(ask(chat, 'Two')).rejects.toMatchObject({ code: 'workspace_deleted' });
});

test('in the running program: only the page with the token may look, join and stop, a lost connection stops nothing, and an update waits', async () => {
  let finish = () => {};
  const answer = () => new Response(new ReadableStream({ start(controller) {
    const say = (value: object | string) => controller.enqueue(new TextEncoder().encode(typeof value === 'string' ? value : `data: ${JSON.stringify(value)}\n\n`));
    say(chunk({ role: 'assistant', content: 'At the ' }));
    finish = () => { say(chunk({ content: 'quay.' })); say(chunk({}, 'stop')); say('data: [DONE]\n\n'); controller.close(); };
  } }), { headers: { 'content-type': 'text/event-stream' } });
  const app = openWith(fakeStudio({ loaded: 32_768, answer }).fetcher, cleanup);
  app.store.createRecords('default-notes', [{ title: 'Ferry', body: 'Leaves from the quay' }]);
  const token = newSessionToken();
  const server = startServer({ port: 0, token, routes: app.routes, assets: {}, rootProjectId: app.rootProjectId });
  cleanup.push(() => server.stop(true));
  const reach = (path: string, body?: unknown, headers: Record<string, string> = { 'x-lumen-token': token }, signal?: AbortSignal) => fetch(`http://127.0.0.1:${server.port}${path}`,
    { method: body === undefined ? 'GET' : 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal });
  const { id } = await (await reach('/api/chat', { scope: { kind: 'all' } })).json() as { id: string };
  const connection = new AbortController();
  const run = crypto.randomUUID();
  const response = await reach(`/api/chat/${id}/send`, { question: 'Where?', provider: 'lmstudio', model: MODEL, run, observed: { scope: { kind: 'all' }, studio: [], latest: null } }, undefined, connection.signal);
  const page = listen(response);
  page.ended.catch(() => {});
  await until(() => page.has('delta'));
  connection.abort();
  await Bun.sleep(50);
  expect(await (await reach('/api/held')).json()).toContainEqual({ why: 'answering', project: null });
  for (const headers of [{}, { 'x-lumen-token': newSessionToken() }, { 'x-lumen-token': token, origin: 'https://example.com' }] as Record<string, string>[]) {
    for (const [path, body] of [['/api/answers'], [`/api/chat/${id}/answer`], [`/api/chat/${id}/stop`, { run }], [`/api/chat/${id}/seen`, {}]] as const) {
      const refused = await reach(path, body, headers);
      expect(refused.status).toBe(headers.origin ? 403 : 401);
      expect(await refused.text()).not.toContain('quay');
    }
  }
  // Another project neither sees nor reaches it.
  const { id: project } = await (await reach('/api/workspaces', { name: 'Other', project: 'Other' })).json() as { id: string };
  const elsewhere = { 'x-lumen-token': token, 'x-lumen-project': project };
  expect(await (await reach('/api/answers', undefined, elsewhere)).json()).toEqual([]);
  expect((await reach(`/api/chat/${id}/answer`, undefined, elsewhere)).status).toBe(404);
  await reach(`/api/chat/${id}/stop`, { run }, elsewhere);
  expect(await (await reach('/api/answers')).json()).toMatchObject([{ chat: id, state: 'writing' }]);
  const again = listen(await reach(`/api/chat/${id}/answer?run=${run}`));
  await until(() => again.has('joined'));
  finish();
  await again.ended;
  expect(again.last()).toMatchObject({ type: 'done', detail: { turns: [{ answer: 'At the quay.' }] } });
  expect(await (await reach('/api/held')).json()).toEqual([]);
}, 20_000);

test('a page that joins an answer about files learns when the question came', async () => {
  const { id: record } = store.createRecords('default-notes', [{ title: 'Oven offer', body: '4200 euros' }], 'user')[0]!;
  const [chat, before] = [newChat(), Date.now()];
  const page = await ask(chat, 'What does it say?', { page: { kind: 'files', ids: [record] } });
  await until(() => calls.length === 1);
  const after = Date.now();
  const joined = await join(chat, page.run);
  await until(() => joined.has('joined'));
  const [event] = joined.events as Extract<Event, { type: 'joined' }>[];
  const asked = filesOf({ page: event!.files })[0]!.asked!;
  expect(asked >= before && asked <= after).toBe(true);
  calls[0]!.say('4200 euros.');
  calls[0]!.end();
  await until(() => joined.has('done'));
  expect(chats.detail(chat).turns.at(-1)!.page!.time).toBe(asked);
});
