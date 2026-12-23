// Chains of copies, in every order of deleting them. Written by the reviewer of "New chat from here". All invented.
import { afterEach, expect, test } from 'bun:test';
import { answerRepeats, repeatAnswers } from '../src/chat/repeat-answers';
import type { ErasePlan } from '../src/data/erase-types';
import { repeatsIn } from '../src/domain/repeat-words';
import { recordAccess } from '../src/generate/record-access';
import { olderChats } from '../src/mind/older-chats';
import { dispatch } from '../src/server/router';
import { talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const SECRET = 'behind the third blue pot';
type At = ReturnType<typeof talk>;
const copyAt = (at: At, chat: string, index = -1) => { const { id, createdAt } = at.chats.turns(chat).at(index)!; return at.chats.copy(chat, { id, createdAt }).id; };
const planOf = (at: At, id: string) => dispatch(at.app.routes, new Request(`http://localhost/api/records/${id}/erase`)) as Promise<ErasePlan>;
const erase = async (at: At, id: string, chats?: string[]) => { const plan = await planOf(at, id);
  await dispatch(at.app.routes, new Request(`http://localhost/api/records/${id}/erase`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: plan.token, confirm: true, chats: chats ?? plan.chats.map((c) => c.id) }) })); return plan.chats.map((c) => c.id); };
const note = (at: At, chat: string, index = 0) => (at.app.db.query('SELECT activity FROM chat_turns WHERE thread_id = ? AND receipt_for IS NULL ORDER BY seq').all(chat) as { activity: string }[])[index]!.activity;
/** A change card of the chat, as src/chat-changes stores it, that made this record. */
const card = (at: At, chat: string, record: string, index = 0) => at.app.db.query(`INSERT INTO learning_items (id, thread_id, turn_id, kind, key, payload, origin, status, result, created_at, updated_at)
  VALUES (?, ?, ?, 'marker', 'change:n:1', '{"ops":[]}', 'model', 'accepted', ?, 1, 1)`).run(crypto.randomUUID(), chat, at.chats.turns(chat).at(index)!.id, JSON.stringify({ made: [], records: [record] }));
const record = (at: At, title: string) => at.app.store.createRecords('default-notes', [{ title }], 'user')[0]!.id;

test('change card in a chain of copies: every order of deleting chats still offers all that are left', async () => {
  for (const order of [[0, 1], [0, 2], [1, 0], [1, 2], [2, 0], [2, 1]]) for (const holder of [0, 1, 2]) {
    const at = talk(cleanup);
    const first = at.open(); await at.ask(first, `It lies ${SECRET}.`, 'Noted.');
    const second = copyAt(at, first); const third = copyAt(at, second); const chats = [first, second, third];
    const id = record(at, 'Garden hiding place'); card(at, chats[holder]!, id);
    const left = [...chats];
    for (const gone of order) { at.chats.remove(chats[gone]!); left.splice(left.indexOf(chats[gone]!), 1);
      expect([order, holder, (await planOf(at, id)).chats.map((c) => c.id).sort()]).toEqual([order, holder, [...left].sort()]); }
  }
});

test('the words of a message that did not come along are not kept with the new chat', async () => {
  const at = talk(cleanup);
  const chat = at.open(); await at.ask(chat, 'Hello there.', 'Hello.');
  const said = `On the 15th day of the 8th lunar month every year we meet ${SECRET}.`;
  await at.ask(chat, said, 'Noted.');
  const phrase = repeatsIn(said, '2026-12-23', 1)[0]?.phrase ?? '';
  answerRepeats(at.app.store, [`${chat}:${phrase.toLocaleLowerCase()}`]);
  copyAt(at, chat, 0);
  const id = record(at, 'Garden hiding place'); card(at, chat, id, 1);
  expect(await erase(at, id)).toEqual([chat]);
  expect(repeatAnswers(at.app.store).join()).not.toContain(SECRET);
});

test('a stop in the middle of deleting a chat leaves neither half', async () => {
  const at = talk(cleanup);
  const first = at.open(); await at.ask(first, `It lies ${SECRET}.`, 'Noted.');
  const second = copyAt(at, first); card(at, second, record(at, 'Garden hiding place'));
  const before = note(at, first);
  at.app.db.exec(`CREATE TRIGGER stop_here BEFORE DELETE ON chat_threads BEGIN SELECT RAISE(ABORT, 'stopped'); END`);
  expect(() => at.chats.remove(second)).toThrow('stopped');
  expect(note(at, first)).toBe(before);
  expect(at.chats.turns(second)).toHaveLength(1);
  at.app.db.exec('DROP TRIGGER stop_here');
  at.chats.remove(second);
  const kin = JSON.parse(note(at, first)).kin;
  expect(Object.keys(kin).sort()).toEqual(['made', 'root']);
  expect([kin.root, ...kin.made].every((id: string) => /^[0-9a-f-]{36}$/.test(id))).toBe(true);
});

test('a damaged note does not turn into one that lets the message go to a model', async () => {
  const at = talk(cleanup);
  const first = at.open(); await at.ask(first, `It lies ${SECRET}.`, 'Noted.');
  const second = copyAt(at, first); card(at, second, record(at, 'Garden hiding place'));
  at.app.db.query(`UPDATE chat_turns SET activity = '{"unread":true,' WHERE thread_id = ?`).run(first);
  at.chats.remove(second);
  const sent = await at.ask(first, 'What did I say?').then(({ all }) => all.includes(SECRET), (error: Error) => error.message);
  expect(sent).not.toBe(true);
});

test('of a message and its copies the first one is taken, in whatever order they were stored', async () => {
  const at = talk(cleanup); const { db, store } = at.app;
  const first = at.open(); await at.ask(first, 'Where does the crimson windmill stand?', 'The crimson windmill stands in Oakhurst.');
  for (let n = 0; n < 6; n += 1) copyAt(at, first);
  const find = () => olderChats(store, { question: 'Where does the crimson windmill stand?' }, 'none', recordAccess(store, { scope: { kind: 'all' }, links: true })).chats.map((c) => c.chat);
  expect(find()).toEqual([first]);
  // Stored last.
  db.query('UPDATE chat_turns SET rowid = (SELECT max(rowid) + 1 FROM chat_turns) WHERE thread_id = ?').run(first);
  expect(find()).toEqual([first]);
  db.exec('CREATE INDEX review_probe ON chat_turns(created_at DESC, question, answer, thread_id)');
  expect(find()).toEqual([first]);
});

test('tried again or edited in a copy: the first chat is still offered when that copy goes', async () => {
  for (const words of ['same', 'other']) {
    const at = talk(cleanup);
    const said = `It lies ${SECRET}.`;
    const first = at.open(); await at.ask(first, said, 'Noted.');
    const second = copyAt(at, first); const id = record(at, 'Garden hiding place'); card(at, second, id);
    await at.ask(second, words === 'same' ? said : 'Something else?', 'Yes.', { replace: at.chats.turns(second)[0]!.id });
    at.chats.remove(second);
    expect([words, (await planOf(at, id)).chats.map((c) => c.id)]).toEqual([words, [first]]);
  }
});
