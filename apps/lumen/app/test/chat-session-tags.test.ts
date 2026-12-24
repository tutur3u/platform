// Words with tags of their own that are written to a question while it is on its way.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatDetail, ChatStreamEvent } from '../src/chat/types';
import { ApiError, type apiStream } from '../src/ui/api';
import { ChatSession, clearUnsent, type Submission } from '../src/ui/components/conversation-session';
import type { BoxTag } from '../src/ui/lib/box-tags';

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

describe('more is written with something tagged in it', () => {
  const start = async (question = 'What is due?', change: Partial<Submission> = {}) => {
    const { calls, io } = server();
    const bodies: { question: string; tags?: { id: string }[]; opening?: boolean; tagged?: boolean }[] = [];
    const stream = ((path, options) => { bodies.push(options.body as never); return io.stream(path, options); }) as typeof apiStream;
    const session = make();
    session.compose((composer) => ({ ...composer, draft: { text: question } }));
    const sending = session.send(client, ask(question, change), { ...io, stream });
    return { calls, bodies, session, sending };
  };

  const scope = { kind: 'collections' as const, ids: ['crew'] };
  const told = JSON.stringify(['collections', 'crew']);
  const kiln: BoxTag = { type: 'record', id: 'kiln', label: 'Kiln', dataset: 'plans', told };
  const maple: BoxTag = { type: 'record', id: 'maple', label: 'Maple', dataset: 'crew' };
  const limited = { tags: [kiln], observed: { scope, studio: [], latest: null } };
  const question = 'Is @Kiln hot?\n\nAsk @Maple about @Kiln';

  test('the request that is answered has the tags of both parts at their places, with what the box had said of them', async () => {
    const { calls, bodies, session, sending } = await start('Is @Kiln hot?', limited);
    await calls[0]!.accept();
    expect(session.takes('Ask @Maple about @Kiln', [maple, kiln])).toBe(true);
    expect(session.add('Ask @Maple about @Kiln', [maple, kiln])).toBe(true);
    expect(session.message()).toMatchObject({ question, tags: [kiln, maple] });
    await settled();
    expect(calls).toHaveLength(2);
    expect(bodies.map(({ tags }) => tags)).toEqual([[{ type: 'record', id: 'kiln', at: [3, 8], outside: true }],
      [{ type: 'record', id: 'kiln', at: [3, 8], outside: true }, { type: 'record', id: 'maple', at: [19, 25] }, { type: 'record', id: 'kiln', at: [32, 37], outside: true }]] as never);
    for (const { tags, question } of bodies) for (const { at } of tags as unknown as { at: [number, number] }[]) expect(question.slice(...at)).toMatch(/^@(Kiln|Maple)$/);
    calls[1]!.emit({ type: 'done', detail: detail(session.id, [turn('a', question)]) });
    calls[1]!.end();
    expect(await sending).toEqual({ state: 'done' });
  });

  test('words with tags that come while a lost stop is sent again go with the question, its tags and what was said for its own limits', async () => {
    const { calls, bodies, session, sending } = await start('Is @Kiln hot?', limited);
    const { fetch: before } = globalThis;
    const arrive: (() => void)[] = [];
    let stops = 0;
    // The first stop gets lost. The second one is on its way until the test lets it arrive.
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      if (!String(input).endsWith('/stop')) return before(input, init);
      if (++stops === 1) throw new TypeError('failed');
      return new Promise<Response>((resolve) => { arrive.push(() => resolve(Response.json({ ok: true }))); });
    }) as unknown as typeof fetch;
    await calls[0]!.accept();
    expect(session.add('And today?')).toBe(true);
    await settled();
    expect(calls).toHaveLength(2);
    await calls[1]!.accept();
    calls[1]!.fail(new ApiError('generation_busy'));
    await settled();
    // Nothing goes out before Lumen has the stop.
    expect([stops, calls.length]).toEqual([2, 2]);
    // The box had named this one for other limits, so nothing says that it was named for these.
    const oak: BoxTag = { type: 'record', id: 'oak', label: 'Oak', dataset: 'plans', told: JSON.stringify(['collections', 'plans']) };
    expect(session.add('Ask @Maple about @Kiln and @Oak', [maple, kiln, oak])).toBe(true);
    arrive[0]!();
    await settled();
    expect(calls).toHaveLength(3);
    const whole = 'Is @Kiln hot?\n\nAnd today?\n\nAsk @Maple about @Kiln and @Oak';
    const { question: asked, tags, observed } = bodies[2] as unknown as { question: string; tags: { id: string; at: [number, number]; outside?: true }[]; observed: unknown };
    expect([asked, observed]).toEqual([whole, limited.observed]);
    expect(tags.map(({ id, at, outside }) => [id, asked.slice(...at), outside])).toEqual([['kiln', '@Kiln', true], ['maple', '@Maple', undefined], ['kiln', '@Kiln', true], ['oak', '@Oak', undefined]]);
    calls[2]!.emit({ type: 'done', detail: detail(session.id, [turn('a', whole)]) });
    calls[2]!.end();
    expect(await sending).toEqual({ state: 'done' });
  });

  test('a tag that comes only with the added words goes too, and without one nothing is said about tags', async () => {
    const { calls, bodies, session } = await start();
    await calls[0]!.accept();
    session.add('For @Maple', [maple]);
    await settled();
    expect(bodies.map(({ tags }) => tags)).toEqual([undefined, [{ type: 'record', id: 'maple', at: [18, 24] }]] as never);
  });

  test.each(['chat_tag_gone', 'chat_tag_changed', 'chat_tag_limits', 'chat_tag_scope', 'chat_tag_empty'])('one that ended, was deleted or changed in between stops it (%s), and the whole question keeps its tags', async (code) => {
    const { calls, session, sending } = await start('Is @Kiln hot?', limited);
    await calls[0]!.accept();
    session.add('Ask @Maple about @Kiln', [maple, kiln]);
    await settled();
    calls[1]!.fail(new ApiError(code));
    expect(await sending).toMatchObject({ state: 'failed', question, tags: [kiln, maple], error: { code: 'chat_added_tag' } });
    expect(session.read().composer.failures).toMatchObject([{ question, tags: [kiln, maple], phase: 'sent' }]);
    expect(calls).toHaveLength(2);
  });

  test('the limits were changed in between: all of it waits in the box again, with its tags', async () => {
    const { calls, session, sending } = await start('Is @Kiln hot?', limited);
    await calls[0]!.accept();
    session.add('Ask @Maple about @Kiln', [maple, kiln]);
    await settled();
    calls[1]!.fail(new ApiError('chat_stale'));
    expect(await sending).toMatchObject({ state: 'stale' });
    expect(session.read().composer).toMatchObject({ draft: { text: question, tags: [kiln, maple] }, failures: [] });
  });

  test('what came too late waits in the box with its own tags only', async () => {
    const { calls, session, sending } = await start('Is @Kiln hot?', limited);
    stored = detail(session.id, [turn('a', 'Is @Kiln hot?')]);
    await calls[0]!.accept();
    session.add('Ask @Maple', [maple]);
    await settled();
    calls[1]!.fail(new ApiError('chat_stale'));
    await sending;
    expect(session.read().composer.draft).toEqual({ text: 'Ask @Maple', tags: [maple] });
  });

  test('no words are added to an answer to a card, which says exactly what was chosen there', async () => {
    const { calls, bodies, session, sending } = await start('> Which kiln?\n> - The old one', { answers: [{ picked: [0] }] });
    await calls[0]!.accept();
    expect([session.takes('Ask @Maple', [maple]), session.add('Ask @Maple', [maple]), session.takes('Now')]).toEqual([false, false, false]);
    expect(calls).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ answers: [{ picked: [0] }] });
    expect(bodies[0]!.tags).toBeUndefined();
    calls[0]!.fail(new ApiError('provider_down'));
    await sending;
    expect(session.read().composer.failures).toMatchObject([{ answers: [{ picked: [0] }] }]);
  });
});
