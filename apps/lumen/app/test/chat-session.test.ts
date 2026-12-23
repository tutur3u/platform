import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatDetail, ChatStreamEvent } from '../src/chat/types';
import { ApiError, type apiStream } from '../src/ui/api';
import { changeDraft, chatQuery, emptyDraft, replaceDraft } from '../src/ui/chat-api';
import { followsAfter } from '../src/ui/components/conversation-scroll';
import { ChatSession, clearUnsent, keepUnsent, pace, SENT_SHOWN, type Submission, unsentWords } from '../src/ui/components/conversation-session';
import { chatLink, keepsChat, keptChat, releaseChat } from '../src/ui/lib/chat-kept';
import { openChatEntry, openDraft, ownsDraft, rememberConversation } from '../src/ui/lib/chat-entry';

const usage = { requests: 0 } as ChatDetail['usage'];
const turn = (id: string, question: string, createdAt = 1) => ({ id, question, answer: `Answer to ${question}`, sources: [], provider: 'fixture', model: 'small', createdAt });
const detail = (id: string, turns: ChatDetail['turns']): ChatDetail => ({
  studio: [], usage, turns,
  thread: { id, title: 'Plans', pinned: false, scope: { kind: 'all' }, provider: 'fixture', model: 'small', createdAt: 1, updatedAt: 1 },
});
const ask = (question: string, change: Partial<Submission> = {}): Submission => ({
  question, provider: 'fixture', model: 'small', thinking: 'standard', locale: 'en', from: { kind: 'draft' },
  observed: { scope: { kind: 'all' }, studio: [], latest: null }, ...change,
});

/** A model server under the test's control: nothing arrives until it is told to. */
function server() {
  const calls: { path: string; emit: (event: ChatStreamEvent) => void; end: () => void; fail: (error: Error) => void; accept: () => Promise<unknown> }[] = [];
  const stream = ((path, options) => new Promise<void>((resolve, reject) => {
    options.signal?.addEventListener('abort', () => reject(new ApiError('cancelled')), { once: true });
    calls.push({ path, emit: options.onEvent as never, end: resolve, fail: reject, accept: () => options.fetch!('http://localhost/accepted') });
  })) as typeof apiStream;
  return { calls, io: { stream, pause: async () => {} } };
}

