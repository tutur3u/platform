import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatDetail, ChatStreamEvent } from '../src/chat/types';
import { ApiError, type apiStream } from '../src/ui/api';
import { changeDraft, chatQuery, emptyDraft, replaceDraft } from '../src/ui/chat-api';
import { followsAfter } from '../src/ui/components/conversation-scroll';
import { STOP_MS } from '../src/ui/components/answer-stops';
import { ChatSession, clearUnsent, keepUnsent, pace, READ_AFTER, type Submission, unsentWords } from '../src/ui/components/conversation-session';
import { chatLink, keepsChat, keptChat, releaseChat } from '../src/ui/lib/chat-kept';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { followSpeech, followTyping } from '../src/ui/lib/typed-text';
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

test('chats are answered beside each other, and one says when Lumen lets it wait', async () => {
  const { calls, io } = server();
  const timers: (() => void)[] = [];
  const [first, second] = [make(), make(undefined, undefined, (run) => timers.push(run))];
  const one = first.send(client, ask('One'), io);
  const two = second.send(client, ask('Two'), io);
  await settled();
  expect(calls.map((call) => call.path)).toEqual([first, second].map(({ id }) => `/api/chat/${id}/send`));
  await calls[1]!.accept();
  calls[1]!.emit({ type: 'waiting', waiting: true });
  expect(second.read().waiting).toBe(true);
  // Nobody reads it before it is its turn.
  while (timers.length) timers.shift()!();
  expect(second.message()?.phase).toBe('sent');
  calls[1]!.emit({ type: 'waiting', waiting: false });
  expect(second.read().waiting).toBe(false);
  while (timers.length) timers.shift()!();
  expect(second.message()?.phase).toBe('read');
  second.stop();
  expect(await two).toEqual({ state: 'failed', error: undefined });
  expect(second.read().composer.failures.map((item) => item.question)).toEqual(['Two']);
  expect(first.busy).toBe(true);
  first.stop();
  await one;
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

test('a refused question stays while the next ones go, and goes nowhere by itself later', async () => {
  const { calls, io } = server();
  const [second, fourth] = [make(), make()];
  let refused: ApiError | undefined = new ApiError('chat_model_changed');
  const check = async () => { if (refused) throw refused; };
  const two = second.send(client, { ...ask('Two'), check }, io);
  const four = fourth.send(client, { ...ask('Four'), check: async () => {} }, io);
  expect(await two).toEqual({ state: 'failed', error: refused });
  await settled();
  expect(calls.map((call) => call.path)).toEqual([`/api/chat/${fourth.id}/send`]);
  expect(second.read().composer.failures.map((item) => item.question)).toEqual(['Two']);
  expect(second.busy).toBe(false);
  // Allowed again, but nobody asked: nothing goes by itself.
  refused = undefined;
  fourth.stop();
  await four;
  await settled();
  expect(calls).toHaveLength(1);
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
  await settled();
  // Lumen does not know the reply any more.
  calls[1]!.fail(new ApiError('not_found'));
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
  // One waits to say Read by itself. The change that comes with the first of the reply is drawn once.
  expect(timers.length).toBe(1);
  calls[0]!.emit({ type: 'read' });
  expect(timers.length).toBe(2);
  // With its first word the question is closed, which the box has to know once.
  calls[0]!.emit({ type: 'delta', text: 'word ' });
  while (timers.length) timers.shift()!();
  page = reply = 0;
  // 80 pieces a second for ten seconds, with the page drawing after every eighth.
  for (let piece = 2; piece <= 801; piece++) {
    calls[0]!.emit({ type: 'delta', text: 'word ' });
    if (piece % 8 === 1) { expect(timers.length).toBeLessThanOrEqual(1); timers.shift()?.(); }
  }
  expect(page).toBe(0);
  expect(reply).toBe(100);
  expect(session.message()?.text).toBe('word '.repeat(801));
});

describe('more is written while the question is on its way', () => {
  const start = async (question = 'What is due?', change: Partial<Submission> = {}) => {
    const { calls, io } = server();
    const bodies: { question: string }[] = [];
    const stream = ((path, options) => { bodies.push(options.body as never); return io.stream(path, options); }) as typeof apiStream;
    const session = make();
    session.compose((composer) => ({ ...composer, draft: { text: question } }));
    const sending = session.send(client, ask(question, change), { ...io, stream });
    return { calls, bodies, session, sending };
  };

  test('one part that was pasted or dictated decides for the whole question what may leave to the web', async () => {
    for (const how of ['insertText', 'insertFromPaste', 'speech']) {
      const [first, more] = [`First ${how}`, `More ${how}`]; followTyping('', first, 'insertText');
      if (how === 'speech') followSpeech('', more); else followTyping('', more, how);
      const { calls, bodies, session, sending } = await start(first); await calls[0]!.accept(); session.add(more); await settled();
      expect([how, ...(bodies as { typed?: boolean; dictated?: boolean }[]).map(({ typed, dictated }) => [typed, dictated])]).toEqual([how, [true, undefined], [how !== 'insertFromPaste', how === 'speech' || undefined]]);
      calls[1]!.emit({ type: 'done', detail: detail(session.id, [turn('a', `${first}\n\n${more}`)]) });
      calls[1]!.end(); await sending;
    }
  });
  test('the question goes again as a whole, and only its answer is shown', async () => {
    const { calls, bodies, session, sending } = await start();
    expect(session.takes('For the garden')).toBe(false);
    await calls[0]!.accept();
    calls[0]!.emit({ type: 'opening', text: 'I will look at your tasks.' });
    calls[0]!.emit({ type: 'step', step: { kind: 'search', elapsedMs: 1 } });
    expect(session.add('  ')).toBe(false);
    expect(session.add('For the garden')).toBe(true);
    expect(session.message()).toMatchObject({ question: 'What is due?\n\nFor the garden', phase: 'sending', text: '' });
    expect([session.message()?.opening, session.message()?.steps]).toEqual([undefined, undefined]);
    // The first request may still say something.
    calls[0]!.emit({ type: 'delta', text: 'Too early' });
    await settled();
    expect(bodies.map(({ question }) => question)).toEqual(['What is due?', 'What is due?\n\nFor the garden']);
    await calls[1]!.accept();
    expect(session.add('This week')).toBe(true);
    await settled();
    await calls[2]!.accept();
    calls[2]!.emit({ type: 'delta', text: 'The beds' });
    expect(session.takes('Late')).toBe(false);
    expect(session.add('Late')).toBe(false);
    const whole = 'What is due?\n\nFor the garden\n\nThis week';
    calls[2]!.emit({ type: 'done', detail: detail(session.id, [turn('a', whole)]) });
    calls[2]!.end();
    expect(await sending).toEqual({ state: 'done' });
    expect(bodies.map(({ question }) => question).at(-1)).toBe(whole);
    expect(calls).toHaveLength(3);
  });

  test('an answer to a card stays exactly what was chosen on it', async () => {
    const answers = [{ picked: [0] }], question = '> Which garden?\n> - The small one';
    const { calls, bodies, session, sending } = await start(question, { answers });
    await calls[0]!.accept();
    calls[0]!.emit({ type: 'step', step: { kind: 'search', elapsedMs: 1 } });
    expect([session.takes('And the beds'), session.add('And the beds')]).toEqual([false, false]);
    calls[0]!.emit({ type: 'done', detail: detail(session.id, [turn('a', question)]) });
    calls[0]!.end();
    expect(await sending).toEqual({ state: 'done' });
    expect(bodies).toMatchObject([{ question, answers }]);
  });

  test('Lumen ends the first answer before it gets the whole question, as an answer goes on without its page', async () => {
    const { calls, bodies, session, sending } = await start();
    const stops: { path: string; run?: string; asked: number }[] = [];
    let ended!: () => void;
    const { fetch: before } = globalThis;
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      if (!String(input).endsWith('/stop')) return before(input as string, init);
      stops.push({ path: String(input), run: JSON.parse(String(init!.body)).run, asked: calls.length });
      await new Promise<void>((resolve) => { ended = resolve; });
      return Response.json(null);
    }) as unknown as typeof fetch;
    await calls[0]!.accept();
    calls[0]!.emit({ type: 'waiting', waiting: true });
    session.add('For the garden');
    expect(session.read().waiting).toBe(false);
    await settled();
    const [first] = bodies as unknown as { run: string }[];
    expect(stops).toEqual([{ path: `/api/chat/${session.id}/stop`, run: first!.run, asked: 1 }]);
    expect(calls).toHaveLength(1);
    ended();
    await settled();
    expect(calls).toHaveLength(2);
    expect((bodies[1] as unknown as { run: string }).run).not.toBe(first!.run);
    calls[1]!.emit({ type: 'done', detail: detail(session.id, [turn('a', 'What is due?\n\nFor the garden')]) });
    calls[1]!.end();
    expect(await sending).toEqual({ state: 'done' });
  });

  /** Lumen's answers to the stops, in this order, and then a good one each time. */
  const stopping = (...replies: (() => Promise<Response>)[]) => {
    const stops: string[] = [];
    const { fetch: before } = globalThis;
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      if (!String(input).endsWith('/stop')) return before(input as string, init);
      stops.push(JSON.parse(String(init!.body)).run);
      // As a real one does when its time is up.
      return Promise.race([replies.shift()?.() ?? Response.json({ ok: true }),
        new Promise<never>((_, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('timed out')), { once: true }))]);
    }) as unknown as typeof fetch;
    return stops;
  };
  const lost = () => Promise.reject(new TypeError('failed'));
  const runs = (bodies: object[]) => bodies.map((body) => (body as { run: string }).run);

  test('a stop that got lost is sent again before each new try, until Lumen has it', async () => {
    const { calls, bodies, session, sending } = await start();
    const stops = stopping(lost, lost);
    await calls[0]!.accept();
    session.add('For the garden');
    await settled();
    expect(stops).toHaveLength(1);
    calls[1]!.fail(new ApiError('generation_busy'));
    await settled();
    calls[2]!.fail(new ApiError('generation_busy'));
    await settled();
    // Lumen heard the third one.
    calls[3]!.fail(new ApiError('generation_busy'));
    await settled();
    const [first] = runs(bodies);
    expect(stops).toEqual([first!, first!, first!]);
    expect(bodies.slice(1).map(({ question }) => question)).toEqual(Array(4).fill('What is due?\n\nFor the garden'));
    calls[4]!.emit({ type: 'done', detail: detail(session.id, [turn('a', 'What is due?\n\nFor the garden')]) });
    calls[4]!.end();
    expect(await sending).toEqual({ state: 'done' });
  });

  test('a stop that never answers holds the question back for a short time only', async () => {
    const { calls, session, sending } = await start();
    const stops = stopping(() => new Promise(() => {}));
    await calls[0]!.accept();
    const began = performance.now();
    session.add('For the garden');
    await settled();
    expect(calls).toHaveLength(1);
    while (calls.length < 2 && performance.now() - began < 2 * STOP_MS) await settled();
    expect(calls).toHaveLength(2);
    expect(performance.now() - began).toBeGreaterThan(STOP_MS - 100);
    // And Stop does not wait for it.
    calls[1]!.fail(new ApiError('generation_busy'));
    session.stop();
    expect(await sending).toMatchObject({ state: 'failed' });
    expect(stops.length).toBeGreaterThan(1);
  }, 10_000);

  test('no stop was heard and the question failed: the first answer is ended before it is tried again', async () => {
    const { calls, bodies, session, sending } = await start();
    const stops = stopping(...Array(5).fill(lost));
    await calls[0]!.accept();
    session.add('For the garden');
    for (let at = 1; at <= 5; at++) { await settled(); calls[at]!.fail(new ApiError('generation_busy')); }
    expect(await sending).toMatchObject({ state: 'failed', error: { code: 'generation_busy' } });
    expect(stops).toHaveLength(5);
    const { io } = server();
    const seen: string[] = [];
    const again = session.send(client, ask('What is due?\n\nFor the garden'), { ...io, stream: (async () => { seen.push(...stops.slice(5)); throw new ApiError('provider_error'); }) as unknown as typeof apiStream });
    await again;
    expect(seen).toEqual([runs(bodies)[0]!]);
  });

  test('the connection is lost, and what is added while the answer is looked for again still goes with the question', async () => {
    const { calls, bodies, session, sending } = await start();
    await calls[0]!.accept();
    calls[0]!.fail(new ApiError('offline'));
    await settled();
    expect(calls[1]!.path).toContain('/answer?run=');
    expect(session.add('For the garden')).toBe(true);
    await settled();
    expect(calls).toHaveLength(3);
    expect(bodies[2]!.question).toBe('What is due?\n\nFor the garden');
    calls[2]!.emit({ type: 'done', detail: detail(session.id, [turn('a', 'What is due?\n\nFor the garden')]) });
    calls[2]!.end();
    expect(await sending).toEqual({ state: 'done' });
  });

  test('Stop ends it, and the whole question stays', async () => {
    const { calls, session, sending } = await start();
    await calls[0]!.accept();
    session.add('For the garden');
    await settled();
    session.stop();
    expect(await sending).toMatchObject({ state: 'failed' });
    expect(calls).toHaveLength(2);
    expect(session.read()).toMatchObject({ open: undefined, composer: { failures: [{ question: 'What is due?\n\nFor the garden' }] } });
  });

  test('what came too late for the stored answer waits in the box', async () => {
    const { calls, session, sending } = await start();
    stored = detail(session.id, [turn('a', 'What is due?')]);
    await calls[0]!.accept();
    session.add('For the garden');
    await settled();
    calls[1]!.fail(new ApiError('chat_stale'));
    expect(await sending).toMatchObject({ state: 'stale' });
    expect(session.read().composer).toMatchObject({ draft: { text: 'For the garden' }, failures: [] });
  });

  test.each([['the chat was changed elsewhere', 'an older question'], ['the chat cannot be read', '']])('nothing was answered (%s): the whole question goes back into the box', async (_, last) => {
    const { calls, session, sending } = await start();
    if (last) stored = detail(session.id, [turn('a', last)]);
    await calls[0]!.accept();
    session.add('For the garden');
    await settled();
    calls[1]!.fail(new ApiError('chat_stale'));
    const question = 'What is due?\n\nFor the garden';
    expect(await sending).toMatchObject({ state: 'stale', question });
    expect(session.read().composer).toMatchObject({ draft: { text: question }, failures: [] });
  });

  test('a record deleted for good meanwhile: the whole question goes back into the box', async () => {
    const { calls, session, sending } = await start();
    await calls[0]!.accept();
    session.add('For the garden');
    await settled();
    session.forgetErased(false, []);
    await sending;
    expect(session.read().composer).toMatchObject({ draft: { text: 'What is due?\n\nFor the garden' }, failures: [] });
  });

  test.each([
    ['chat_model_changed', 'chat_added'], ['chat_model_none', 'chat_added'], ['suggest_model_changed', 'chat_added'], ['record_erased', 'chat_added'], ['key_denied', 'chat_added'], ['chat_tag_gone', 'chat_added_tag'],
    ['chat_tag_organization', 'chat_added_organization'], ['chat_tag_room', 'chat_added_room'], ['provider_error', 'provider_error'],
  ])('the first request had gone out, so %s never says that nothing was sent', async (code, said) => {
    let checks = 0;
    const byPage = code.startsWith('chat_model');
    const { calls, session, sending } = await start(undefined, { check: async () => { if (++checks > 1 && byPage) throw new ApiError(code); return undefined; } });
    await settled();
    await calls[0]!.accept();
    session.add('For the garden');
    await settled();
    if (!byPage) calls[1]!.fail(new ApiError(code));
    const outcome = await sending as { state: string; error: ApiError; question: string };
    expect([outcome.state, outcome.error.code, outcome.question]).toEqual(['failed', said, 'What is due?\n\nFor the garden']);
    const [failed] = session.read().composer.failures;
    expect([failed!.phase, (failed!.error as ApiError).code]).toEqual(['sent', said]);
    for (const words of [en, vi]) expect((words as Record<string, string>)[`error.${said}`] ?? '').not.toMatch(/not sent|nothing was sent|sent nothing|chưa (?:được )?gửi/i);
  });

  test('without anything added it still says so', async () => {
    const { calls, session, sending } = await start();
    await calls[0]!.accept();
    calls[0]!.fail(new ApiError('record_erased'));
    expect((await sending as { error: ApiError }).error.code).toBe('record_erased');
    expect(session.read().composer.failures.map(({ error }) => (error as ApiError).code)).toEqual(['record_erased']);
  });

  test('once it was refused, nothing more can be added', async () => {
    const { calls, session, sending } = await start();
    await calls[0]!.accept();
    session.add('For the garden');
    await settled();
    await calls[1]!.accept();
    expect(session.takes('This week')).toBe(true);
    let read!: () => void;
    globalThis.fetch = (() => new Promise((resolve) => { read = () => resolve(Response.json(detail(session.id, []))); })) as unknown as typeof fetch;
    calls[1]!.fail(new ApiError('chat_stale'));
    await settled();
    // The chat is still being read.
    expect(session.message()?.question).toBe('What is due?\n\nFor the garden');
    expect(session.takes('This week')).toBe(false);
    expect(session.add('This week')).toBe(false);
    read();
    expect(await sending).toMatchObject({ state: 'stale' });
    expect(session.read().composer.draft.text).toBe('What is due?\n\nFor the garden');
  });

  test('not more than a question may hold', async () => {
    const { calls, session } = await start('a'.repeat(1_990));
    await calls[0]!.accept();
    expect(session.add('b'.repeat(9))).toBe(false);
    expect(session.add('b'.repeat(8))).toBe(true);
    session.stop();
  });
});

