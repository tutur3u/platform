// "New chat from here": the new chat knows what the first one knew, and nothing that was deleted comes back through it. All invented.
import { afterEach, describe, expect, test } from 'bun:test';
import { Facts } from '../src/facts/service';
import { recordAccess } from '../src/generate/record-access';
import { olderChats } from '../src/mind/older-chats';
import { evidenceFor } from '../src/profile/evidence';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import { Studio } from '../src/studio/service';
import { numberIn, talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

const SMALL = { tokens: 32_768, chars: 40_000, reply: 8_192, bytes: 3_300_000_000 };

/** An invented crew, and enough else that a question does not get everything. */
async function crew(provider = 'cloud', recall = false) {
  const at = talk(cleanup, provider === 'local' ? SMALL : undefined);
  const { store, db } = at.app;
  store.setSetting('mind.recall', String(recall));
  const text = (key: string, label: string) => ({ key, label, type: 'text' as const });
  const people = store.createCollection({ name: 'Crew', fields: [text('name', 'Name'), text('phone', 'Phone')] }).id;
  const [ines, bram] = store.createRecords(people, [{ name: 'Ines Vale', phone: '0912 555 731' }, { name: 'Bram Oake', phone: '0944 222 118' }], 'user').map(({ id }) => id);
  store.createRecords(people, Array.from({ length: 60 }, (_, n) => ({ name: `Quarry ${n}`, phone: `Grey slate number ${n}. ${'Nothing else is known. '.repeat(12)}` })), 'user');
  const facts = new Facts(store);
  facts.add(ines!, { label: 'Allergy', value: 'Allergic to walnuts' });
  const ask = (chat: string, question: string, answer: Parameters<typeof at.ask>[2] = 'Yes.', replace?: string) => at.ask(chat, question, answer, { provider, replace });
  const chat = at.open();
  await ask(chat, 'What is the phone of Ines Vale?', (input) => `It is 0912 555 731 [${numberIn(input, 'Ines Vale')}].`);
  await ask(chat, 'What may she not eat?', (input) => `No walnuts: she is allergic to walnuts [${numberIn(input, 'Ines Vale')}].`);
  await ask(chat, 'And the phone of Bram Oake?', (input) => `It is 0944 222 118 [${numberIn(input, 'Bram Oake')}].`);
  await ask(chat, 'Is that all?', 'Yes, those two numbers.');
  const copy = (from = chat, index = -1) => { const { id, createdAt } = at.chats.turns(from).at(index)!; return at.chats.copy(from, { id, createdAt }).id; };
  const rows = (id: string) => JSON.stringify([db.query('SELECT * FROM chat_threads WHERE id = ?').all(id), db.query('SELECT * FROM chat_turns WHERE thread_id = ? ORDER BY seq').all(id),
    db.query('SELECT * FROM studio_selections WHERE thread_id = ? ORDER BY entry_id').all(id)]);
  const removeFact = () => { const row = db.query("SELECT id, updated_at AS seen FROM facts WHERE value = 'Allergic to walnuts' AND state = 'current'").get() as { id: string; seen: number }; facts.act(row.id, { action: 'remove', seen: row.seen }); };
  return { ...at, store, db, people, ines: ines!, bram: bram!, facts, ask, chat, copy, rows, removeFact };
}
type Crew = Awaited<ReturnType<typeof crew>>;

test('the new chat has everything up to the message, and the first one is not touched', async () => {
  const at = await crew();
  at.chats.update(at.chat, { title: 'Crew list', pinned: true });
  const before = at.rows(at.chat);
  const next = at.copy(at.chat, 1);
  expect(at.rows(at.chat)).toBe(before);
  const [first, second] = [at.chats.detail(at.chat), at.chats.detail(next)];
  expect(second.turns.map(({ question, answer, sources, createdAt, provider, model }) => ({ question, answer, sources, createdAt, provider, model })))
    .toEqual(first.turns.slice(0, 2).map(({ question, answer, sources, createdAt, provider, model }) => ({ question, answer, sources, createdAt, provider, model })));
  expect(second.turns.some(({ id }) => first.turns.some((turn) => turn.id === id))).toBe(false);
  expect(second.thread).toMatchObject({ title: 'Crew list (2)', pinned: false, scope: first.thread.scope, provider: 'cloud', model: 'm' });
  expect(second.turns.map(({ origin }) => origin)).toEqual([undefined, { chat: { id: at.chat, title: 'Crew list' } }]);
  expect(first.turns.every(({ origin, copied }) => !origin && !copied)).toBe(true);
  expect(at.chats.list('')[1]!.id).toBe(next);
  // A copy of the copy leads to the copy. Nothing is counted twice into its name.
  const third = at.copy(next);
  expect(at.chats.detail(third).thread.title).toBe('Crew list (3)');
  expect(at.chats.detail(third).turns.at(-1)!.origin).toEqual({ chat: { id: next, title: 'Crew list (2)' } });
  at.chats.update(at.chat, { title: 'Budget (2026)' });
  expect(at.chats.get(at.copy()).title).toBe('Budget (2026) (2)');
});

for (const provider of ['cloud', 'local']) describe(provider, () => {
  /** What can happen to what the messages say, and words that must not go to a model after it. */
  const cases: [string, (at: Crew) => unknown, RegExp | undefined][] = [
    ['nothing', () => {}, undefined],
    ['a record was deleted', (at) => at.store.deleteRecord(at.ines), /0912|555 731/],
    ['a record was deleted for good', (at) => at.erase(at.ines), /0912|555 731|walnuts/],
    ['a record was changed', (at) => at.store.updateRecord(at.ines, { name: 'Ines Vale', phone: '0900 100 200' }), /0912|555 731/],
    ['a fact was removed', (at) => at.removeFact(), /walnuts/],
    ['the chat was limited to one record', (at) => at.db.query('UPDATE chat_threads SET scope = ?').run(JSON.stringify({ kind: 'records', ids: [at.bram] })), /0912|555 731/],
  ];
  for (const [name, happen, secret] of cases) for (const first of [true, false]) test(`${name} ${first ? 'before' : 'after'} the new chat was started: both chats send the same`, async () => {
    const at = await crew(provider);
    if (first) await happen(at);
    const next = at.copy();
    if (!first) await happen(at);
    // In the copy first, so that the first chat cannot have helped it.
    const there = await at.ask(next, 'What do you know about the two of them?');
    const here = await at.ask(at.chat, 'What do you know about the two of them?');
    expect(there.input.messages).toEqual(here.input.messages);
    if (secret) expect(there.all).not.toMatch(secret);
    else expect(there.all).toMatch(/0912 555 731[^]*0944 222 118/);
    // Nor with the question after that.
    const later = await at.ask(next, 'Anything else?');
    if (secret) expect(later.all).not.toMatch(secret);
  });
});

test('the records of the copied messages are remembered, not found again', async () => {
  const at = await crew();
  const next = at.copy(at.chat, 2);
  const stored = (chat: string) => (at.db.query('SELECT id, activity FROM chat_turns WHERE thread_id = ? ORDER BY seq').all(chat) as { id: string; activity: string }[]).map(({ id, activity }) => ({ id, ...JSON.parse(activity) }));
  const [first, second] = [stored(at.chat).slice(0, 3), stored(next)];
  const place = (turns: { id: string }[], id: string | null | undefined) => id ? turns.findIndex((turn) => turn.id === id) : id;
  for (const [index, { given }] of second.entries()) {
    const own = first[index]!.given;
    expect(given.records).toEqual(own.records);
    for (const part of ['start', 'kept', 'told'] as const) expect(place(second, given[part])).toBe(place(first, own[part]) as never);
  }
  expect(second.some(({ given }) => given.start)).toBe(true);
  expect(second.map(({ copied }) => copied)).toEqual(first.map(({ id }) => ({ chat: at.chat, turn: id })));
  // Nothing of it reaches the page.
  expect(JSON.stringify(at.chats.detail(next))).not.toContain('"given"');
});

test('deleting for good offers the new chat too, and takes the ids out of both', async () => {
  const at = await crew();
  const next = at.copy();
  const plan = await dispatch(at.app.routes, new Request(`http://localhost/api/records/${at.ines}/erase`)) as { chats: { id: string }[] };
  expect(plan.chats.map(({ id }) => id).sort()).toEqual([at.chat, next].sort());
  await at.erase(at.ines);
  for (const chat of [at.chat, next]) {
    const turns = at.db.query('SELECT activity FROM chat_turns WHERE thread_id = ? ORDER BY seq').all(chat) as { activity: string }[];
    expect(turns.map(({ activity }) => JSON.parse(activity).unread)).toEqual([true, true, true, true]);
    expect(JSON.stringify(turns)).not.toContain(at.ines);
  }
  // The link back is still there, and the marks come along to one more chat.
  expect(at.chats.detail(next).turns.at(-1)!.origin).toEqual({ chat: { id: at.chat, title: at.chats.get(at.chat).title } });
  expect(at.chats.detail(at.copy(next)).turns.every(({ activity }) => activity?.unread === true)).toBe(true);
});

test('a reply that repeats what was deleted for good stays out of a chat started later', async () => {
  const at = await crew();
  await at.erase(at.ines);
  // Written after it, with the words of the old answer above the question.
  await at.ask(at.chat, '> It is 0912 555 731.\n\nWhose number was this?', 'I do not know.');
  const next = at.copy();
  expect((await at.ask(next, 'And now?')).all).not.toMatch(/0912|555 731/);
});

test('with older chats on, what both chats have counts once, and a chat does not get its own messages', async () => {
  const at = await crew('cloud', true);
  const next = at.copy(at.chat, 1);
  at.chats.update(next, { title: 'Phone of Bram Oake' });
  const find = (thread: string) => olderChats(at.store, { question: 'Which phone does Ines Vale have, and is she allergic to walnuts?' }, thread, recordAccess(at.store, { scope: { kind: 'all' }, links: 'all' }));
  const first = at.chats.turns(at.chat).map(({ id }) => id);
  const found = find('none');
  expect(found.chats.length).toBeGreaterThan(0);
  expect(found.chats.every(({ chat, turn }) => chat === at.chat && first.includes(turn))).toBe(true);
  expect(new Set(found.lines).size).toBe(found.lines.length);
  // From the new chat only what came later in the first one, and the other way round nothing.
  expect(find(next).chats.every(({ turn }) => first.indexOf(turn) >= 2)).toBe(true);
  expect(find(at.chat).chats).toEqual([]);
  // Without the first chat its messages are still known from the new one, which keeps its name to itself.
  at.chats.remove(at.chat);
  const left = find('none');
  expect(left.chats.every(({ chat }) => chat === next)).toBe(true);
  expect(left.lines.join()).toContain('0912 555 731');
  expect(left.lines.join()).not.toContain('Bram');
});

test('the line back goes with the messages that were copied, and says when the first chat was deleted', async () => {
  const at = await crew();
  const next = at.copy();
  const origins = () => at.chats.detail(next).turns.map(({ origin }) => origin && Boolean(origin.chat));
  await at.ask(next, 'One more?');
  expect(origins()).toEqual([undefined, undefined, undefined, true, undefined]);
  // Tried again, it is an answer of this chat.
  const turn = at.chats.turns(next)[3]!;
  await at.ask(next, turn.question, 'Only those.', turn.id);
  expect(origins()).toEqual([undefined, undefined, true, undefined]);
  const kept = at.rows(next);
  at.chats.remove(at.chat);
  expect(origins()).toEqual([undefined, undefined, false, undefined]);
  expect(at.rows(next)).toBe(kept);
});

test('chosen memories come along as long as they count, and nothing is learned from the copies', async () => {
  const at = await crew();
  const studio = new Studio(at.store);
  const memory = (title: string) => studio.save({ title, body: `Body of ${title}`, kind: 'memory', revision: studio.library().revision }).entries.find((entry) => entry.title === title)!;
  const [kept, edited] = [memory('Short answers'), memory('Old habit')];
  const { revision, chatRevision } = studio.choices(at.chat);
  studio.select(at.chat, { revision, chatRevision, ids: [kept.id, edited.id] });
  studio.save({ title: 'Old habit', body: 'Another body', kind: 'memory', revision: studio.library().revision }, edited.id);
  at.db.query("UPDATE chat_turns SET learning_mode = 'review' WHERE thread_id = ?").run(at.chat);
  const next = at.copy();
  expect(at.chats.detail(next).studio.map(({ id }) => id)).toEqual([kept.id]);
  const { input } = await at.ask(next, 'And now?');
  expect(JSON.stringify(input)).toContain('Body of Short answers');
  expect(JSON.stringify(input)).not.toContain('Another body');
  expect(at.db.query("SELECT count(*) AS n FROM chat_turns WHERE thread_id = ? AND json_type(activity, '$.copied') = 'object' AND learning_mode != 'off'").get(next)).toEqual({ n: 0 });
});

test('the profile is not filled twice with the same question', async () => {
  const at = await crew();
  const next = at.copy();
  await at.ask(next, 'Please keep it short from now on.');
  const read = evidenceFor({ store: at.store, field: 'preferences', options: { datasets: [], sources: [], chats: true }, now: Date.now(), me: null, roots: [], near: [] } as never);
  expect(read.map(({ source, text }) => [source.key, text.split(' / ').length])).toEqual([[`chat:${next}`, 1], [`chat:${at.chat}`, 4]]);
});

test('only a message that was seen starts a chat, and a refused one leaves nothing', async () => {
  const at = await crew();
  const post = (chat: string, body: unknown) => dispatch(chatRoutes(at.chats, {} as never), new Request(`http://localhost/api/chat/${chat}/copy`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const all = () => JSON.stringify([at.db.query('SELECT * FROM chat_threads').all(), at.db.query('SELECT * FROM chat_turns').all()]);
  const { id, createdAt } = at.chats.turns(at.chat)[1]!;
  const other = at.open();
  await at.ask(other, 'Something else?');
  const before = all();
  for (const [chat, body, code] of [
    [at.chat, { id, createdAt: createdAt - 1 }, 'chat_stale'], [other, { id, createdAt }, 'chat_stale'], [at.open(), { id, createdAt }, 'chat_stale'], ['nowhere', { id, createdAt }, 'not_found'],
    [at.chat, { id }, 'invalid_request'], [at.chat, { id, createdAt, scope: { kind: 'all' } }, 'invalid_request'],
  ] as const) expect(post(chat, body)).rejects.toMatchObject({ code });
  expect(all()).toBe(before);
  expect(await post(at.chat, { id, createdAt })).toMatchObject({ provider: 'cloud', model: 'm' });
});

test('a message without notes, or with damaged ones, is copied as it is', async () => {
  const at = await crew();
  const ids = at.chats.turns(at.chat).map(({ id }) => id);
  at.db.query('UPDATE chat_turns SET activity = NULL WHERE id = ?').run(ids[0]!);
  at.db.query(`UPDATE chat_turns SET activity = '{"mode":"standard","steps":[],"given":"?"}' WHERE id = ?`).run(ids[1]!);
  const next = at.copy(at.chat, 1);
  const [none, odd] = at.chats.detail(next).turns;
  expect(none!.activity).toBeUndefined();
  expect(odd!.origin?.chat?.id).toBe(at.chat);
  await at.ask(next, 'And now?');
});
