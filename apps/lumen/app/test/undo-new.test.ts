import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { AddedSince, AddedToNew, Keep } from '../src/chat-changes/added-since';
import { withVersionContext } from '../src/data/history-context';
import { LumenError } from '../src/errors';
import { say } from './chat-changes-setup';
import { planChat } from './plan-card-setup';

let at: ReturnType<typeof planChat>;
beforeEach(() => { at = planChat(); });
afterEach(() => at.close());

const PERSON = { name: 'Mai Tran', phone: '555 0100', organisation: 'Harbour Clinic' };
/** A new person saved from a chat, as every card with a new entry saves it. */
function created(data: Record<string, unknown> = PERSON, dataset = 'default-contacts') {
  const made = at.store.db.transaction(() => at.writer.apply([{ id: 'a', do: 'add', collectionId: dataset, data } as never], 'plan-1', 'turn-1'))();
  const [op] = made.made;
  if (op?.op !== 'create') throw new Error('Nothing was made');
  return { made, id: op.recordId };
}
const refusal = (work: () => unknown): LumenError => { try { work(); } catch (error) { if (error instanceof LumenError) return error; throw error; } throw new Error('Expected a refusal'); };
/** What Undo says it found. It has changed nothing then. */
function found(work: () => unknown): AddedSince[] {
  const before = at.everything();
  const error = refusal(work);
  expect(error.code).toBe('chat_change_added');
  expect(error.status).toBe(409);
  expect(at.everything()).toBe(before);
  const entries = JSON.parse(error.detail!) as AddedSince[];
  expect(entries).toEqual((error as AddedToNew).entries);
  return entries;
}
const undo = (made: ReturnType<typeof created>['made'], keep?: Keep) => at.store.db.transaction(() => at.writer.undo(made, keep))();
const keeping = (entries: AddedSince[]): Keep => Object.fromEntries(entries.map(({ recordId, back }) => [recordId, back]));
const there = (id: string) => at.store.links.describe(id) !== null;
const facts = (id: string) => at.facts.read(id).facts.map(({ label, value, state }) => `${label}: ${value} (${state})`);

/** A file or text that was given to Lumen. */
const raw = (title: string) => {
  at.store.db.query("INSERT INTO raw_blobs VALUES ('h', 1, 1)").run();
  at.store.db.query("INSERT INTO raw_inputs VALUES ('i', 'default-contacts', 'h', 'file', 'text/plain', ?, 'upload', 1, '{}', 0)").run(title);
  return 'i';
};

/** Everything a person can add to an entry, and what Undo then says. */
const additions: [string, (id: string) => void, Partial<Record<'connected' | 'mentioned' | 'facts' | 'files' | 'changed', unknown>>, string[]?][] = [
  ['a fact without a field', (id) => at.facts.add(id, { label: 'Allergy', value: 'nuts' }), { facts: { names: ['Allergy: nuts'], more: 0 } }],
  ['a fact without a field that ended since', (id) => { at.facts.add(id, { label: 'Allergy', value: 'nuts' }); at.store.db.query("UPDATE facts SET state = 'past'").run(); }, { facts: { names: ['Allergy: nuts'], more: 0 } }],
  ['a value a person decided against', (id) => { at.facts.add(id, { label: 'Allergy', value: 'nuts' }); at.store.db.query("UPDATE facts SET state = 'refused'").run(); }, { facts: { names: ['Allergy: nuts'], more: 0 } }],
  ['a fact about a field, which then stays', (id) => at.facts.add(id, { field: 'phone', from: '2024-01-01' }), { facts: { names: ['Phone: 555 0100'], more: 0 } }, ['organisation']],
  ['a connection to it', (id) => at.link(at.contact('Linh'), id, 'sister'), { connected: { names: ['Linh'], more: 0 } }],
  ['a connection from it', (id) => at.link(id, at.contact('Linh'), 'sister'), { connected: { names: ['Linh'], more: 0 } }],
  ['a note', (id) => at.link(at.store.createRecords('default-notes', [{ title: 'First visit' }])[0]!.id, id), { connected: { names: ['First visit'], more: 0 } }],
  ['a note that names it', () => at.store.createRecords('default-notes', [{ title: 'First visit', body: 'With [[Mai Tran]]' }]), { mentioned: { names: ['First visit'], more: 0 } }],
  ['a file', (id) => {
    const files = at.store.createCollection({ name: 'Files', fields: [{ key: 'name', label: 'Name', type: 'text' }] }).id;
    at.link(at.store.createRecords(files, [{ name: 'scan.pdf' }])[0]!.id, id);
  }, { connected: { names: ['scan.pdf'], more: 0 } }],
  ['a text that was read into it and said nothing new', (id) => withVersionContext(at.store.db, { actor: 'user', kind: 'process', rawId: raw('letter.txt') }, () => at.store.restoreRecord(id, at.data(id))), { files: { names: ['letter.txt'], more: 0 } }],
  ['a file that waits for a yes', (id) => { at.store.db.query("INSERT INTO raw_reviews (id, raw_id, record_id, data, fields, lens, score, ts) VALUES ('r', ?, ?, '{}', '{}', '{}', 1, 1)").run(raw('scan.pdf'), id); }, { files: { names: ['scan.pdf'], more: 0 } }],
  ['a file of a folder', (id) => {
    at.store.db.query("INSERT INTO mind_sources (id, name, path, kind, created_at) VALUES ('s', 'Papers', '/papers', 'folder', 1)").run();
    at.store.db.query("INSERT INTO mind_files (source_id, path, size, mtime, record_id, state, updated_at) VALUES ('s', 'mai.md', 1, 1, ?, 'done', 1)").run(id);
  }, { files: { names: ['mai.md'], more: 0 } }],
  ['another value', (id) => at.store.updateRecord(id, { ...at.data(id), phone: '555 0177' }), { changed: ['phone'] }, ['organisation']],
  ['a value in an empty field', (id) => at.store.updateRecord(id, { ...at.data(id), email: 'mai@example.com' }), { changed: ['email'] }],
  ['another name', (id) => at.store.updateRecord(id, { ...at.data(id), name: 'Mai Tran-Le' }), { changed: ['name'] }],
];

