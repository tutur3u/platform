// A fact names the message it was read in. Deleting its record for good offers that chat, however short the name is. All invented.
import { afterEach, expect, test } from 'bun:test';
import type { ErasePlan } from '../src/data/erase-types';
import { dispatch } from '../src/server/router';
import { talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const SECRET = 'behind the third blue pot';

async function told() {
  const at = talk(cleanup);
  const { store, db, routes } = at.app;
  const chat = at.open();
  await at.ask(chat, `Minh hides the key ${SECRET}.`, 'Noted.');
  const [minh, other] = store.createRecords('default-contacts', [{ name: 'Minh' }, { name: 'An' }], 'user').map(({ id }) => id) as [string, string];
  const fact = (id: string, record: string, from = chat, state = 'current') => {
    db.query("INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, updated_at) VALUES (?, ?, 'Key', ?, 1, ?, 'user', 1)").run(id, record, SECRET, state);
    db.query("INSERT INTO fact_sources (fact_id, kind, ref, quote, added_at) VALUES (?, 'chat', ?, ?, 1)").run(id, at.chats.turns(from)[0]!.id, `Minh hides the key ${SECRET}.`);
  };
  const call = <T>(path: string, body?: unknown) => dispatch(routes, new Request(`http://localhost${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})) as Promise<T>;
  const planOf = (id: string) => call<ErasePlan>(`/api/records/${id}/erase`);
  const offered = async (id: string) => (await planOf(id)).chats.map((item) => item.id).sort();
  const erase = async (id: string) => { const { token, chats } = await planOf(id); await call(`/api/records/${id}/erase`, { token, confirm: true, chats: chats.map((item) => item.id) }); };
  const copy = () => { const { id, createdAt } = at.chats.turns(chat).at(-1)!; return at.chats.copy(chat, { id, createdAt }).id; };
  const everything = () => JSON.stringify(['chat_turns', 'chat_threads', 'facts', 'fact_sources'].map((table) => db.query(`SELECT * FROM ${table}`).all()));
  return { ...at, db, chat, minh, other, fact, call, offered, erase, copy, everything };
}

test('the chat is offered for the record of the fact and for no other', async () => {
  const at = await told();
  expect(await at.offered(at.minh)).toEqual([]);
  at.fact('f', at.minh);
  const quiet = at.open();
  await at.ask(quiet, 'What is new?', 'Nothing.');
  expect(await at.offered(at.minh)).toEqual([at.chat]);
  expect(await at.offered(at.other)).toEqual([]);
  await at.erase(at.minh);
  expect(at.everything()).not.toContain(SECRET);
  expect(at.chats.turns(quiet)).toHaveLength(1);
});

for (const way of ['by hand', 'by age'] as const) test(`a new chat with that message is offered too, also when the first one is deleted ${way}`, async () => {
  const at = await told();
  at.fact('f', at.minh);
  const next = at.copy();
  expect(await at.offered(at.minh)).toEqual([at.chat, next].sort());
  if (way === 'by hand') at.chats.remove(at.chat);
  else {
    at.db.query('UPDATE chat_threads SET updated_at = 1 WHERE id = ?').run(at.chat);
    const { token } = await at.call<{ token: string }>('/api/retention/preview', { category: 'chat', keep: 30 });
    await at.call(`/api/retention/${token}/confirm`, { confirm: true });
  }
  expect(await at.offered(at.minh)).toEqual([next]);
  await at.erase(at.minh);
  expect(at.everything()).not.toContain(SECRET);
});

test('a fact that was only suggested leads to its chat, and goes with it', async () => {
  const at = await told();
  at.fact('f', at.minh, at.chat, 'suggested');
  expect(await at.offered(at.minh)).toEqual([at.chat]);
  at.chats.remove(at.chat);
  expect(at.everything()).not.toContain(SECRET);
  expect(await at.offered(at.minh)).toEqual([]);
});

test('the chat is still offered after the question with the fact was edited, but not for a fact of a later one', async () => {
  for (const times of [1, 2]) {
    const at = await told();
    at.fact('f', at.minh);
    await at.ask(at.chat, 'What else is there?', 'Nothing.');
    at.fact('g', at.other);
    at.db.query("UPDATE fact_sources SET ref = ? WHERE fact_id = 'g'").run(at.chats.turns(at.chat)[1]!.id);
    expect([await at.offered(at.minh), await at.offered(at.other)]).toEqual([[at.chat], [at.chat]]);
    // Without the name, so that only the fact leads here.
    for (let n = 0; n < times; n += 1) await at.ask(at.chat, `So it lies ${SECRET}, try ${n}?`, 'Noted.', { replace: at.chats.turns(at.chat)[0]!.id });
    expect([await at.offered(at.minh), await at.offered(at.other)]).toEqual([[at.chat], []]);
    await at.erase(at.minh);
    expect(at.db.query('SELECT id FROM chat_threads').all()).toEqual([]);
  }
});
