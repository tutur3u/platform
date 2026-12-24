// A record made from a message can have none of its words. Deleting it for good has to find every copy of that message. All invented.
import { afterEach, describe, expect, test } from 'bun:test';
import { answerRepeats, repeatAnswers } from '../src/chat/repeat-answers';
import type { ErasePlan } from '../src/data/erase-types';
import { RelationshipStore } from '../src/db/relationships';
import { recordAccess } from '../src/generate/record-access';
import { GenerationService } from '../src/generate/service';
import { LearningService } from '../src/learning/service';
import { olderChats } from '../src/mind/older-chats';
import { PlanService } from '../src/plans/service';
import { dispatch } from '../src/server/router';
import { talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

const SECRET = 'behind the third blue pot';
const scope = { kind: 'collections' as const, ids: ['default-notes', 'default-contacts'] };

/** A chat that says where a key lies, and two ways to a record about it that does not have its words. */
async function garden() {
  const at = talk(cleanup);
  const { store, db, routes } = at.app;
  const relationships = new RelationshipStore(db, store.links);
  const generation = new GenerationService(store, [{ id: 'cloud', label: 'cloud', defaultModel: 'm', ready: async () => true, generate: async () => [],
    prepareText: async () => async () => JSON.stringify({ records: [{ ref: 'n1', dataset: 'd1', data: { title: 'Spare key', body: SECRET } }], links: [] }) }]);
  const plans = new PlanService(store, relationships, generation);
  const learning = new LearningService(store, relationships, {} as GenerationService);
  learning.saveSettings({ mode: 'review' });
  store.createRecords('default-contacts', [{ name: 'Ines Vale' }], 'user');
  const chat = at.open(scope);
  await at.ask(chat, `I meet Ines Vale ${SECRET} every Tuesday.`, `Noted: it lies ${SECRET}.`);
  const last = (from: string) => at.chats.turns(from).at(-1)!;
  const copy = (from = chat, index = -1) => { const { id, createdAt } = at.chats.turns(from).at(index)!; return at.chats.copy(from, { id, createdAt }).id; };
  /** "Draft records" under the first message, with another title before saving. */
  const draft = async (from = chat, title = 'Garden hiding place') => {
    const turn = at.chats.turns(from)[0]!;
    const made = await plans.generate(from, turn.id, { provider: 'cloud', model: 'm', turnRevision: turn.createdAt, source: 'answer', locale: 'en', scope, previous: null });
    made.draft!.records[0]!.data.title = title;
    const ready = plans.act(from, turn.id, { action: 'review', draft: made.draft, id: made.id, revision: made.revision });
    return plans.act(from, turn.id, { action: 'apply', confirmed: true, id: ready.id, revision: ready.revision }).result!.records[0]!.id;
  };
  /** A learned fact that was accepted in other words. */
  const learn = async (from = chat) => {
    const fact = learning.scan(from, at.chats.turns(from)[0]!.id, false).items.find(({ kind }) => kind === 'fact')!;
    return learning.accept(fact.id, { text: 'Garden hiding place of the key' }).result!.records![0]!;
  };
  const planOf = (id: string) => dispatch(routes, new Request(`http://localhost/api/records/${id}/erase`)) as Promise<ErasePlan>;
  const offered = async (id: string) => (await planOf(id)).chats.map((item) => item.id).sort();
  const erase = async (id: string, chats?: string[]) => {
    const plan = await planOf(id);
    await dispatch(routes, new Request(`http://localhost/api/records/${id}/erase`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: plan.token, confirm: true, chats: chats ?? plan.chats.map((item) => item.id) }) }));
  };
  const everything = () => JSON.stringify([db.query('SELECT * FROM chat_threads').all(), db.query('SELECT * FROM chat_turns').all()]);
  const notes = (from: string) => (db.query('SELECT activity FROM chat_turns WHERE thread_id = ? AND receipt_for IS NULL ORDER BY seq').all(from) as { activity: string }[]).map(({ activity }) => activity);
  return { ...at, store, db, chat, last, copy, draft, learn, planOf, offered, erase, everything, notes };
}

