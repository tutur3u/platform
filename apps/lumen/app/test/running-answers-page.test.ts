import { afterEach, beforeEach, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatDetail, ChatStreamEvent, RunningAnswer } from '../src/chat/types';
import { ApiError, type apiStream } from '../src/ui/api';
import { ChatSession, chatSession, forgetErasedWords, heldSession, type Submission } from '../src/ui/components/conversation-session';
import { keptChat, releaseChat } from '../src/ui/lib/chat-kept';
import { ownsDraft } from '../src/ui/lib/chat-entry';
import { requests } from '../src/ui/request-activity';
import { findAnswers, followAnswers, type Notes } from '../src/ui/running-answers';

const usage = { requests: 0 } as ChatDetail['usage'];
const detail = (id: string, question: string, createdAt = 1): ChatDetail => ({
  studio: [], usage, turns: [{ id: 'a', question, answer: 'Whole', sources: [], provider: 'fixture', model: 'small', createdAt }],
  thread: { id, title: 'Plans', pinned: false, scope: { kind: 'all' }, provider: 'fixture', model: 'small', createdAt: 1, updatedAt: 1 },
});
const held = (chat: string, change: Partial<RunningAnswer> = {}): RunningAnswer =>
  ({ chat, run: crypto.randomUUID(), state: 'writing', question: 'Where is it?', provider: 'fixture', model: 'small', mode: 'standard', latest: null, draft: true, ...change });
const ask = (question: string): Submission => ({ question, provider: 'fixture', model: 'small', thinking: 'standard', locale: 'en', from: { kind: 'draft' },
  observed: { scope: { kind: 'all' }, studio: [], latest: null } });
const far = { age: 5_000, text: 'The first ', steps: [{ kind: 'search', elapsedMs: 3 }, { kind: 'answer', elapsedMs: 40 }], at: [3, 40], read: 900, word: 1_000 } as const;
const joined = (change: object = {}) => ({ type: 'joined', waiting: false, far, ...change }) as unknown as ChatStreamEvent;

function lumen() {
  const calls: { path: string; asks: boolean; emit: (event: ChatStreamEvent) => void; end: () => void; fail: (code: string) => void; accept: () => Promise<unknown> }[] = [];
  const stream = ((path, options) => new Promise<void>((resolve, reject) => {
    options.signal?.addEventListener('abort', () => reject(new ApiError('cancelled')), { once: true });
    calls.push({ path, asks: options.body !== undefined, emit: options.onEvent as never, end: resolve, fail: (code) => reject(new ApiError(code)), accept: () => options.fetch!('http://localhost/accepted') });
  })) as typeof apiStream;
  return { calls, io: { stream, pause: async () => {} } };
}
let client: QueryClient;
let posted: string[];
let number = 0;
const realFetch = globalThis.fetch;
const used: string[] = [];
const next = () => { const id = `run-chat-${++number}`; used.push(id); return id; };
const rest = () => new Promise((resolve) => setTimeout(resolve, 5));
beforeEach(() => {
  client = new QueryClient();
  posted = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    if (init?.method === 'POST') posted.push(String(input));
    return String(input).endsWith('/accepted') ? new Response('') : init?.method === 'POST' ? Response.json({ ok: true }) : Response.json({ error: 'internal_error' }, { status: 500 });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  for (const id of used.splice(0)) { heldSession(id)?.drop(); releaseChat(id); }
  client.clear();
  globalThis.fetch = realFetch;
});

test('an answer to a card keeps what was chosen after a reload, so asking again does not turn the words of the card into the person\'s', async () => {
  const { calls, io } = lumen();
  const session = chatSession(next());
  session.watch(() => {});
  const answers = [{ picked: [1] }];
  const reading = session.join(client, held(session.id, { question: '> Which one?\n> - The second', answers }), io);
  calls[0]!.fail('generation_failed');
  await reading;
  expect(session.read().composer.failures).toMatchObject([{ answers }]);
});

