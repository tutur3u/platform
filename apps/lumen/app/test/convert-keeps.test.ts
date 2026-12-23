import { afterEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ConvertUndo } from '../src/data/convert';
import type { StoredRecord } from '../src/db/store';
import type { RecordFacts } from '../src/facts/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const done: (() => void)[] = [];
afterEach(() => { for (const close of done.splice(0).reverse()) close(); });

const OWN = 'The survey crew checked the drains.';

/** A record with a fact about one field and one that stands by itself. */
async function start() {
  const home = temporaryHome();
  const app = openApp(home.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  done.push(home.cleanup, app.close);
  const call = async <T>(method: string, path: string, body?: unknown) => await dispatch(app.routes, new Request(`http://localhost${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })) as T;
  const { id: from } = app.store.createCollection({ name: 'Reports', fields: [
    { key: 'name', label: 'Name', type: 'text', required: true }, { key: 'body', label: 'Body', type: 'longtext' }, { key: 'city', label: 'City', type: 'text' },
  ] });
  const { id: to } = app.store.createCollection({ name: 'Papers', fields: [
    { key: 'heading', label: 'Heading', type: 'text', required: true }, { key: 'content', label: 'Content', type: 'longtext' }, { key: 'place', label: 'Place', type: 'text' },
  ] });
  const [record] = app.store.createRecords(from, [{ name: 'Drains', body: OWN, city: 'Porto' }]);
  await call('POST', `/api/records/${record!.id}/facts`, { field: 'city', value: 'Porto', from: '2024-05' });
  await call('POST', `/api/records/${record!.id}/facts`, { label: 'Crew', value: 'Four people' });
  const facts = async (id: string) => (await call<RecordFacts>('GET', `/api/records/${id}/facts`)).facts.map(({ label, value, trueFrom }) => [label, value, trueFrom]).sort();
  const convert = (mapping: Record<string, string>, move: boolean) =>
    call<{ records: StoredRecord[]; undo: ConvertUndo }>('POST', `/api/collections/${to}/convert`, { ids: [record!.id], mapping, move });
  return { app, call, record: record!, facts, convert };
}

for (const move of [false, true]) {
  test(`${move ? 'moving' : 'copying'} a record into another dataset takes its facts along`, async () => {
    const { record, facts, convert } = await start();
    const { records: [made] } = await convert({ heading: 'name', content: 'body', place: 'city' }, move);
    expect(await facts(made!.id)).toEqual([['Crew', 'Four people', null], ['Place', 'Porto', '2024-05']]);
    if (!move) expect(await facts(record.id)).toEqual([['City', 'Porto', '2024-05'], ['Crew', 'Four people', null]]);
  });
}

test('a fact stands by itself when the value of its field joins a text', async () => {
  const { facts, convert } = await start();
  const { records: [made] } = await convert({ heading: 'name', content: 'body' }, true);
  expect(made!.data.content).toContain('City: Porto');
  expect(await facts(made!.id)).toEqual([['City', 'Porto', '2024-05'], ['Crew', 'Four people', null]]);
});

test('taking a move back leaves the original with its facts', async () => {
  const { call, record, facts, convert } = await start();
  const before = await facts(record.id);
  const { undo } = await convert({ heading: 'name', content: 'body', place: 'city' }, true);
  await call('POST', '/api/records/undo-convert', undo);
  expect(await facts(record.id)).toEqual(before);
});

test('a move is not taken back once a fact was added to, checked on or removed from the new record', async () => {
  for (const change of ['add', 'check', 'remove']) {
    const { call, facts, convert } = await start();
    const { records: [made], undo } = await convert({ heading: 'name', content: 'body', place: 'city' }, true);
    await Bun.sleep(3);
    if (change === 'add') await call('POST', `/api/records/${made!.id}/facts`, { label: 'Lead', value: 'Ada' });
    else {
      const [fact] = (await call<RecordFacts>('GET', `/api/records/${made!.id}/facts`)).facts;
      await call('POST', `/api/facts/${fact!.id}`, { action: change, seen: fact!.updatedAt });
    }
    const before = await facts(made!.id);
    await expect(call('POST', '/api/records/undo-convert', undo)).rejects.toThrow('record_changed');
    expect(await facts(made!.id)).toEqual(before);
  }
});

test('a suggestion goes along with a move, about the same fact, and a copy leaves it with the original', async () => {
  for (const move of [true, false]) {
    const { app, call, record, convert } = await start();
    const read = (id: string) => call<RecordFacts>('GET', `/api/records/${id}/facts`);
    const city = (await read(record.id)).facts.find((fact) => fact.label === 'City')!;
    for (const [id, state, value] of [['s1', 'suggested', 'Braga'], ['s2', 'declined', 'Faro']]) {
      app.db.query(`INSERT INTO facts (id, record_id, field, label, value, learned_at, state, replaces, actor, model, updated_at) VALUES (?, ?, 'city', 'City', ?, 5, ?, ?, 'model', 'm', 5)`).run(id!, record.id, value!, state!, city.id);
      app.db.query("INSERT INTO fact_sources (fact_id, kind, ref, quote, added_at) VALUES (?, 'record', NULL, ?, 5)").run(id!, `They moved to ${value}.`);
    }
    const { records: [made], undo } = await convert({ heading: 'name', content: 'body', place: 'city' }, move);
    const { facts, suggestions } = await read(made!.id);
    if (!move) {
      expect(suggestions).toEqual([]);
      expect((await read(record.id)).suggestions).toHaveLength(1);
      continue;
    }
    const place = facts.find((fact) => fact.label === 'Place')!;
    expect(suggestions).toMatchObject([{ factId: place.id, says: 'changed', value: 'Braga', source: { quote: 'They moved to Braga.' } }]);
    // The one turned down stays known, so the same sentence does not ask again.
    expect(app.db.query("SELECT s.quote FROM facts f JOIN fact_sources s ON s.fact_id = f.id WHERE f.record_id = ? AND f.state = 'declined' AND f.label = 'Place'").all(made!.id)).toEqual([{ quote: 'They moved to Faro.' }]);
    await call('POST', `/api/facts/${suggestions[0]!.id}/answer`, { answer: 'accept', seen: suggestions[0]!.updatedAt, fact: place.updatedAt });
    expect(app.store.getRecord(made!.id).data.place).toBe('Braga');
    await expect(call('POST', '/api/records/undo-convert', undo)).rejects.toThrow('record_changed');
  }
});