for (const way of ['draft', 'learn'] as const) describe(way === 'draft' ? 'draft records' : 'a learned fact', () => {
  for (const when of ['before', 'after'] as const) test(`made ${when} the new chat was started: both chats are offered, and nothing stays`, async () => {
    const at = await garden();
    let next = when === 'after' ? at.copy() : '';
    const record = await at[way]();
    next ||= at.copy();
    expect(await at.offered(record)).toEqual([at.chat, next].sort());
    await at.erase(record);
    expect(at.everything()).not.toContain(SECRET);
    expect((await at.ask(next, 'What did I say before?').catch(() => ({ all: '' }))).all).not.toContain(SECRET);
  });

  for (const when of ['before', 'after'] as const) test(`made ${when} the new chat was started, and the first chat was deleted since`, async () => {
    const at = await garden();
    let next = when === 'after' ? at.copy() : '';
    const record = await at[way]();
    next ||= at.copy();
    at.chats.remove(at.chat);
    expect(await at.offered(record)).toEqual([next]);
    await at.erase(record);
    expect(at.everything()).not.toContain(SECRET);
  });

  test('made in the new chat: the first chat and every other copy are offered as well, also when that chat is gone', async () => {
    const at = await garden();
    const next = at.copy();
    const third = at.copy(next);
    const other = at.copy();
    const unrelated = at.open(scope);
    await at.ask(unrelated, 'What is new?', 'Nothing.');
    const record = await at[way](next);
    expect(await at.offered(record)).toEqual([at.chat, next, third, other].sort());
    at.chats.remove(next);
    expect(await at.offered(record)).toEqual([at.chat, third, other].sort());
    // A copy of a copy finds it too.
    const fourth = at.copy(third);
    at.chats.remove(third);
    expect(await at.offered(record)).toEqual([at.chat, other, fourth].sort());
    await at.erase(record);
    expect(at.everything()).not.toContain(SECRET);
    expect(at.chats.turns(unrelated).length).toBe(1);
  });
});

