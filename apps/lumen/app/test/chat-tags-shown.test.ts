// What was tagged from outside of a limited chat goes along only when the box had said so, whatever way the question was sent.
// And what comes with a question besides its answer: the first message, and words that were added to it. Everything is invented.
import { afterEach, describe, expect, test } from 'bun:test';
import type { SentTag } from '../src/chat-tags/sent';
import type { ChatScope } from '../src/chat/types';
import { PROVIDERS } from './fixtures/answer-wire';
import { cleanUp } from './fixtures/limited-chat';
import { cleanUp as leaveTown, code, town } from './fixtures/lookup-town';
import { says, spoken } from './fixtures/lookup-wire';
import { waitingRoom } from './fixtures/waiting-room';

afterEach(() => { cleanUp(); leaveTown(); });
const HER = /Maple|Oduya|amber/i;
const PLANS = /Lantern|river evening/;
const record = (id: string, at?: [number, number]): SentTag => ({ type: 'record', id, ...(at && { at }) });
/** As a page sends it that did not say what is outside. */
const unsaid = (tag: SentTag): SentTag => ({ ...tag, outside: undefined });

describe('a tag from outside that the box did not name', () => {
  test('is refused before any request, in every kind of limits, and leaves nothing for the next question', async () => {
    const own = waitingRoom();
    const scopes: ChatScope[] = [own.limited, { kind: 'records', ids: [own.lantern] }];
    for (const scope of scopes) for (const tag of [record(own.maple), { type: 'dataset', id: own.crew } as const]) {
      const chat = own.open(scope);
      const send = (tags: SentTag[]) => own.send(chat, 'What can she do?', 'here', { tags }).then(({ code }) => code, (error: { code?: string }) => error.code);
      expect(await send([unsaid(tag)])).toBe('chat_tag_limits');
      // One of two is enough.
      expect(await send([{ ...tag, outside: true }, unsaid(record(own.birch))])).toBe('chat_tag_limits');
      expect([own.requests.length, own.chats.turns(chat).length]).toEqual([0, 0]);
      const { last, sent } = await own.answered(await own.wait(chat, () => {}, { question: 'What is planned?' }));
      expect(last!.type).toBe('done');
      expect(sent.join()).not.toMatch(HER);
      own.requests.length = 0;
    }
  });

  test('goes along once it was named, and is not needed for what is inside or for a chat about everything', async () => {
    const own = waitingRoom();
    for (const [scope, tag, words] of [[own.limited, { ...record(own.maple), outside: true }, HER], [own.limited, unsaid(record(own.lantern)), PLANS], [{ kind: 'all' }, unsaid(record(own.maple)), HER]] as const) {
      const { last, sent } = await own.answered(await own.wait(own.open(scope), () => {}, { question: 'What is it?', tags: [tag] }));
      expect(last!.type).toBe('done');
      expect(sent.join()).toMatch(words);
    }
  });

  test('stops a question whose record went to another dataset while it waited', async () => {
    const own = waitingRoom();
    const chat = own.open(own.limited);
    const waited = await own.wait(chat, () => own.app.db.query('UPDATE records SET collection_id = ? WHERE id = ?').run(own.ledger, own.kiln), { question: 'What of this?', tags: [record(own.kiln)] });
    expect(await waited.ended).toMatchObject({ type: 'error', code: 'chat_tag_limits' });
    expect([waited.mine(), own.chats.turns(chat)]).toEqual([[], []]);
  });

  test('is not asked for again when the same question is tried again within the same limits', async () => {
    const own = waitingRoom();
    const chat = own.open(own.limited);
    const question = 'What can she do?';
    await own.answered(await own.wait(chat, () => {}, { question, tags: [record(own.maple)] }));
    const { last, sent } = await own.answered(await own.wait(chat, () => {}, { question, replace: own.chats.turns(chat)[0]!.id }));
    expect(last!.type).toBe('done');
    expect(sent.join()).toMatch(HER);
  });
});

