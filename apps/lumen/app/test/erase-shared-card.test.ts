// One card can make or change several records. Deleting one of them for good takes the card, but not the way from the others to its chat. All invented.
import { afterEach, expect, test } from 'bun:test';
import type { ErasePlan } from '../src/data/erase-types';
import { dispatch } from '../src/server/router';
import { talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const SECRET = 'behind the third blue pot';

async function card() {
  const at = talk(cleanup);
  const { store, db, routes } = at.app;
  const chat = at.open();
  await at.ask(chat, `It lies ${SECRET}.`, 'Noted.');
  const [first, second, third] = store.createRecords('default-notes', [{ title: 'Garden place' }, { title: 'Hallway hook' }, { title: 'Cellar shelf' }], 'user').map(({ id }) => id) as [string, string, string];
  let n = 0;
  const add = (payload: unknown, result: unknown, status = 'accepted', kind = 'marker', from = chat, key = 'change:n') => { n += 1;
    db.query(`INSERT INTO learning_items (id, thread_id, turn_id, kind, key, payload, origin, status, result, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'model', ?, ?, 1, 1)`)
      .run(`i${n}`, from, at.chats.turns(from)[0]!.id, kind, `${key}:${n}`, JSON.stringify(payload), status, result ? JSON.stringify(result) : null); };
  const call = (path: string, body?: unknown) => dispatch(routes, new Request(`http://localhost${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}));
  const planOf = (id: string) => call(`/api/records/${id}/erase`) as Promise<ErasePlan>;
  const counted = async (id: string) => (await planOf(id)).chats.map((item) => item.messages);
  const offered = async (id: string) => (await planOf(id)).chats.map((item) => item.id).sort();
  const erase = async (id: string, chats: string[]) => { await call(`/api/records/${id}/erase`, { token: (await planOf(id)).token, confirm: true, chats }); };
  const copy = () => { const { id, createdAt } = at.chats.turns(chat).at(-1)!; return at.chats.copy(chat, { id, createdAt }).id; };
  const everything = () => JSON.stringify(['chat_turns', 'chat_threads', 'learning_items'].map((table) => db.query(`SELECT * FROM ${table}`).all()));
  return { ...at, db, chat, first, second, third, add, call, offered, counted, erase, copy, everything };
}

test('the chat is still offered for the other records of the card, one after another', async () => {
  const at = await card();
  const { chat, first, second, third } = at;
  at.add({ ops: [] }, { made: [], records: [first, second, third] });
  expect(await at.offered(second)).toEqual([chat]);
  await at.erase(first, []);
  expect(at.everything()).not.toContain(first);
  expect(await at.offered(second)).toEqual([chat]);
  await at.erase(second, []);
  expect(at.everything()).not.toContain(second);
  // The page gets none of the ids, and the message shows no new activity.
  expect(JSON.stringify(await at.call(`/api/chat/${chat}`))).not.toContain(third);
  // A chat started from this one now is found as well.
  const next = at.copy();
  expect(await at.offered(third)).toEqual([chat, next].sort());
  await at.erase(third, [chat, next]);
  expect(at.everything()).not.toContain(SECRET);
});

test('with a copy of the message only one of the two gets the ids, and both are offered', async () => {
  const at = await card();
  const next = at.copy();
  at.add({ ops: [] }, { made: [], records: [at.first, at.second] });
  await at.erase(at.first, []);
  expect(at.everything().split(at.second).length - 1).toBe(1);
  expect(await at.offered(at.second)).toEqual([at.chat, next].sort());
});

test('an open card that only had the name of the deleted record leaves the one it would change', async () => {
  const at = await card();
  at.add({ ops: [{ op: 'set', recordId: at.second, fields: [{ key: 'body', label: 'Body', before: '', after: 'Moved to the Garden place' }] }] }, null, 'open');
  await at.erase(at.first, []);
  expect(at.everything()).not.toContain('Garden place');
  expect(await at.offered(at.second)).toEqual([at.chat]);
});

test('the same with an open plan, by a value it would write and by a name for a dataset', async () => {
  for (const payload of [
    { steps: [{ id: 's1', do: 'edit', recordId: 'SECOND', field: 'body', before: null, after: 'Moved to the Garden place' }], left: [] },
    { steps: [{ id: 's1', do: 'edit', recordId: 'SECOND', field: 'body', before: null, after: 'Moved' }], left: [], setup: { steps: [{ id: 'd1', do: 'dataset', name: 'Sheds', fields: [{ label: 'Garden place', type: 'text' }] }], left: [] } },
  ]) {
    const at = await card();
    at.add(JSON.parse(JSON.stringify(payload).replace('SECOND', at.second)), null, 'open', 'marker', at.chat, 'plan');
    await at.erase(at.first, []);
    expect(at.everything()).not.toContain('Garden place');
    expect(await at.offered(at.second)).toEqual([at.chat]);
  }
});

test('nothing is written where another card still leads to the record, or none was about it', async () => {
  const at = await card();
  at.add({ ops: [] }, { made: [], records: [at.first, at.second] });
  at.add({ ops: [] }, { made: [], records: [at.second] });
  await at.erase(at.first, []);
  expect(at.db.query('SELECT activity FROM chat_turns WHERE activity LIKE ?').all('%"kin"%')).toEqual([]);
  expect(await at.offered(at.second)).toEqual([at.chat]);
  expect(await at.offered(at.third)).toEqual([]);
});

test('the chat is still offered when its question was edited, before or after the first record went, and edited again', async () => {
  for (const [before, after] of [[1, 0], [0, 1], [1, 1], [2, 2], [0, 0]] as const) {
    const at = await card();
    at.add({ ops: [] }, { made: [], records: [at.first, at.second, at.third] });
    const edit = async (times: number) => { for (let n = 0; n < times; n += 1) await at.ask(at.chat, `So it lies ${SECRET}, or ${before + n} steps from it?`, 'Noted.', { replace: at.chats.turns(at.chat)[0]!.id }); };
    await edit(before);
    expect(await at.offered(at.second)).toEqual([at.chat]);
    await at.erase(at.first, []);
    expect(at.everything()).not.toContain(at.first);
    await edit(after);
    expect(await at.offered(at.second)).toEqual([at.chat]);
    await at.erase(at.second, []);
    expect(at.everything()).not.toContain(at.second);
    expect(await at.offered(at.third)).toEqual([at.chat]);
    expect(JSON.stringify(await at.call(`/api/chat/${at.chat}`))).not.toContain(at.third);
    await at.erase(at.third, [at.chat]);
    for (const gone of [at.third, SECRET]) expect(at.everything()).not.toContain(gone);
  }
});

test('an edited question and a copy of the first one are both offered, and the copy also without the first chat', async () => {
  const at = await card();
  at.add({ ops: [] }, { made: [], records: [at.first, at.second] });
  const next = at.copy();
  const old = at.chats.turns(at.chat)[0]!.id;
  await at.ask(at.chat, `So it lies ${SECRET}, right?`, 'Noted.', { replace: old });
  expect(await at.offered(at.second)).toEqual([at.chat, next].sort());
  await at.erase(at.first, []);
  // Only one message gets it. The new question also names the records it was sent with, which lead to nothing.
  expect(at.db.query("SELECT id FROM chat_turns WHERE json_extract(activity, '$.kin.made') LIKE ?").all(`%${at.second}%`)).toEqual([{ id: old }]);
  expect(await at.offered(at.second)).toEqual([at.chat, next].sort());
  at.chats.remove(at.chat);
  expect(await at.offered(at.second)).toEqual([next]);
});

/** Edits the question of a chat. The words stay, and the record is still not named. */
const edit = (at: Awaited<ReturnType<typeof card>>, chat: string, words: string) => at.ask(chat, `So it lies ${SECRET}, ${words}?`, 'Noted.', { replace: at.chats.turns(chat).at(-1)!.id });

for (const [name, steps] of [
  ['started after the edit', ['edit', 'copy', 'erase']],
  ['started after the first record went and the edit', ['erase', 'edit', 'copy']],
  ['started, then the first record goes and the first chat is edited', ['copy', 'erase', 'edit']],
  ['started, then edited itself', ['copy', 'edit the copy', 'erase']],
  ['started, then the first record goes and it is edited itself', ['copy', 'erase', 'edit the copy']],
  ['started, then both are edited, before and after', ['copy', 'edit', 'edit the copy', 'erase', 'edit', 'edit the copy']],
] as const) test(`a chat and one that is ${name} are both offered, each also without the other`, async () => {
  for (const removed of ['neither', 'the first', 'the copy'] as const) for (const owner of ['the first', 'the copy'] as const) {
    // The copy can only have the card when it is there at first.
    if (owner === 'the copy' && steps[0] !== 'copy') continue;
    const at = await card();
    let next = '';
    if (owner === 'the first') at.add({ ops: [] }, { made: [], records: [at.first, at.second] });
    let n = 0;
    for (const step of steps) {
      n += 1;
      if (step === 'copy') { next = at.copy(); if (owner === 'the copy') at.add({ ops: [] }, { made: [], records: [at.first, at.second] }, 'accepted', 'marker', next); }
      else if (step === 'erase') await at.erase(at.first, []);
      else await edit(at, step === 'edit' ? at.chat : next, `try ${n}`);
      expect(await at.offered(at.second)).toEqual([at.chat, ...(next ? [next] : [])].sort());
      // Each has one message, however often it was edited.
      expect(await at.counted(at.second)).toEqual(next ? [1, 1] : [1]);
    }
    const left = removed === 'neither' ? [at.chat, next].sort() : [removed === 'the first' ? next : at.chat];
    if (removed !== 'neither') at.chats.remove(removed === 'the first' ? at.chat : next);
    expect(await at.offered(at.second)).toEqual(left);
    for (const chat of left) expect(JSON.stringify(await at.call(`/api/chat/${chat}`))).not.toContain('"kin"');
    await at.erase(at.second, left);
    for (const gone of [at.first, at.second, SECRET]) expect(at.everything()).not.toContain(gone);
  }
});

test('an open card and a plan lead to the chat after the first edit too, and what a later message had does not', async () => {
  for (const key of ['change:n', 'plan'] as const) for (const times of [1, 2]) {
    const at = await card();
    await at.ask(at.chat, 'What else is there?', 'Nothing.');
    at.add({ ops: [{ op: 'set', recordId: at.second, fields: [{ key: 'body', label: 'Body', before: '', after: 'Moved' }] }] }, null, 'open');
    at.db.query('UPDATE learning_items SET key = ?').run(`${key}:1`);
    const later = at.chats.turns(at.chat)[1]!.id;
    at.add({ ops: [{ op: 'set', recordId: at.third, fields: [] }] }, null, 'open');
    // The later message stays without words for the sake of its saved card. That is no reason to keep what its open one was about.
    at.add({ ops: [] }, { made: [], records: [at.first] });
    at.db.query("UPDATE learning_items SET turn_id = ? WHERE id != 'i1'").run(later);
    expect([await at.offered(at.second), await at.offered(at.third)]).toEqual([[at.chat], [at.chat]]);
    for (let n = 0; n < times; n += 1) await at.ask(at.chat, `So it lies ${SECRET}, try ${n}?`, 'Noted.', { replace: at.chats.turns(at.chat)[0]!.id });
    expect(at.chats.turns(at.chat)).toHaveLength(1);
    expect([await at.offered(at.second), await at.offered(at.third)]).toEqual([[at.chat], []]);
    expect(await at.counted(at.second)).toEqual([1]);
    await at.erase(at.second, []);
    expect(at.everything()).not.toContain(at.second);
  }
});

test('an edited question that nothing was made from is offered for no record, and one of several messages counts once', async () => {
  const at = await card();
  await edit(at, at.chat, 'right');
  const next = at.copy();
  expect(await at.offered(at.second)).toEqual([]);
  at.add({ ops: [] }, { made: [], records: [at.second] });
  await at.ask(at.chat, 'What else is there?', 'Nothing.');
  await at.ask(at.chat, 'And now?', 'Still nothing.');
  await at.ask(at.chat, `Is it ${SECRET}?`, 'Yes.', { replace: at.chats.turns(at.chat)[0]!.id });
  expect(at.chats.turns(at.chat)).toHaveLength(1);
  expect(await at.offered(at.second)).toEqual([at.chat, next].sort());
  expect(await at.counted(at.second)).toEqual([1, 1]);
});