test('after a reload the page shows everything so far, then the rest, and never sends the question', async () => {
  const { calls, io } = lumen();
  const session = chatSession(next());
  session.watch(() => {});
  const answer = held(session.id);
  const reading = session.join(client, answer, io);
  expect(ownsDraft(session.id)).toBe(true);
  expect(session.read().outgoing?.question).toBe('Where is it?');
  calls[0]!.emit(joined({ files: { kind: 'files', narrowed: false, total: 1, deleted: 0, records: [{ id: 'f', title: 'Plan.pdf', collectionId: 'c' }] } }));
  expect(session.message()).toMatchObject({ text: 'The first ', phase: 'read', steps: far.steps, files: [{ record: 'f', name: 'Plan.pdf' }] });
  const { progress } = session.message()!;
  expect(progress!.at[1]! - progress!.at[0]!).toBeCloseTo(37, 3);
  expect(performance.now() - progress!.began).toBeWithin(4_999, 6_000);
  calls[0]!.emit({ type: 'delta', text: 'half' });
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(session.message()?.text).toBe('The first half');
  calls[0]!.emit({ type: 'done', detail: detail(session.id, 'Where is it?') });
  calls[0]!.end();
  expect(await reading).toEqual({ state: 'done' });
  expect(calls.map(({ path, asks }) => [path, asks])).toEqual([[`/api/chat/${session.id}/answer?run=${answer.run}`, false]]);
  expect(posted).toEqual([`/api/chat/${session.id}/seen`]);
  // Found again, it is known already.
  expect(await session.join(client, answer, io)).toBeUndefined();
});

test('a lost connection watches the same answer again and does not ask twice', async () => {
  const { calls, io } = lumen();
  const session = chatSession(next());
  const sending = session.send(client, ask('Where is it?'), io);
  await rest();
  await calls[0]!.accept();
  calls[0]!.emit({ type: 'step', step: { kind: 'search', elapsedMs: 3 } });
  calls[0]!.emit({ type: 'delta', text: 'The fi' });
  calls[0]!.fail('offline');
  await rest();
  calls[1]!.fail('offline');
  await rest();
  calls[2]!.emit(joined());
  expect(session.message()).toMatchObject({ text: 'The first ', steps: far.steps });
  calls[2]!.emit({ type: 'step', step: { kind: 'citations', elapsedMs: 50 } });
  calls[2]!.emit({ type: 'done', detail: detail(session.id, 'Where is it?') });
  calls[2]!.end();
  expect(await sending).toEqual({ state: 'done' });
  expect(calls.map(({ asks }) => asks)).toEqual([true, false, false]);
  expect(new Set(calls.slice(1).map(({ path }) => path)).size).toBe(1);
});

test('Lumen that stays away ends in a message with the question, after a few looks', async () => {
  const { calls, io } = lumen();
  const session = chatSession(next());
  const sending = session.send(client, ask('Where is it?'), io);
  await rest();
  await calls[0]!.accept();
  for (let at = 0; at < 9; at++) { calls[at]!.fail('offline'); await rest(); }
  expect(await sending).toMatchObject({ state: 'failed', error: { code: 'offline' } });
  expect(calls.filter(({ asks }) => asks)).toHaveLength(1);
  expect(session.read().composer.failures).toMatchObject([{ question: 'Where is it?' }]);
});

test('Stop tells Lumen, and leaving does not', async () => {
  const { calls, io } = lumen();
  const session = chatSession(next());
  const leave = session.watch(() => {});
  const sending = session.send(client, ask('Where is it?'), io);
  await rest();
  leave();
  expect(posted).toEqual([]);
  expect(calls).toHaveLength(1);
  session.stop();
  await sending;
  expect(posted).toEqual([`/api/chat/${session.id}/stop`]);
});

test('a new answer has its dot until somebody reads it, also behind a closed window and after a reload', async () => {
  const { calls, io } = lumen();
  const dots = async () => { const { unreadNow } = await import('../src/ui/components/conversation-session'); return [...unreadNow()].filter((id) => mine.includes(id)); };
  const mine: string[] = [];
  const session = chatSession(next());
  mine.push(session.id);
  const leave = session.watch(() => {});
  session.setBehind(true);
  const sending = session.send(client, ask('Where is it?'), io);
  await rest();
  calls[0]!.emit({ type: 'done', detail: detail(session.id, 'Where is it?') });
  calls[0]!.end();
  await sending;
  expect(await dots()).toEqual([session.id]);
  expect(posted).toEqual([]);
  session.setBehind(false);
  expect(await dots()).toEqual([]);
  expect(posted).toEqual([`/api/chat/${session.id}/seen`]);
  leave();
  const notes: Notes = { words: (key) => key, error: String, open: () => {} };
  const other = next();
  mine.push(other);
  const list = (async () => [held(other, { state: 'done' })]) as never;
  await findAnswers(client, notes, list);
  expect(await dots()).toEqual([other]);
  // Its session may have been let go meanwhile.
  new ChatSession(other).watch(() => {})();
  expect(await dots()).toEqual([]);
  // Read or deleted in another window, or deleted with a record. Lumen that cannot be asked says nothing about it.
  const [first, second] = [next(), next()];
  mine.push(first, second);
  await findAnswers(client, notes, (async () => [first, second].map((id) => held(id, { state: 'done' }))) as never);
  await findAnswers(client, notes, (async () => { throw new ApiError('offline'); }) as never);
  expect(await dots()).toEqual([first, second]);
  await findAnswers(client, notes, (async () => [held(second, { state: 'done' })]) as never);
  expect(await dots()).toEqual([second]);
  forgetErasedWords([second]);
  expect(await dots()).toEqual([]);
});