describe('words added to a question on its way', () => {
  const asked = 'What of @Lantern workshop?';
  const whole = `${asked}\n\nAnd can @Maple Oduya help, or @Lantern workshop wait?`;
  const place = (words: string, from = 0): [number, number] => { const start = whole.indexOf(words, from); return [start, start + words.length]; };

  test('the one request that goes out has the tags of both parts, each item once, and it is stored so', async () => {
    const own = waitingRoom();
    const chat = own.open(own.limited);
    const tags = [record(own.lantern, place('@Lantern workshop')), record(own.maple, place('@Maple Oduya')), record(own.lantern, place('@Lantern workshop', asked.length))];
    // The page ends the first request and sends the question again as a whole.
    const first = await own.wait(chat, async () => { await own.call('POST', `/api/chat/${chat}/stop`, {}); }, { question: asked, tags: tags.slice(0, 1) });
    expect((await first.ended).code).toBe('cancelled');
    expect(first.mine()).toEqual([]);
    const { last, sent } = await own.answered(await own.wait(chat, () => {}, { question: whole, tags }));
    expect(last!.type).toBe('done');
    expect(sent.join().split('Paper lanterns for the river evening.')).toHaveLength(2);
    expect(sent.join().split('Blows amber glass.')).toHaveLength(2);
    expect(sent.join()).not.toMatch(/Birch|copper wiring|Quillfeather|velvet/);
    const { turns } = own.chats.detail(chat);
    expect(turns).toHaveLength(1);
    expect(turns[0]!.tags!.map(({ id, at }) => [id, whole.slice(...at!)])).toEqual([[own.lantern, '@Lantern workshop'], [own.maple, '@Maple Oduya'], [own.lantern, '@Lantern workshop']]);
  });

  test('one that was deleted in between, or that the box did not name, stops all of it', async () => {
    for (const how of ['deleted', 'unsaid'] as const) {
      const own = waitingRoom();
      const chat = own.open(own.limited);
      if (how === 'deleted') own.store.deleteRecord(own.lantern);
      const her = record(own.maple, place('@Maple Oduya'));
      const ended = await own.send(chat, whole, 'here', { tags: [record(own.lantern, place('@Lantern workshop')), how === 'unsaid' ? unsaid(her) : her] }).then(({ code }) => code, (error: { code?: string }) => error.code);
      expect(ended).toBe(how === 'deleted' ? 'chat_tag_gone' : 'chat_tag_limits');
      expect([own.requests.length, own.chats.turns(chat).length]).toEqual([0, 0]);
    }
  });
});

describe('the first message', () => {
  const isFirst = (body: Record<string, unknown>) => spoken(body).includes('Name what has to be looked up for it');
  const slow = (provider: string, firsts: string[]) => town(provider, [async ({ body }) => {
    if (!isFirst(body)) { await Bun.sleep(2_500); return says(provider, 'It hangs there.'); }
    firsts.push(spoken(body));
    return says(provider, 'harbour lantern');
  }]);

  test.each(PROVIDERS)('is not asked for when anything is tagged, so no name or text can be in it (%s)', async (provider) => {
    const firsts: string[] = [];
    const own = await slow(provider, firsts);
    const older = await own.open({ kind: 'collections', ids: [own.places] });
    const question = 'Who keeps the @Harbour lantern?';
    const within: ChatScope = { kind: 'collections', ids: [own.people] };
    const ends = await Promise.all([
      own.ask(await own.open(within), question, () => {}, { opening: true, tags: [{ type: 'record', id: own.lantern, at: [14, 30], outside: true }] }),
      own.ask(await own.open(within), question, () => {}, { opening: true, tags: [{ type: 'dataset', id: own.places, outside: true }] }),
      // The same way without a tag has one, so this test would see it.
      own.ask(await own.open(within), 'Who keeps the harbour lantern?', () => {}, { opening: true }),
    ]);
    expect(ends.map(code)).toEqual(['done', 'done', 'done']);
    expect(ends.map((events) => events.some(({ type }) => type === 'opening'))).toEqual([false, false, true]);
    expect(firsts).toHaveLength(1);
    // A limited chat that is tagged in one about everything.
    expect(code(await own.ask(older, 'Who has the lantern?'))).toBe('done');
    const before = firsts.length;
    const events = await own.ask(await own.open(), question, () => {}, { opening: true, tags: [{ type: 'chat', id: older, at: [14, 30] }] });
    expect(code(events)).toBe('done');
    expect([firsts.length - before, events.some(({ type }) => type === 'opening')]).toEqual([0, false]);
  }, 30_000);
});
