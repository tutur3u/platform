// Words of an answer that were kept with "Save as source" under another title. All invented.
import { afterEach, expect, test } from 'bun:test';
import type { ErasePlan } from '../src/data/erase-types';
import { dispatch } from '../src/server/router';
import { talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const SECRET = 'behind the third blue pot';

async function kept() {
  const at = talk(cleanup);
  const call = <T>(method: string, path: string, body?: unknown) => dispatch(at.app.routes, new Request(`http://localhost${path}`,
    { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as Promise<T>;
  const chat = at.open();
  await at.ask(chat, 'Where did we put it?', `It lies ${SECRET}.`);
  /** As the button does it, with another title in the review. */
  const save = async (from = chat, title = 'Garden hiding place', text = at.chats.turns(from)[0]!.answer, recordId?: string) => {
    const { input } = await call<{ input: { id: string } }>('POST', '/api/data/raw', { collectionId: 'default-notes', source: 'chat', value: text,
      origin: `chat:${from}:${at.chats.turns(from)[0]!.id}`, prepare: true, review: true, recordId });
    const { reviews } = await call<{ reviews: { id: string; data: Record<string, unknown> }[] }>('GET', `/api/data/raw/${input.id}`);
    return (await call<{ id: string }>('POST', `/api/data/reviews/${reviews[0]!.id}/accept`, { data: { ...reviews[0]!.data, title } })).id;
  };
  const planOf = (id: string) => call<ErasePlan>('GET', `/api/records/${id}/erase`);
  const offered = async (id: string) => (await planOf(id)).chats.map((item) => item.id).sort();
  const erase = async (id: string) => {
    const { token, chats } = await planOf(id);
    await call('POST', `/api/records/${id}/erase`, { token, confirm: true, chats: chats.map((item) => item.id) });
  };
  const everything = () => JSON.stringify([at.app.db.query('SELECT * FROM chat_threads').all(), at.app.db.query('SELECT * FROM chat_turns').all()]);
  return { ...at, chat, save, offered, erase, everything };
}

test('the chat the words came from is offered, and nothing of them stays', async () => {
  const at = await kept();
  const other = at.open();
  await at.ask(other, 'What is new?', 'Nothing.');
  const record = await at.save();
  expect(await at.offered(record)).toEqual([at.chat]);
  await at.erase(record);
  expect(at.everything()).not.toContain(SECRET);
  expect(at.chats.turns(other).length).toBe(1);
});

test('a new chat with that answer is offered too, whichever chat it was saved from', async () => {
  for (const from of ['first', 'copy'] as const) {
    const at = await kept();
    const { id, createdAt } = at.chats.turns(at.chat).at(-1)!;
    const copy = () => at.chats.copy(at.chat, { id, createdAt }).id;
    const [next, third] = [copy(), copy()];
    const record = await at.save(from === 'first' ? at.chat : next);
    expect(await at.offered(record)).toEqual([at.chat, next, third].sort());
    // The source still names the deleted chat. That leads on to the others only from the first message.
    expect(at.everything()).not.toContain(record);
    at.chats.remove(from === 'first' ? at.chat : next);
    expect(at.everything().includes(record)).toBe(from === 'copy');
    expect(await at.offered(record)).toEqual([from === 'first' ? next : at.chat, third].sort());
    await at.erase(record);
    expect(at.everything()).not.toContain(SECRET);
    expect(at.everything()).not.toContain(record);
  }
});

test('words that were changed before they were kept, and a source without a record', async () => {
  const at = await kept();
  const record = await at.save(at.chat, 'Garden hiding place', 'A pot in the garden.');
  expect(await at.offered(record)).toEqual([at.chat]);
  const [other] = at.app.store.createRecords('default-notes', [{ title: 'Blue lantern' }], 'user');
  expect(await at.offered(other!.id)).toEqual([]);
});

test('the chat is still found after a second source changed the record and its old versions are gone', async () => {
  const at = await kept();
  const record = await at.save();
  const other = at.open();
  await at.ask(other, 'And now?', 'It hangs in the shed.');
  await at.save(other, 'Another place', undefined, record);
  at.app.db.query('DELETE FROM record_versions WHERE record_id = ?1 AND id < (SELECT max(id) FROM record_versions WHERE record_id = ?1)').run(record);
  expect(at.app.db.query('SELECT count(DISTINCT raw_id) AS n FROM record_versions WHERE record_id = ?').get(record)).toEqual({ n: 1 });
  expect(await at.offered(record)).toEqual([at.chat, other].sort());
});

test('a fact that names the source leads to the chat as well', async () => {
  const at = await kept();
  const record = await at.save();
  const { id } = at.app.db.query("SELECT id FROM raw_inputs WHERE kind = 'chat'").get() as { id: string };
  const [person] = at.app.store.createRecords('default-contacts', [{ name: 'Ines Vale' }], 'user');
  expect(await at.offered(person!.id)).toEqual([]);
  at.app.db.query("INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, updated_at) VALUES ('f', ?, 'Hides it', 'In the garden', 1, 'current', 'import', 1)").run(person!.id);
  at.app.db.query("INSERT INTO fact_sources (fact_id, kind, ref, added_at) VALUES ('f', 'import', ?, 1)").run(id);
  expect(await at.offered(person!.id)).toEqual([at.chat]);
  expect(await at.offered(record)).toEqual([at.chat]);
});

test('a record that was copied to another dataset keeps its source, and leads to the chat too', async () => {
  const at = await kept();
  await at.save();
  const { id } = at.app.db.query("SELECT id FROM raw_inputs WHERE kind = 'chat'").get() as { id: string };
  const [copied] = at.app.store.createRecords('default-notes', [{ title: 'Copied place' }], 'user');
  expect(await at.offered(copied!.id)).toEqual([]);
  // As src/data/convert.ts notes it.
  at.app.db.query('UPDATE record_versions SET raw_id = ? WHERE record_id = ?').run(id, copied!.id);
  expect(await at.offered(copied!.id)).toEqual([at.chat]);
});