test('an answer that another window stopped, or asks again with more words, leaves no question to try again here', async () => {
  const { calls, io } = lumen();
  const session = chatSession(next());
  const reading = session.join(client, held(session.id), io);
  calls[0]!.emit(joined());
  calls[0]!.fail('cancelled');
  expect(await reading).toEqual({ state: 'stale' });
  expect(session.read()).toMatchObject({ outgoing: undefined, composer: { draft: { text: '' }, failures: [] } });
  expect(session.message()).toBeUndefined();
  expect(session.busy).toBe(false);
  // The whole question is another answer, and this window can watch that one too.
  const whole = held(session.id, { question: 'Where is it?\n\nAnd since when?' });
  const second = session.join(client, whole, io);
  expect(session.read().outgoing).toMatchObject({ question: whole.question });
  // The one who stops it here keeps the words.
  session.stop();
  expect(await second).toMatchObject({ state: 'failed' });
  expect(session.read().composer.failures).toMatchObject([{ question: whole.question }]);
});

test('what failed while nobody looked waits in its chat, and Chat opens there', async () => {
  const { calls, io } = lumen();
  const session = chatSession(next());
  const reading = session.join(client, held(session.id, { state: 'failed' }), io);
  calls[0]!.emit(joined());
  calls[0]!.fail('generation_failed');
  expect(await reading).toMatchObject({ state: 'failed', error: { code: 'generation_failed' } });
  expect(session.read().composer.failures).toMatchObject([{ question: 'Where is it?', text: 'The first ' }]);
  expect(keptChat()).toBe(`draft-${session.id}`);
  expect(posted).toEqual([]);
  session.watch(() => {});
  expect(posted).toEqual([`/api/chat/${session.id}/seen`]);
});

test('an answer ended by a deletion leaves only the own words, whoever hears of it first', async () => {
  const { calls, io } = lumen();
  const session = chatSession(next());
  const sending = session.send(client, ask('> The zebrafinch costs 40\n\nWhy so much?'), io);
  await rest();
  await calls[0]!.accept();
  calls[0]!.emit({ type: 'delta', text: 'The zebrafinch' });
  calls[0]!.fail('answer_erased');
  expect(await sending).toMatchObject({ state: 'failed', error: { code: 'answer_erased' } });
  expect(JSON.stringify(session.read())).not.toContain('zebrafinch');
  forgetErasedWords([], ['r']);
  expect(session.read().composer.failures).toMatchObject([{ question: 'Why so much?', text: '' }]);
  // A page that joined says why as well, with the question to ask again.
  const found = chatSession(next());
  const reading = found.join(client, held(found.id, { question: 'Where do birds sleep?' }), io);
  calls[1]!.emit(joined());
  forgetErasedWords([], ['r']);
  await reading;
  expect(found.read().composer.failures).toMatchObject([{ question: 'Where do birds sleep?', text: '', error: { code: 'answer_erased' } }]);
  // A question that was that record goes with it, also when Lumen ended the answer first.
  const own = chatSession(next());
  const asking = own.join(client, held(own.id, { question: 'Zebrafinch 40', record: 'r' }), io);
  calls[2]!.emit(joined());
  forgetErasedWords([], ['r']);
  await asking;
  expect(JSON.stringify(own.read())).not.toContain('Zebrafinch');
  const last = chatSession(next());
  const ended = last.join(client, held(last.id, { question: 'Zebrafinch 40', record: 'r' }), io);
  calls[3]!.fail('answer_erased');
  await ended;
  forgetErasedWords([], ['r']);
  expect(JSON.stringify(last.read())).not.toContain('Zebrafinch');
});

test('the name of a file deleted for good does not stay in a question whose answer Lumen ended first', async () => {
  const { calls, io } = lumen();
  const session = chatSession(next());
  const sending = session.send(client, { ...ask('What does it say?'), files: [{ id: 'f', name: 'Zebrafinch invoice.pdf', record: 'r' }, { id: 'g', name: 'Harbour.pdf', record: 'kept' }] }, io);
  await rest();
  await calls[0]!.accept();
  calls[0]!.fail('answer_erased');
  await sending;
  forgetErasedWords([], ['r']);
  expect(session.read().composer.failures).toMatchObject([{ question: 'What does it say?', files: [{ name: 'Harbour.pdf' }] }]);
  expect(JSON.stringify(session.read())).not.toContain('Zebrafinch');
});

