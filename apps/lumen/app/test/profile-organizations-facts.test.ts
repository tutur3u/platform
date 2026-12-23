import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ErasePlan } from '../src/data/erase-types';
import type { RecordFacts } from '../src/facts/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const OLD = 'mind-profile-organization';
const options = { keychain: memoryKeychain(), logsPath: ':memory:' };
let home: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { home = temporaryHome(); app = openApp(home.home, options); });
afterEach(() => { app.close(); home.cleanup(); });
const call = async <T>(method: string, path: string, body?: unknown) => await dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as T;

test('a fact that follows a field of the organization goes along when the field gets another key', async () => {
  app.mind.profiles.save('me', { about: 'Draws lamps' });
  app.store.updateFields('mind-profile', [...app.store.getCollection('mind-profile').fields,
    { key: 'status', label: 'Stage', type: 'text' }, { key: 'website', label: 'Website', type: 'text' }]);
  app.store.importRecords('mind-profile', [{ name: 'Fernlight Studio', status: 'Growing', website: 'fernlight.example' }], [OLD]);
  for (const [field, from] of [['status', '2019'], ['website', '2020']]) await call('POST', `/api/records/${OLD}/facts`, { field, from });

  app.close();
  app = openApp(home.home, options);
  expect(app.store.getRecord(OLD)).toMatchObject({ collectionId: 'mind-organizations', data: { status_2: 'Growing', website: 'fernlight.example' } });
  await call('PUT', `/api/profile/organizations/${OLD}`, { status: 'active', goals: 'Open a second shop' });
  const { facts } = await call<RecordFacts>('GET', `/api/records/${OLD}/facts`);
  expect(facts.map(({ field, label, value, trueFrom, state }) => [field, label, value, trueFrom, state]).sort()).toEqual([
    ['status_2', 'Stage (2)', 'Growing', '2019', 'current'], ['website', 'Website', 'fernlight.example', '2020', 'current']]);
});

test('an organization with facts that was moved and then deleted for good leaves none of them, and others keep theirs without the quote', async () => {
  const word = 'zebrafinch';
  const tables = (text: string) => (app.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
    .filter(({ name }) => (app.db.query(`SELECT * FROM "${name}"`).all() as object[]).some((row) => JSON.stringify(row).includes(text))).map((row) => row.name);
  const { id: old } = await call<{ id: string }>('POST', '/api/profile/organizations', { name: 'Fernlight Studio' });
  await call('PUT', `/api/profile/organizations/${old}`, { other_names: `${word} works`, goals: `Open the ${word} showroom` });
  await call('POST', `/api/records/${old}/facts`, { label: 'Goal', value: `Open the ${word} showroom`, from: '2020', quote: `The ${word} showroom comes first` });
  await call('POST', `/api/records/${old}/facts`, { label: 'Mascot', value: `A ${word}` });
  const [other] = app.store.createRecords('default-contacts', [{ name: 'Bo' }]);
  const { facts: [fact] } = await call<RecordFacts>('POST', `/api/records/${other!.id}/facts`, { label: 'Works at', value: 'A studio' });
  app.db.query("INSERT INTO fact_sources (fact_id, kind, ref, quote, added_at) VALUES (?, 'record', ?, ?, 1)").run(fact!.id, old, `Bo works at the ${word} works`);
  app.store.setSetting('profile.fill.previous', JSON.stringify({ about: { before: `Runs the ${word} works`, filled: 'Runs a shop' } }));

  const { records: [now] } = await call<{ records: { id: string }[] }>('POST', '/api/collections/default-contacts/convert', { ids: [old], move: true, mapping: { name: 'name' } });
  const count = () => (app.db.query('SELECT count(*) AS n FROM facts WHERE record_id IN (?, ?)').get(old, now!.id) as { n: number }).n;
  const facts = count();
  expect(facts).toBeGreaterThan(2);
  const plan = await call<ErasePlan>('GET', `/api/records/${now!.id}/erase`);
  expect(plan.facts).toBe(facts);
  await call('POST', `/api/records/${now!.id}/erase`, { token: plan.token, confirm: true });
  expect(count()).toBe(0);
  expect(tables(word)).toEqual([]);
  for (const id of [old, now!.id]) expect(tables(id)).toEqual(['audit_events']);
  const left = (await call<RecordFacts>('GET', `/api/records/${other!.id}/facts`)).facts;
  expect(left).toMatchObject([{ label: 'Works at', value: 'A studio' }]);
  expect(left[0]!.sources.some(({ quote }) => quote)).toBe(false);
});

test('a fact of a field that is a long text for organizations goes on by itself', async () => {
  app.mind.profiles.save('me', { about: 'Draws lamps' });
  app.store.importRecords('mind-profile', [{ name: 'Fernlight Studio', role: 'Lamp maker' }], [OLD]);
  await call('POST', `/api/records/${OLD}/facts`, { field: 'role', from: '2019' });

  app.close();
  app = openApp(home.home, options);
  expect(app.store.getRecord(OLD)).toMatchObject({ collectionId: 'mind-organizations', data: { role: 'Lamp maker' } });
  await call('PUT', `/api/profile/organizations/${OLD}`, { role: 'Makes lamps for small rooms. '.repeat(200) });
  const { facts } = await call<RecordFacts>('GET', `/api/records/${OLD}/facts`);
  expect(facts.map(({ field, label, value, trueFrom, state }) => [field, label, value, trueFrom, state])).toEqual([[null, 'Role', 'Lamp maker', '2019', 'current']]);
});