describe('Undo of a new entry', () => {
  test('deletes it as long as it is as the save left it, also after a change that was taken back again', () => {
    const { made, id } = created();
    at.store.updateRecord(id, { ...at.data(id), phone: '555 0177' });
    at.store.updateRecord(id, { ...at.data(id), phone: '555 0100' });
    undo(made);
    expect(there(id)).toBe(false);
  });
  for (const [what, add, says, back = ['phone', 'organisation']] of additions) test(`keeps it after somebody added ${what}, says so, and takes back only the values`, () => {
    const { made, id } = created();
    add(id);
    const entries = found(() => undo(made));
    expect(entries).toEqual([{ recordId: id, collectionId: 'default-contacts', title: String(at.data(id).name), connected: { names: [], more: 0 }, mentioned: { names: [], more: 0 }, facts: { names: [], more: 0 }, files: { names: [], more: 0 }, changed: [], ...says, back } as AddedSince]);
    const [before, known, connections] = [at.data(id), facts(id), at.relationships.forRecord(id)];
    undo(made, keeping(entries));
    expect(at.data(id)).toEqual({ ...before, ...Object.fromEntries(back.map((key) => [key, null])) });
    expect(facts(id)).toEqual(known);
    expect(at.relationships.forRecord(id)).toEqual(connections);
    // The values are in the history, as after any edit.
    expect(at.versions(id)[1]!.data).toEqual(before);
  });
  test('a tag on a new note counts, and its words go when only the values are taken back', () => {
    const { made, id } = created({ title: 'Kick-off', body: 'We start in May' }, 'default-notes');
    at.store.updateRecord(id, { ...at.data(id), tags: 'work' });
    const entries = found(() => undo(made));
    expect(entries).toMatchObject([{ changed: ['tags'], back: ['body'] }]);
    undo(made, keeping(entries));
    expect(at.data(id)).toMatchObject({ title: 'Kick-off', body: null, tags: 'work' });
  });
  test('what a model only suggested, or a person turned down, holds nothing back', () => {
    const { made, id } = created();
    at.facts.add(id, { label: 'Allergy', value: 'nuts' });
    for (const state of ['suggested', 'declined']) {
      at.store.db.query('UPDATE facts SET state = ?').run(state);
      expect(refusal(() => at.store.db.transaction(() => { at.writer.undo(made); throw new LumenError('done'); })()).code).toBe('done');
    }
    undo(made);
    expect(there(id)).toBe(false);
  });
  test('its own name in its own text and a file that was turned down hold nothing back', () => {
    const { made, id } = created({ title: 'Kick-off', body: 'More on [[Kick-off]]' }, 'default-notes');
    // As it is once Lumen looked its words up again.
    at.store.db.query('UPDATE links SET target_id = ? WHERE source_id = ?').run(id, id);
    at.store.db.query("INSERT INTO raw_reviews (id, raw_id, record_id, state, data, fields, lens, score, ts) VALUES ('r', ?, ?, 'discarded', '{}', '{}', '{}', 1, 1)").run(raw('scan.pdf'), id);
    undo(made);
    expect(there(id)).toBe(false);
  });
  test('a key that stands in what was added is not repeated', () => {
    const { made, id } = created();
    at.facts.add(id, { label: 'Login', value: 'open' });
    at.store.db.query("UPDATE facts SET value = 'sk-abcdefghijklmnop'").run();
    expect(JSON.stringify(found(() => undo(made)))).toContain('Login: [redacted]');
  });
  test('keeps what an entry cannot be without: the days of an event, the state of a task', () => {
    const event = created({ title: 'Team lunch', start_date: '2027-01-05', end_date: '2027-01-05', start_time: '12:00', end_time: '13:00', details: 'Bring cake' }, 'default-events');
    at.link(event.id, at.contact('Linh'));
    const [lunch] = found(() => undo(event.made));
    expect(lunch!.back.toSorted()).toEqual(['details', 'end_time', 'start_time']);
    undo(event.made, keeping([lunch!]));
    expect(at.data(event.id)).toMatchObject({ title: 'Team lunch', start_date: '2027-01-05', end_date: '2027-01-05', start_time: null, end_time: null, details: null });
    const task = created({ title: 'Call the dentist', due_date: '2027-01-05' }, 'default-tasks');
    at.link(task.id, at.contact('Bao'));
    expect(found(() => undo(task.made))).toMatchObject([{ back: ['due_date'] }]);
  });
  test('with nothing left to take back it says so and still keeps the entry', () => {
    const { made, id } = created({ name: 'Mai Tran' });
    at.facts.add(id, { label: 'Allergy', value: 'nuts' });
    expect(found(() => undo(made))).toMatchObject([{ back: [] }]);
    const before = at.everything();
    undo(made, { [id]: [] });
    expect(at.everything()).toBe(before);
  });
  test('takes back only what was shown, and never a value that somebody changed after that', () => {
    const { made, id } = created({ ...PERSON, note: 'Likes tea' });
    at.facts.add(id, { label: 'Allergy', value: 'nuts' });
    found(() => undo(made));
    at.store.updateRecord(id, { ...at.data(id), phone: '555 0177' });
    undo(made, { [id]: ['phone', 'organisation'] });
    expect(at.data(id)).toMatchObject({ name: 'Mai Tran', phone: '555 0177', organisation: null, note: 'Likes tea' });
  });
  test('names few and counts the rest, in one short line each', () => {
    const { made, id } = created();
    for (const name of ['Linh', 'Bao', 'An', 'Vy', 'Tom']) at.link(id, at.contact(name));
    at.facts.add(id, { label: 'Story', value: `begins ${'very '.repeat(40)}long` });
    const [entry] = found(() => undo(made));
    expect(entry!.connected).toEqual({ names: ['Linh', 'Bao', 'An'], more: 2 });
    expect(entry!.facts.names[0]!.length).toBeLessThanOrEqual(60);
  });
  test('an entry whose first version was cleaned up says that, and stays', () => {
    const { made, id } = created();
    at.store.updateRecord(id, { ...at.data(id), phone: '555 0177' });
    at.store.db.query('DELETE FROM record_versions WHERE record_id = ? AND id = (SELECT min(id) FROM record_versions WHERE record_id = ?)').run(id, id);
    expect(refusal(() => undo(made)).code).toBe('plan_history_gone');
    expect(there(id)).toBe(true);
  });
});

