import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ErasePlan } from '../src/data/erase-types';
import type { ConvertUndo } from '../src/data/convert';
import type { StoredRecord } from '../src/db/store';
import { exportFacts } from '../src/facts/copy';
import type { RecordFacts } from '../src/facts/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

// A move copies the facts, so the deleted original holds them too. Both go, and what others quote from either.
const WORD = 'zebrafinch';
let home: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { home = temporaryHome(); app = openApp(home.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); home.cleanup(); });
const call = async <T>(method: string, path: string, body?: unknown) => await dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as T;
const tables = (text: string) => (app.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
  .filter(({ name }) => (app.db.query(`SELECT * FROM "${name}"`).all() as object[]).some((row) => JSON.stringify(row).includes(text))).map((row) => row.name);

test('deleting a moved record for good takes the facts of both, and the words others took from the original', async () => {
  const [old, other] = app.store.createRecords('default-contacts', [{ name: 'Ada' }, { name: 'Bo' }]);
  await call('POST', `/api/records/${old!.id}/facts`, { label: 'Pet', value: `A ${WORD}`, quote: `She has a ${WORD}` });
  const { facts: [fact] } = await call<RecordFacts>('POST', `/api/records/${other!.id}/facts`, { label: 'Friend', value: 'Ada' });
  app.db.query("INSERT INTO fact_sources (fact_id, kind, ref, quote, added_at) VALUES (?, 'record', ?, ?, 1)").run(fact!.id, old!.id, `Ada and her ${WORD}`);
  const { records: [now] } = await call<{ records: StoredRecord[] }>('POST', '/api/collections/default-notes/convert', { ids: [old!.id], move: true, mapping: { title: 'name' } });
  const count = 'SELECT count(*) AS n FROM facts WHERE record_id IN (?, ?)';
  const { n } = app.db.query(count).get(old!.id, now!.id) as { n: number };
  expect(n).toBeGreaterThan(1);

  const plan = await call<ErasePlan>('GET', `/api/records/${now!.id}/erase`);
  expect(plan).toMatchObject({ facts: n, moved: [{ title: 'Ada', dataset: 'Contacts' }] });
  await call('POST', `/api/records/${now!.id}/erase`, { token: plan.token, confirm: true });
  expect(app.db.query(count).get(old!.id, now!.id)).toEqual({ n: 0 });
  expect(tables(WORD)).toEqual([]);
  expect((await call<RecordFacts>('GET', `/api/records/${other!.id}/facts`)).facts).toMatchObject([{ label: 'Friend', value: 'Ada' }]);
});

test('a quote is shown and exported with the record that took the place of its source, and with the original again after Undo', async () => {
  const [old, other] = app.store.createRecords('default-contacts', [{ name: 'Ada' }, { name: 'Bo' }]);
  const { facts: [fact] } = await call<RecordFacts>('POST', `/api/records/${other!.id}/facts`, { label: 'Friend', value: 'Ada' });
  app.db.query("INSERT INTO fact_sources (fact_id, kind, ref, quote, added_at) VALUES (?, 'record', ?, ?, 1)").run(fact!.id, old!.id, `Ada and her ${WORD}`);
  const source = async () => (await call<RecordFacts>('GET', `/api/records/${other!.id}/facts`)).facts[0]!.sources.find(({ quote }) => quote);
  const convert = (move: boolean) => call<{ records: StoredRecord[]; undo: ConvertUndo }>('POST', '/api/collections/default-notes/convert', { ids: [old!.id], move, mapping: { title: 'name' } });
  await convert(false);
  expect(await source()).toMatchObject({ ref: old!.id });

  const { records: [now], undo } = await convert(true);
  expect(await source()).toMatchObject({ ref: now!.id, title: 'Ada' });
  // An export holds only records that are not deleted, so the quote keeps its record there too.
  const [exported] = exportFacts(app.db, new Set([now!.id, other!.id]), (_, field) => field);
  expect(exported!.sources.find(({ quote }) => quote)).toMatchObject({ ref: now!.id });

  await call('POST', '/api/records/undo-convert', undo);
  expect(await source()).toMatchObject({ ref: old!.id, title: 'Ada' });
  const plan = await call<ErasePlan>('GET', `/api/records/${old!.id}/erase`);
  await call('POST', `/api/records/${old!.id}/erase`, { token: plan.token, confirm: true });
  expect(await source()).toBeUndefined();
});

test('deleting only the original of a moved record for good takes the quotes from it, also after it was brought back', async () => {
  for (const back of [false, true]) {
    const [old, other] = app.store.createRecords('default-contacts', [{ name: 'Ada', note: `She has a ${WORD}` }, { name: 'Bo' }]);
    const { facts: [fact] } = await call<RecordFacts>('POST', `/api/records/${other!.id}/facts`, { label: 'Friend', value: 'Ada' });
    app.store.updateRecord(old!.id, { ...old!.data, note: 'Nothing' });
    const quote = (ref: string, text: string) => app.db.query("INSERT INTO fact_sources (fact_id, kind, ref, quote, added_at) VALUES (?, 'record', ?, ?, 1)").run(fact!.id, ref, text);
    quote(old!.id, `She has a ${WORD}`);
    const { records: [now], undo } = await call<{ records: StoredRecord[]; undo: ConvertUndo }>('POST', '/api/collections/default-notes/convert', { ids: [old!.id], move: true, mapping: { title: 'name' } });
    quote(now!.id, 'She has a heron');
    if (back) await call('POST', '/api/records/undo-delete', { items: undo.removed });

    const { token } = await call<ErasePlan>('GET', `/api/records/${old!.id}/erase`);
    await call('POST', `/api/records/${old!.id}/erase`, { token, confirm: true });
    expect(tables(WORD)).toEqual([]);
    // What was read in the moved record is its own, and the accepted fact stays.
    expect((await call<RecordFacts>('GET', `/api/records/${other!.id}/facts`)).facts).toMatchObject([{ value: 'Ada', state: 'current' }]);
    expect(app.db.query("SELECT ref FROM fact_sources WHERE quote = 'She has a heron' AND fact_id = ?").all(fact!.id)).toEqual([{ ref: now!.id }]);
  }
});