describe('Sent becomes Read', () => {
  const start = async (io: ReturnType<typeof server>['io'], calls: ReturnType<typeof server>['calls']) => {
    const timers: { run: () => void; ms: number }[] = [];
    const session = make(undefined, undefined, (run, ms) => timers.push({ run, ms }));
    const sending = session.send(client, ask('One'), io);
    expect(session.message()?.phase).toBe('sending');
    expect(timers).toEqual([]);
    await calls[0]!.accept();
    expect(session.message()?.phase).toBe('sent');
    return { session, sending, timers, ran: () => { for (const { run } of timers.splice(0)) run(); }, phase: () => session.message()?.phase };
  };

  test('after a moment by itself, between one and three seconds after Lumen took it', async () => {
    const { calls, io } = server();
    const { timers, ran, phase } = await start(io, calls);
    expect(timers.map(({ ms }) => ms)).toEqual([READ_AFTER]);
    expect(READ_AFTER).toBeWithin(1_000, 3_000);
    ran();
    expect(phase()).toBe('read');
  });

  test.each([{ type: 'read' }, { type: 'opening', text: 'I will look.' }, { type: 'delta', text: 'Words' }, { type: 'thinking', text: 'Hm', kind: 'full' }] as const)('at once when the reply begins ($type), but not for what Lumen does before', async (event) => {
    const { calls, io } = server();
    const { timers, phase } = await start(io, calls);
    timers.length = 0;
    calls[0]!.emit({ type: 'step', step: { kind: 'search', elapsedMs: 1 } });
    timers.pop()!.run();
    expect(phase()).toBe('sent');
    calls[0]!.emit(event);
    expect(timers).toHaveLength(1);
    expect(timers[0]!.ms).toBeLessThan(100);
    timers.pop()!.run();
    expect(phase()).toBe('read');
  });

  test('never after a stop, a failure or for an earlier try', async () => {
    const { calls, io } = server();
    const { session, sending, timers, ran, phase } = await start(io, calls);
    const [first] = timers;
    session.stop();
    first!.run();
    expect(phase()).toBe('sent');
    await sending;
    const [failed] = session.read().composer.failures;
    expect(failed!.phase).toBe('sent');
    timers.length = 0;
    const again = session.send(client, ask('One', { id: failed!.id, from: { kind: 'failed', id: failed!.id } }), io);
    // Lumen has not confirmed the stop, so that goes first.
    await settled();
    await calls[1]!.accept();
    first!.run();
    expect(phase()).toBe('sent');
    calls[1]!.fail(new ApiError('generation_failed'));
    await again;
    ran();
    expect(session.message()).toBeUndefined();
    expect(session.read().composer.failures.at(-1)?.phase).toBe('sent');
  });

  test('not while Lumen turns the message away, and then after the time from when it was taken', async () => {
    const { calls, io } = server();
    const { timers, ran, phase } = await start(io, calls);
    calls[0]!.fail(new ApiError('generation_busy'));
    await settled();
    ran();
    expect(phase()).toBe('sent');
    expect(calls).toHaveLength(2);
    await calls[1]!.accept();
    expect(timers.map(({ ms }) => ms)).toEqual([READ_AFTER]);
    ran();
    expect(phase()).toBe('read');
  });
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

test('words before a lookup go, thinking goes on after it, and what was searched for does not stay with a question that failed', async () => {
  const { calls, io } = server();
  const session = make('looked-up', '', (run) => run());
  const sending = session.send(client, ask('Who?'), io);
  const [call] = calls;
  call!.emit({ type: 'thinking', text: 'Hm. ', kind: 'full' });
  call!.emit({ type: 'delta', text: 'Let me look.' });
  expect(session.message()).toMatchObject({ text: 'Let me look.', thinking: { until: expect.any(Number) } });
  call!.emit({ type: 'again' });
  call!.emit({ type: 'step', step: { kind: 'search', elapsedMs: 1, count: 2, lookup: { kind: 'search', words: 'Ines Vale' } } });
  call!.emit({ type: 'thinking', text: 'Found.', kind: 'full' });
  expect(session.message()!.text).toBe('');
  expect(session.message()!.thinking).toMatchObject({ text: 'Hm. Found.', until: undefined });
  expect(JSON.stringify(session.message())).toContain('Ines Vale');
  session.stop();
  await sending;
  const { failures } = session.read().composer;
  expect(failures[0]!.steps).toMatchObject([{ kind: 'search', count: 2, lookup: { kind: 'search' } }]);
  expect(JSON.stringify(failures)).not.toContain('Ines Vale');
});
