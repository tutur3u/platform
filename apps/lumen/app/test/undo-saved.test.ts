import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { AddedSince } from '../src/chat-changes/added-since';
import type { AddedOriginal } from '../src/chat-files/types';
import { Facts } from '../src/facts/service';
import type { Undo } from '../src/guidance/types';
import type { Captured } from '../src/mind/types';
import { RelationshipStore } from '../src/db/relationships';
import type { StoredRecord } from '../src/db/store';
import { LumenError } from '../src/errors';
import { dispatch } from '../src/server/router';
import type { Library } from '../src/studio/types';
import { memoryKeychain, temporaryHome } from './helpers';

/** Undo of what was saved without a card: from the small window, from a suggestion on a record, and from an offer to repeat under a message. */
let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let relationships: RelationshipStore;
let facts: Facts;
beforeEach(() => {
  data = temporaryHome();
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  relationships = new RelationshipStore(app.db, app.store.links);
  facts = new Facts(app.store);
});
afterEach(() => { app.close(); data.cleanup(); });

const call = <T>(path: string, body: unknown = {}, method = 'POST') => dispatch(app.routes, new Request(`http://localhost/api/${path}`, {
  method, ...(method === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const refusal = async (work: Promise<unknown>) => { try { await work; } catch (error) { if (error instanceof LumenError) return error; throw error; } throw new Error('Expected a refusal'); };
const there = (id: string) => app.store.links.describe(id) !== null;
const note = (title: string) => app.store.createRecords('default-notes', [{ title }])[0]!.id;
const connect = (sourceId: string, targetId: string, label = '') => call<{ relationship: { id: string } }>('relationships', { sourceId, targetId, label });

interface Saved { id: string; undo: (keep?: Record<string, string[]>) => Promise<unknown> }
const undoNew = (id: string): Saved => ({ id, undo: (keep) => call(`records/${id}/undo-new`, { keep }) });
const window = async (text: string, as?: string) => undoNew((await call<Captured>('mind/capture', { text, as })).record!.id);
/** Where something is saved, and what of it can be taken back while it stays. */
const PLACES: Record<string, { save: () => Promise<Saved>; back: string[] }> = {
  'a note from the small window': { save: () => window('Lantern paper is red\nAsk at the harbour shop'), back: ['body'] },
  'a task from the small window': { save: () => window('todo: send invoice 2030-01-05'), back: ['due_date'] },
  'a contact from the small window': { save: () => window('Lan Tran lan@example.com', 'contact'), back: ['email'] },
  'a file from the small window': { save: async () => {
    const { original, existed } = await call<AddedOriginal>('chat-files', { name: 'lantern.txt', data: Buffer.from('Lantern paper is red.').toString('base64'), locale: 'en' });
    expect(existed).toBe(false);
    return undoNew(original.record);
  }, back: ['text', 'topics', 'path'] },
  'a suggested task': { save: async () => {
    const about = note('Harbour library');
    const { undo } = await call<{ undo: Undo & { do: 'task' } }>(`records/${about}/guidance/apply`, { do: 'task', title: 'Check the lease', due: '2030-01-05', keys: ['x'] });
    return { id: undo.task, undo: (keep) => call(`records/${about}/guidance/undo`, { ...undo, keep }) };
  }, back: ['due_date'] },
  'a repeating task from a message': { save: async () => {
    const [task] = await call<StoredRecord[]>('collections/default-tasks/records/bulk', { items: [{ title: 'Water the plants', status: 'todo', repeat: 'FREQ=DAILY', details: 'All of them' }] });
    return undoNew(task!.id);
  }, back: ['details', 'due_date'] },
};
const ADDITIONS: Record<string, { add: (id: string) => unknown; says: Partial<AddedSince> }> = {
  'a connection': { add: (id) => connect(note('First visit'), id, 'about'), says: { connected: { names: ['First visit'], more: 0 } } },
  'a fact without a field': { add: (id) => facts.add(id, { label: 'Allergy', value: 'nuts' }), says: { facts: { names: ['Allergy: nuts'], more: 0 } } },
  'another title': { add: (id) => {
    const { data, collectionId } = app.store.getRecord(id);
    const { key } = app.store.getCollection(collectionId).fields[0]!;
    app.store.updateRecord(id, { ...data, [key]: 'Another title' });
  }, says: { title: 'Another title' } },
};

for (const [place, { save, back }] of Object.entries(PLACES)) describe(place, () => {
  test('goes with Undo while nobody added anything, and a second Undo does no harm', async () => {
    const { id, undo } = await save();
    expect(there(id)).toBe(true);
    await undo();
    expect(there(id)).toBe(false);
    await undo();
    expect(there(id)).toBe(false);
  });
  for (const [what, { add, says }] of Object.entries(ADDITIONS)) test(`stays after ${what}, Undo says so and changes nothing, and then takes back only the values`, async () => {
    const { id, undo } = await save();
    await add(id);
    const [before, connections] = [app.store.getRecord(id).data, relationships.forRecord(id)];
    const error = await refusal(undo());
    expect(error).toMatchObject({ code: 'chat_change_added', status: 409 });
    const entries = JSON.parse(error.detail!) as AddedSince[];
    expect(entries).toMatchObject([{ recordId: id, ...says }]);
    expect([...entries[0]!.back].sort()).toEqual(expect.arrayContaining(back.slice(0, 1)));
    expect(app.store.getRecord(id).data).toEqual(before);
    expect(relationships.forRecord(id)).toEqual(connections);
    await undo({ [id]: entries[0]!.back });
    const after = app.store.getRecord(id).data;
    expect(after).toEqual({ ...before, ...Object.fromEntries(entries[0]!.back.map((key) => [key, null])) });
    // Also the connection a suggested task came with: only values were to go.
    expect(relationships.forRecord(id)).toEqual(connections);
  });
});

describe('what is no addition', () => {
  const saved = PLACES['a note from the small window']!.save;
  const auto = (id: string) => relationships.create({ sourceId: id, targetId: note('Harbour shop'), label: 'about', origin: 'suggestion', originRef: 'autopilot' }).relationship;
  test('a connection Lumen made by itself, as long as nobody worded it', async () => {
    const [one, two] = [await saved(), await saved()];
    auto(one.id);
    await one.undo();
    expect(there(one.id)).toBe(false);
    relationships.relabel(auto(two.id).id, 'sold at');
    expect((await refusal(two.undo())).code).toBe('chat_change_added');
  });
  test('the connection of a suggested task, as long as nobody worded it', async () => {
    const task = await PLACES['a suggested task']!.save();
    relationships.relabel(relationships.forRecord(task.id)[0]!.id, 'blocks');
    expect(JSON.parse((await refusal(task.undo())).detail!)).toMatchObject([{ connected: { names: ['Harbour library'] } }]);
    expect(relationships.forRecord(task.id)).toMatchObject([{ label: 'blocks' }]);
  });
  test('the file an entry was made from, also after its title was changed and changed back', async () => {
    const { id, undo } = await PLACES['a file from the small window']!.save();
    const { data } = app.store.getRecord(id);
    app.store.updateRecord(id, { ...data, title: 'Other' });
    app.store.updateRecord(id, data);
    await undo();
    expect(there(id)).toBe(false);
  });
});

test('a suggestion comes back only when its task is gone', async () => {
  const about = note('Harbour library');
  const answered = () => app.store.getSetting(`guidance.${about}`)?.includes('"x"') ?? false;
  const apply = async () => (await call<{ undo: Undo & { do: 'task' } }>(`records/${about}/guidance/apply`, { do: 'task', title: 'Check the lease', due: '2030-01-05', keys: ['x'] })).undo;
  const first = await apply();
  expect(answered()).toBe(true);
  facts.add(first.task, { label: 'Number', value: 'on the fridge' });
  await call(`records/${about}/guidance/undo`, { ...first, keep: { [first.task]: ['due_date'] } });
  expect(answered()).toBe(true);
  await call(`records/${about}/guidance/undo`, await apply());
  expect(answered()).toBe(false);
});

test('a memory from the small window goes with Undo, and one that was edited since stays', async () => {
  const memory = async () => (await call<Captured>('mind/capture', { text: 'remember that the kiln needs repair' })).memoryId!;
  const library = () => call<Library>('studio', undefined, 'GET');
  const [one, two] = [await memory(), await memory()];
  await call(`studio/entries/${one}/undo-new`);
  await call(`studio/entries/${one}/undo-new`);
  expect((await library()).entries.map(({ id }) => id)).toEqual([two]);
  const { revision, entries: [entry] } = await library();
  await call(`studio/entries/${two}`, { revision, kind: 'memory', title: entry!.title, body: 'The kiln was repaired in May.' }, 'PUT');
  expect((await refusal(call(`studio/entries/${two}/undo-new`))).code).toBe('memory_changed');
  expect((await library()).entries.map(({ body }) => body)).toEqual(['The kiln was repaired in May.']);
});

describe('Undo takes back the memory that was just saved', () => {
  const memory = async (text: string) => (await call<Captured>('mind/capture', { text: `remember that ${text}` })).memoryId!;
  const ids = async () => (await call<Library>('studio', undefined, 'GET')).entries.map(({ id }) => id).sort();

  test('also when an older one has a later time, as after a clock was set back', async () => {
    const old = await memory('the kiln needs repair');
    app.db.query('UPDATE studio_entries SET created_at = created_at + 3600000, updated_at = updated_at + 3600000').run();
    await call(`studio/entries/${await memory('the willow needs water')}/undo-new`);
    expect(await ids()).toEqual([old]);
  });

  test('also when all have the same time', async () => {
    app.db.run('CREATE TEMP TRIGGER same_time AFTER INSERT ON studio_entries BEGIN UPDATE studio_entries SET created_at = 1, updated_at = 1; END');
    for (let turn = 0; turn < 12; turn += 1) {
      await memory(`willow ${turn} is green`);
      const before = await ids();
      await call(`studio/entries/${await memory(`lantern ${turn} is red`)}/undo-new`);
      expect(await ids()).toEqual(before);
    }
  });
});

test('a body that is no list of fields is refused, and nothing goes', async () => {
  const { id } = await PLACES['a note from the small window']!.save();
  for (const body of [{ keep: [] }, { keep: { [id]: 'body' } }, { keep: { 'not an id!': [] } }, { force: true }]) expect((await refusal(call(`records/${id}/undo-new`, body))).code).toBe('invalid_request');
  expect(there(id)).toBe(true);
});