test('chats that go by their age, and one that goes with another record, leave the ids to their copies', async () => {
  const at = await garden();
  const record = await at.draft();
  const next = at.copy();
  at.db.query('UPDATE chat_threads SET updated_at = 1 WHERE id = ?').run(at.chat);
  const post = (path: string, body: unknown) => dispatch(at.app.routes, new Request(`http://localhost/api/retention/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const { token } = await post('preview', { category: 'chat', keep: 30 }) as { token: string };
  await post(`${token}/confirm`, { confirm: true });
  expect(() => at.chats.get(at.chat)).toThrow('not_found');
  expect(await at.offered(record)).toEqual([next]);

  const third = at.copy(next);
  const [named] = at.store.createRecords('default-notes', [{ title: 'Blue lantern' }], 'user');
  await at.ask(next, 'Where is the Blue lantern?', 'On the shelf.');
  await at.erase(named!.id, [next]);
  expect(await at.offered(record)).toEqual([third]);
});

test('a message that is tried again or edited stays known to its copies, and knows them', async () => {
  const at = await garden();
  const next = at.copy();
  const record = await at.draft();
  // Tried again in the new chat it is an answer of its own, but the question is still the same.
  await at.ask(next, at.last(next).question, 'Understood.', { replace: at.last(next).id });
  expect(await at.offered(record)).toEqual([at.chat, next].sort());
  await at.ask(at.chat, at.last(at.chat).question, 'Understood.', { replace: at.last(at.chat).id });
  expect(await at.offered(record)).toEqual([at.chat, next].sort());
  // The words are gone from the first chat, not from the copy.
  await at.ask(at.chat, 'Something else?', 'Yes.', { replace: at.last(at.chat).id });
  at.chats.remove(at.chat);
  expect(await at.offered(record)).toEqual([next]);

  const other = at.copy(next);
  const second = await at.draft(other, 'Second hiding place');
  await at.ask(other, 'Something else?', 'Yes.', { replace: at.last(other).id });
  expect(await at.offered(second)).toContain(next);
});

test('only ids are kept, the page never gets them, and those of a record deleted for good go', async () => {
  const at = await garden();
  const record = await at.draft();
  const next = at.copy();
  expect(at.notes(next).map((note) => JSON.parse(note).kin)).toEqual([{ root: at.last(at.chat).id }]);
  const first = at.last(at.chat).id;
  at.chats.remove(at.chat);
  expect(at.notes(next).map((note) => JSON.parse(note).kin)).toEqual([{ root: first, made: [record] }]);
  expect(JSON.stringify(at.chats.detail(next))).not.toContain(record);
  expect(JSON.stringify(at.chats.detail(next))).not.toContain('"kin"');
  // The person keeps the chat.
  await at.erase(record, []);
  expect(at.notes(next).join()).not.toContain(record);
  expect(JSON.parse(at.notes(next)[0]!)).toMatchObject({ kin: { root: first }, copied: { chat: at.chat } });
});

test('a message without notes shows none after it was given ids', async () => {
  const at = await garden();
  const next = at.copy();
  at.db.query('UPDATE chat_turns SET activity = NULL WHERE thread_id = ?').run(at.chat);
  const record = await at.draft(next);
  at.chats.remove(next);
  expect(JSON.parse(at.notes(at.chat)[0]!).kin.made).toEqual([record]);
  expect(at.chats.detail(at.chat).turns[0]!.activity).toBeUndefined();
});

test('a new chat that is started while the dialog is open makes it look again', async () => {
  const at = await garden();
  const record = await at.draft();
  const { token } = await at.planOf(record);
  at.copy();
  await expect(dispatch(at.app.routes, new Request(`http://localhost/api/records/${record}/erase`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, confirm: true, chats: [at.chat] }) }))).rejects.toThrow('erase_changed');
});

test('an offer that was used or put away does not come again in the new chat', async () => {
  const at = await garden();
  answerRepeats(at.store, [`${at.chat}:every tuesday`, 'elsewhere:every friday']);
  const next = at.copy();
  expect(repeatAnswers(at.store).sort()).toEqual([`${at.chat}:every tuesday`, `${next}:every tuesday`, 'elsewhere:every friday'].sort());
  at.chats.remove(next);
  expect(repeatAnswers(at.store)).toEqual([`${at.chat}:every tuesday`]);
});

test('many copies do not push other chats out of the older ones', async () => {
  const at = talk(cleanup);
  const { store, db } = at.app;
  const old = at.open();
  await at.ask(old, 'Where does the crimson windmill stand?', 'The crimson windmill stands in Oakhurst.');
  db.query('UPDATE chat_turns SET created_at = 1000 WHERE thread_id = ?').run(old);
  const chat = at.open();
  await at.ask(chat, 'What is new?', 'Nothing.');
  const row = db.query('SELECT * FROM chat_turns WHERE thread_id = ?').get(chat) as Record<string, string | number | null>;
  const columns = Object.keys(row);
  const add = db.query(`INSERT INTO chat_turns (${columns.join()}) VALUES (${columns.map(() => '?').join()})`);
  db.transaction(() => { for (let n = 0; n < 5_100; n += 1) add.run(...columns.map((name) => name === 'id' ? `copy-${n}` : name === 'seq' ? n + 2 : name === 'activity' ? JSON.stringify({ mode: 'standard', steps: [], copied: { chat, turn: row.id } }) : row[name]!)); })();
  const found = olderChats(store, { question: 'Where does the crimson windmill stand?' }, 'none', recordAccess(store, { scope: { kind: 'all' }, links: 'all' }));
  expect(found.chats.map((item) => item.chat)).toEqual([old]);
});

test('an id is written only when no other copy leads to the record, and to one message', async () => {
  const at = await garden();
  const [next, other] = [at.copy(), at.copy()];
  const record = await at.draft(next);
  const before = at.everything();
  // The first chat and a copy without a card: nothing leads to the record through them.
  at.chats.remove(at.copy());
  expect(at.everything()).toBe(before);
  const first = at.notes(at.chat);
  at.chats.remove(next);
  expect(at.notes(at.chat)).toEqual(first);
  expect(JSON.parse(at.notes(other)[0]!).kin.made).toEqual([record]);
  at.chats.remove(at.copy());
  expect(at.notes(at.chat)).toEqual(first);
  at.chats.remove(other);
  const changed = JSON.parse(at.notes(at.chat)[0]!);
  expect(changed.kin).toEqual({ root: at.last(at.chat).id, made: [record] });
  const { kin: _, ...rest } = changed;
  expect(rest).toEqual(JSON.parse(first[0]!));
  expect(await at.offered(record)).toEqual([at.chat]);
  // While there is a copy, the first chat is left alone, also when it has an id already.
  const [third, fourth] = [at.copy(), at.copy()];
  const second = await at.draft(third, 'Second hiding place');
  const held = at.notes(at.chat);
  at.chats.remove(third);
  expect(at.notes(at.chat)).toEqual(held);
  expect(await at.offered(second)).toEqual([at.chat, fourth].sort());
});

test('the message with the card is edited in the new chat: the id is handed on in the same step', async () => {
  const at = await garden();
  const next = at.copy();
  const record = await at.draft(next);
  at.db.exec("CREATE TRIGGER stop BEFORE UPDATE OF activity ON chat_turns WHEN new.activity LIKE '%\"made\"%' BEGIN SELECT raise(ABORT, 'stopped'); END");
  const before = at.everything();
  await expect(at.ask(next, 'Something else?', 'Yes.', { replace: at.last(next).id })).rejects.toThrow();
  expect(() => at.chats.remove(next)).toThrow('stopped');
  expect(at.everything()).toBe(before);
  expect(await at.offered(record)).toEqual([at.chat, next].sort());
  at.db.exec('DROP TRIGGER stop');
  await at.ask(next, 'Something else?', 'Yes.', { replace: at.last(next).id });
  expect(await at.offered(record)).toContain(at.chat);
});

test('a damaged note that gets an id keeps its message from every model', async () => {
  const at = await garden();
  const next = at.copy();
  const record = await at.draft(next);
  at.db.query("UPDATE chat_turns SET activity = '{damaged' WHERE thread_id = ?").run(at.chat);
  at.chats.remove(next);
  expect(await at.offered(record)).toEqual([at.chat]);
  // The record is still there and has the words of the answer. Only the message has these.
  expect((await at.ask(at.chat, 'What did I say before?')).all).not.toContain('every Tuesday');
});

test('a copy that only holds the id hands it on by age and together with another record as well', async () => {
  for (const way of ['age', 'record'] as const) {
    const at = await garden();
    const [next, third] = [at.copy(), at.copy()];
    const record = await at.draft();
    at.chats.remove(at.chat);
    const holds = [next, third].filter((chat) => at.notes(chat).join().includes(record));
    expect(holds.length).toBe(1);
    const other = holds[0] === next ? third : next;
    if (way === 'age') {
      const post = (path: string, body: unknown) => dispatch(at.app.routes, new Request(`http://localhost/api/retention/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
      at.db.query('UPDATE chat_threads SET updated_at = 1 WHERE id = ?').run(holds[0]!);
      const { token } = await post('preview', { category: 'chat', keep: 30 }) as { token: string };
      await post(`${token}/confirm`, { confirm: true });
    } else {
      const [named] = at.store.createRecords('default-notes', [{ title: 'Blue lantern' }], 'user');
      await at.ask(holds[0]!, 'Where is the Blue lantern?', 'On the shelf.');
      await at.erase(named!.id, [holds[0]!]);
    }
    expect(() => at.chats.get(holds[0]!)).toThrow('not_found');
    expect(await at.offered(record)).toEqual([other]);
  }
});