describe('a card with several new entries', () => {
  const several = () => {
    const mai = at.contact('Mai Tran', { phone: '555 0100' });
    const steps = [{ id: 'a', do: 'add', collectionId: 'default-notes', data: { title: 'Plan', body: 'See [[Budget]]' } }, { id: 'b', do: 'add', collectionId: 'default-notes', data: { title: 'Budget', body: 'Small' } },
      { id: 'c', do: 'add', collectionId: 'default-tasks', data: { title: 'Call Mai', due_date: '2027-01-05' } }, { id: 'd', do: 'edit', recordId: mai, field: 'phone', before: '555 0100', after: '555 0199' },
      { id: 'e', do: 'connect', from: 'new:c', to: mai, label: '' }];
    const made = at.store.db.transaction(() => at.writer.apply(steps as never, 'plan-1', 'turn-1'))();
    const [plan, budget, call] = made.made.flatMap((op) => op.op === 'create' ? [op.recordId] : []) as [string, string, string];
    return { mai, made, plan, budget, call };
  };
  test('goes as a whole while nobody added anything, also when its entries name each other', () => {
    const { mai, made, plan, budget, call } = several();
    undo(made);
    expect([plan, budget, call].map(there)).toEqual([false, false, false]);
    expect(at.data(mai).phone).toBe('555 0100');
  });
  test('names every entry that got something, and the rest is undone when the person says so', () => {
    const { mai, made, plan, budget, call } = several();
    at.facts.add(call, { label: 'Number', value: 'on the fridge' });
    at.store.updateRecord(budget, { ...at.data(budget), tags: 'money' });
    const entries = found(() => undo(made));
    expect(entries.map(({ title, back }) => [title, back])).toEqual([['Budget', ['body']], ['Call Mai', ['due_date']]]);
    // One of the two alone is not enough, and the answer names both again.
    expect(found(() => undo(made, { [call]: ['due_date'] })).map(({ title }) => title)).toEqual(['Budget', 'Call Mai']);
    undo(made, keeping(entries));
    expect([plan, budget, call].map(there)).toEqual([false, true, true]);
    expect(at.data(mai).phone).toBe('555 0100');
    expect(at.relationships.forRecord(call)).toEqual([]);
    expect(at.data(budget)).toMatchObject({ body: null, tags: 'money' });
  });
});