test('a restart that had to wait is told about Talk, a change on its way and the requests of an import, and hears when nobody can tell', async () => {
  const before = { window: globalThis.window, document: globalThis.document };
  let why: string[] = [], talk = false, broken = false;
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), {}), document: Object.assign(new EventTarget(), { visibilityState: 'visible', querySelector: (query: string) => talk && query.startsWith('[data-working]') ? {} : null }),
    fetch: async (input: unknown) => broken ? Response.json({ error: 'internal_error' }, { status: 500 }) : Response.json(String(input).includes('/api/held') ? why.map((one) => ({ why: one, project: null })) : []),
  });
  try {
    await followAnswers(client, { words: (key) => key, error: String, open: () => {} });
    const said = async () => [await window.lumenAnswering!(), await window.lumenOccupied!()];
    expect(await said()).toEqual([false, false]);
    why = ['drafts'];
    expect(await said()).toEqual([false, false]);
    // Lumen's own work in the background.
    why = ['reading', 'connecting'];
    expect(await said()).toEqual([false, false]);
    why = ['answering'];
    expect(await said()).toEqual([true, true]);
    why = [];
    talk = true;
    expect(await said()).toEqual([false, true]);
    talk = false;
    const ended = requests.start();
    expect(await said()).toEqual([false, true]);
    ended();
    let done = () => {};
    const change = client.getMutationCache().build(client, { mutationFn: () => new Promise<void>((resolve) => { done = resolve; }) }).execute(undefined);
    await rest();
    expect(await said()).toEqual([false, true]);
    done();
    await change;
    expect(await said()).toEqual([false, false]);
    broken = true;
    await expect(window.lumenAnswering!()).rejects.toThrow();
    await expect(window.lumenOccupied!()).rejects.toThrow();
  } finally { Object.assign(globalThis, before); }
});

test('a reply with look-ups is shown to a page that joins as to the one that asked, and stays without what was tagged when it failed', async () => {
  const { calls, io } = lumen();
  const session = chatSession(next());
  const reading = session.join(client, held(session.id, { untagged: true }), io);
  const found = { kind: 'search', elapsedMs: 50, count: 2, lookup: { kind: 'search', words: 'Zebrafinch' } };
  calls[0]!.emit(joined({ far: { ...far, text: '', word: undefined, read: undefined, steps: [...far.steps, found], at: [...far.at, 50], looking: { list: [{ kind: 'open' }], after: 1, since: 60 } } }));
  expect(session.message()).toMatchObject({ text: '', tags: [], progress: { read: undefined, word: undefined, looking: { list: [{ kind: 'open' }], after: 1 } } });
  const { began, looking } = session.message()!.progress!;
  expect(looking!.since! - began).toBeCloseTo(60, 3);
  calls[0]!.emit({ type: 'delta', text: 'One moment.' });
  calls[0]!.emit({ type: 'again' });
  expect(session.message()).toMatchObject({ text: '', progress: { word: undefined } });
  expect(JSON.stringify(session.message())).toContain('Zebrafinch');
  calls[0]!.fail('provider_error');
  await reading;
  const { failures } = session.read().composer;
  expect(failures).toMatchObject([{ question: 'Where is it?', tags: [] }]);
  expect(JSON.stringify(failures)).not.toContain('Zebrafinch');
});

test('a page that joins knows what was tagged, so it is there again when the question comes back', async () => {
  const { calls, io } = lumen();
  const question = 'What does @Tall fern need?';
  const session = chatSession(next());
  const reading = session.join(client, held(session.id, { state: 'waiting', question }), io);
  calls[0]!.emit(joined({ waiting: true, tags: [{ type: 'record', id: 'fern', at: [10, 20] }, { type: 'dataset', id: 'plants' }, { type: 'record', id: 'moss' }] }));
  const tags = [{ type: 'record', id: 'fern', label: 'Tall fern' }, { type: 'dataset', id: 'plants' }, { type: 'record', id: 'moss' }];
  expect(session.message()?.tags).toEqual(tags as never);
  calls[0]!.fail('chat_tag_gone');
  await reading;
  expect(session.read().composer.failures).toMatchObject([{ question, tags }]);
  // Also when a deletion for good ended it. Then only the marks count, and the box says which one is gone.
  const other = chatSession(next());
  const ended = other.join(client, held(other.id, { question }), io);
  calls[1]!.emit(joined({ tags: [{ type: 'record', id: 'fern', at: [10, 20] }] }));
  calls[1]!.fail('answer_erased');
  await ended;
  expect(other.read().composer.failures).toMatchObject([{ question, clean: true, tags: [{ type: 'record', id: 'fern' }] }]);
});