let client: QueryClient;
let stored: ChatDetail | undefined;
let made: ChatSession[];
let number = 0;
const realFetch = globalThis.fetch;
const make = (id = `chat-${++number}`, words?: string, later?: ConstructorParameters<typeof ChatSession>[2]) => {
  const session = new ChatSession(id, words, later);
  made.push(session);
  return session;
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(() => {
  client = new QueryClient();
  stored = undefined;
  made = [];
  globalThis.fetch = (async (input: unknown) => String(input).endsWith('/accepted') ? new Response('')
    : stored ? Response.json(stored) : Response.json({ error: 'internal_error' }, { status: 500 })) as unknown as typeof fetch;
});
afterEach(() => {
  for (const session of made) session.drop();
  clearUnsent();
  client.clear();
  globalThis.fetch = realFetch;
});

test('one frame of many presses sends once', async () => {
  const { calls, io } = server();
  const session = make();
  const first = session.send(client, ask('Once'), io);
  expect(await session.send(client, ask('Once'), io)).toBeUndefined();
  expect(calls).toHaveLength(1);
  calls[0]!.emit({ type: 'done', detail: detail(session.id, [turn('a', 'Once')]) });
  calls[0]!.end();
  expect(await first).toEqual({ state: 'done' });
});

test('a reply goes on while nobody looks, and lands in its own chat', async () => {
  const { calls, io } = server();
  const [here, other] = [make(), make()];
  const keys = [here, other].map(({ id }) => chatQuery(id).queryKey);
  client.setQueryData(keys[0]!, detail(here.id, []));
  client.setQueryData(keys[1]!, detail(other.id, [turn('z', 'Other')]));
  const leave = here.watch(() => {});
  const sending = here.send(client, ask('Mine'), io);
  calls[0]!.emit({ type: 'delta', text: 'Half ' });
  leave();
  other.watch(() => {});
  expect(here.busy).toBe(true);
  expect(keptChat()).toBe(chatLink(here.id, true));
  calls[0]!.emit({ type: 'delta', text: 'done' });
  calls[0]!.emit({ type: 'done', detail: detail(here.id, [turn('a', 'Mine')]) });
  calls[0]!.end();
  await sending;
  expect(client.getQueryData<ChatDetail>(keys[0]!)?.turns.map((item) => item.id)).toEqual(['a']);
  expect(client.getQueryData<ChatDetail>(keys[1]!)?.turns.map((item) => item.id)).toEqual(['z']);
  expect(here.read()).toMatchObject({ freshTurnId: 'a', composer: { failures: [] } });
  expect(here.read().outgoing).toBeUndefined();
  // Chat opens there until it is seen.
  expect(keptChat()).toBe(here.id);
  here.watch(() => {});
  expect(keepsChat(here.id)).toBe(false);
});

test('Chat opens the chat still being answered instead of a blank one', async () => {
  const { io } = server();
  const session = make();
  openDraft(session.id);
  void session.send(client, ask('First'), io);
  openDraft('another');
  expect(ownsDraft(session.id)).toBe(true);
  expect(await openChatEntry(new AbortController().signal)).toBe(`draft-${session.id}`);
  releaseChat(session.id);
  expect(ownsDraft(session.id)).toBe(false);
  rememberConversation('another');
});

test('a second chat waits for the first reply, and can be stopped while it waits', async () => {
  const { calls, io } = server();
  const [first, second, third] = [make(), make(), make()];
  const one = first.send(client, ask('One'), io);
  const two = second.send(client, ask('Two'), io);
  const three = third.send(client, ask('Three'), io);
  await settled();
  expect(calls).toHaveLength(1);
  expect(second.read().waiting).toBe(true);
  second.stop();
  expect(await two).toEqual({ state: 'failed', error: undefined });
  expect(second.read().composer.failures.map((item) => item.question)).toEqual(['Two']);
  await settled();
  // Leaving the line does not let the next one in early.
  expect(calls).toHaveLength(1);
  first.stop();
  await one;
  await settled();
  expect(calls.map((call) => call.path)).toEqual([first, third].map(({ id }) => `/api/chat/${id}/send`));
  third.stop();
  await three;
});

test('sending right after a stop tries again while Lumen lets go of the last reply', async () => {
  let tries = 0;
  const stream = (async (_, options) => {
    if (++tries < 3) throw new ApiError('generation_busy');
    options.onEvent({ type: 'done', detail: detail('x', [turn('a', 'Again')]) } as never);
  }) as typeof apiStream;
  expect(await make().send(client, ask('Again'), { stream, pause: async () => {} })).toEqual({ state: 'done' });
  expect(tries).toBe(3);
  tries = -100;
  const session = make();
  expect(await session.send(client, ask('Never'), { stream, pause: async () => {} })).toMatchObject({ state: 'failed', error: { code: 'generation_busy' } });
  expect(tries).toBe(-95);
  expect(session.read().composer.failures).toHaveLength(1);
});

test('the check is asked after the wait, and a refused question stays while the next ones go', async () => {
  const { calls, io } = server();
  const [first, second, third, fourth] = [make(), make(), make(), make()];
  let refused: ApiError | undefined;
  const check = async () => { if (refused) throw refused; };
  const one = first.send(client, ask('One'), io);
  const two = second.send(client, { ...ask('Two'), check }, io);
  const three = third.send(client, { ...ask('Three'), check }, io);
  const four = fourth.send(client, { ...ask('Four'), check: async () => {} }, io);
  await settled();
  expect(second.read().waiting).toBe(true);
  refused = new ApiError('chat_model_changed');
  first.stop();
  await one;
  expect(await two).toEqual({ state: 'failed', error: refused });
  expect(await three).toEqual({ state: 'failed', error: refused });
  await settled();
  expect(calls.map((call) => call.path)).toEqual([first, fourth].map(({ id }) => `/api/chat/${id}/send`));
  expect([second, third].map((session) => session.read().composer.failures.map((item) => item.question))).toEqual([['Two'], ['Three']]);
  expect([second, third].map((session) => session.busy)).toEqual([false, false]);
  // Allowed again, but nobody asked: nothing goes by itself.
  refused = undefined;
  fourth.stop();
  await four;
  await settled();
  expect(calls).toHaveLength(2);
});

test('the check is asked before every try, and can be stopped', async () => {
  let tries = 0;
  let checks = 0;
  const stream = (async () => { tries++; throw new ApiError('generation_busy'); }) as typeof apiStream;
  const session = make();
  const check = async () => { if (++checks > 2) throw new ApiError('chat_model_none'); };
  expect(await session.send(client, { ...ask('Tries'), check }, { stream, pause: async () => {} })).toMatchObject({ state: 'failed', error: { code: 'chat_model_none' } });
  expect(tries).toBe(2);
  const hanging = make();
  const sending = hanging.send(client, { ...ask('Stopped'), check: () => new Promise(() => {}) }, { stream, pause: async () => {} });
  await settled();
  hanging.stop();
  expect(await sending).toEqual({ state: 'failed', error: undefined });
  expect(tries).toBe(2);
  expect(hanging.read().composer.failures.map((item) => item.question)).toEqual(['Stopped']);
});

test('stopping keeps the words that arrived, and a retry takes the failed message away', async () => {
  const { calls, io } = server();
  const session = make();
  const sending = session.send(client, ask('Long one'), io);
  calls[0]!.emit({ type: 'delta', text: 'The first ' });
  calls[0]!.emit({ type: 'delta', text: 'half' });
  session.stop();
  await sending;
  const [failed] = session.read().composer.failures;
  expect(failed).toMatchObject({ question: 'Long one', text: 'The first half', error: undefined });
  void session.send(client, ask('Long one', { from: { kind: 'failed', id: failed!.id } }), io);
  expect(session.read().composer.failures).toEqual([]);
});

test('a reply stored at the moment of the stop is shown, not offered again', async () => {
  const { calls, io } = server();
  const session = make();
  session.watch(() => {});
  const sending = session.send(client, ask('Just in time'), io);
  await calls[0]!.accept();
  stored = detail(session.id, [turn('a', 'Just in time', 9)]);
  session.stop();
  expect(await sending).toEqual({ state: 'done' });
  expect(session.read()).toMatchObject({ freshTurnId: 'a', composer: { failures: [] } });
});

test('an older reply to the same words does not hide a failure', async () => {
  const { calls, io } = server();
  const session = make();
  stored = detail(session.id, [turn('a', 'Same words', 9)]);
  const sending = session.send(client, ask('Same words', { observed: { scope: { kind: 'all' }, studio: [], latest: { id: 'a', createdAt: 9 } } }), io);
  await calls[0]!.accept();
  calls[0]!.fail(new ApiError('offline'));
  expect(await sending).toMatchObject({ state: 'failed', error: { code: 'offline' } });
  expect(session.read().composer.failures).toHaveLength(1);
});

test('a refetch that began before the reply was stored cannot take it away', async () => {
  const { calls, io } = server();
  const session = make();
  session.watch(() => {});
  const { queryKey } = chatQuery(session.id);
  client.setQueryData(queryKey, detail(session.id, []));
  const sending = session.send(client, ask('Kept'), io);
  let answer!: (value: ChatDetail) => void;
  const refetch = client.fetchQuery({ queryKey, staleTime: 0, queryFn: ({ signal }) => { void signal; return new Promise<ChatDetail>((resolve) => { answer = resolve; }); } }).catch(() => {});
  await settled();
  calls[0]!.emit({ type: 'done', detail: detail(session.id, [turn('a', 'Kept')]) });
  calls[0]!.end();
  await sending;
  answer(detail(session.id, []));
  await refetch;
  expect(client.getQueryData<ChatDetail>(queryKey)?.turns).toHaveLength(1);
});

test('a fast reply reaches the page in a few pieces, and the rest of the page in none', async () => {
  const { calls, io } = server();
  const timers: (() => void)[] = [];
  const session = make(undefined, undefined, (run) => timers.push(run));
  let page = 0; let reply = 0;
  session.watch(() => { page++; });
  session.watchReply(() => { reply++; });
  void session.send(client, ask('Everything'), io);
  await calls[0]!.accept();
  // The change from Sent to Read and the step that begins with it are each drawn once, by themselves.
  calls[0]!.emit({ type: 'read' });
  expect(timers.length).toBe(2);
  while (timers.length) timers.shift()!();
  page = reply = 0;
  // 80 pieces a second for ten seconds, with the page drawing after every eighth.
  for (let piece = 1; piece <= 800; piece++) {
    calls[0]!.emit({ type: 'delta', text: 'word ' });
    if (piece % 8 === 0) { expect(timers.length).toBeLessThanOrEqual(1); timers.shift()?.(); }
  }
  expect(page).toBe(0);
  expect(reply).toBe(100);
  expect(session.message()?.text).toBe('word '.repeat(800));
});

test('a question is read once the model begins, never before Sent was seen, and never after a stop or a failure', async () => {
  const { calls, io } = server();
  const timers: { run: () => void; ms: number }[] = [];
  const session = make(undefined, undefined, (run, ms) => timers.push({ run, ms }));
  const phase = () => session.message()?.phase;
  const ran = () => { for (const { run } of timers.splice(0)) run(); };
  void session.send(client, ask('One'), io);
  expect(phase()).toBe('sending');
  await calls[0]!.accept();
  // What Lumen does before the model has the question is not the model reading it.
  calls[0]!.emit({ type: 'step', step: { kind: 'search', elapsedMs: 1 } });
  ran();
  expect(phase()).toBe('sent');
  calls[0]!.emit({ type: 'read' });
  calls[0]!.emit({ type: 'delta', text: 'Words' });
  expect(phase()).toBe('sent');
  expect(timers[0]!.ms).toBeGreaterThan(SENT_SHOWN / 2);
  expect(timers[0]!.ms).toBeLessThanOrEqual(SENT_SHOWN);
  ran();
  expect(phase()).toBe('read');

  // Stopped, then asked again under the same name: what was noticed for the first try says nothing about the second.
  session.stop();
  await settled();
  const [failed] = session.read().composer.failures;
  void session.send(client, ask('One', { id: failed!.id, from: { kind: 'failed', id: failed!.id } }), io);
  await calls[1]!.accept();
  calls[1]!.emit({ type: 'read' });
  session.stop();
  ran();
  expect(phase()).not.toBe('read');
  await settled();
  void session.send(client, ask('One', { id: failed!.id, from: { kind: 'failed', id: failed!.id } }), io);
  await calls[2]!.accept();
  ran();
  expect(phase()).toBe('sent');
  calls[2]!.emit({ type: 'read' });
  calls[2]!.fail(new ApiError('generation_failed'));
  await settled();
  ran();
  expect(session.message()).toBeUndefined();
  expect(session.read().composer.failures.at(-1)?.phase).toBe('sent');
});

test('longer replies are drawn less often, never less than six times a second', () => {
  expect(pace(0)).toBeLessThan(pace(4_000));
  expect(pace(1_000_000)).toBeLessThanOrEqual(1_000 / 6);
});

describe('words that were typed', () => {
  const failures: never[] = [];

  test('editing an earlier message sets the draft aside and brings it back', () => {
    const typed = { draft: { text: 'Half a question', quote: 'Said' }, failures };
    const editing = replaceDraft(typed, { text: 'Old one', editing: 'a' });
    expect(editing).toMatchObject({ draft: { text: 'Old one', editing: 'a' }, aside: typed.draft });
    // Another edit, and emptying the field by hand, still leave it waiting.
    expect(replaceDraft(editing, { text: 'Other', editing: 'b' }).aside).toEqual(typed.draft);
    expect(changeDraft(editing, { text: '', editing: 'a' })).toMatchObject({ draft: { text: '' }, aside: typed.draft });
    // Cancelling and sending both bring it back.
    expect(changeDraft(editing, { text: '' }).draft).toEqual(typed.draft);
    expect(emptyDraft(editing)).toEqual({ ...typed, aside: undefined });
  });

  test('a chat keeps its draft and failures while another one is open', () => {
    const session = make();
    const leave = session.watch(() => {});
    session.compose((state) => ({ ...state, draft: { text: 'Not yet sent' } }));
    leave();
    expect(session.read().composer.draft.text).toBe('Not yet sent');
    expect(session.words()).toBe('Not yet sent');
  });

  test('words left in a chat that was never sent wait for the next new one', () => {
    keepUnsent('');
    expect(unsentWords()).toBe('');
    keepUnsent('Where is the lease?');
    expect(make(undefined, unsentWords()).read().composer.draft.text).toBe('Where is the lease?');
  });
});

test('any move up leaves the end, and only reaching it follows again', () => {
  expect(followsAfter(true, { top: 997, before: 1000, distance: 3 })).toBe(false);
  expect(followsAfter(false, { top: 990, before: 980, distance: 10 })).toBe(true);
  expect(followsAfter(false, { top: 500, before: 400, distance: 500 })).toBe(false);
  // Gliding down to an end that keeps moving away.
  expect(followsAfter(true, { top: 500, before: 400, distance: 500 })).toBe(true);
  // The browser moves up by itself when a reply folds.
  expect(followsAfter(true, { top: 300, before: 900, distance: 0 })).toBe(true);
});

test('sending a reply does not count as scrolling away, although the smaller box moves the thread up', () => {
  // The quote above the box went, so the thread got taller while the question was added below.
  expect(followsAfter(true, { top: 193, before: 215, distance: 183, taller: true })).toBe(true);
  expect(followsAfter(true, { top: 193, before: 215, distance: 183 })).toBe(false);
  // Somebody who had already scrolled away stays there.
  expect(followsAfter(false, { top: 193, before: 215, distance: 183, taller: true })).toBe(false);
});