describe('from the cards', () => {
  const TASK = 'Add a task: call the dentist';
  const single = async () => {
    const thread = at.chat();
    await at.saved(thread, TASK, { changes: [say('task', 'call the dentist')] });
    return { thread, id: at.items(thread)[0]!.open!.id };
  };
  test('a single card: refused, then kept on a second press, and it says so', async () => {
    const { thread, id } = await single();
    at.facts.add(id, { label: 'Number', value: 'on the fridge' });
    const entries = found(() => at.press(at.items(thread)[0]!, 'undo'));
    expect(at.items(thread)[0]!.status).toBe('accepted');
    expect(at.press(at.items(thread)[0]!, 'undo', { keep: keeping(entries) })).toMatchObject({ status: 'undone', kept: true, open: { id } });
    expect(facts(id)).toEqual(['Number: on the fridge (current)']);
  });
  test('a single card without additions goes as before, and says nothing of a kept entry', async () => {
    const { thread, id } = await single();
    const item = at.press(at.items(thread)[0]!, 'undo');
    expect(item.status).toBe('undone');
    expect(item.kept).toBeUndefined();
    expect(there(id)).toBe(false);
  });
  test('a list that is no list of records and fields is refused', async () => {
    const { thread } = await single();
    for (const keep of [[], { 'not an id!': [] }, { a: 'phone' }, { a: [1] }]) expect(refusal(() => at.press(at.items(thread)[0]!, 'undo', { keep })).code).toBe('invalid_request');
    expect(refusal(() => at.plans.undo('x', undefined, { keep: { a: [1] } })).code).toBe('invalid_request');
    expect(refusal(() => at.plans.undo('x', undefined, { other: 1 })).code).toBe('invalid_request');
  });
  test('without the chat: the same words, and the card in the chat knows the entry stayed', async () => {
    const { thread, id } = await single();
    const { result } = at.store.db.query("SELECT result FROM learning_items WHERE status = 'accepted'").get() as { result: string };
    const item = at.items(thread)[0]!;
    at.plans.receipts.save(item.id, { threadId: thread, turnId: item.turnId, steps: 1, made: JSON.parse(result).made, ended: [] });
    at.facts.add(id, { label: 'Number', value: 'on the fridge' });
    const entries = found(() => at.plans.undo(item.id));
    expect(at.plans.saved()).toHaveLength(1);
    at.plans.undo(item.id, undefined, { keep: keeping(entries) });
    expect(there(id)).toBe(true);
    expect(at.plans.saved()).toEqual([]);
    expect(at.items(thread)[0]).toMatchObject({ status: 'undone', kept: true });
  });
});
