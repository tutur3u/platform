import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { HistoryStore } from '../src/data/history';
import type { ErasePlan } from '../src/data/erase-types';
import type { RecordTimeline } from '../src/data/record-timeline-types';
import { factsForAsk } from '../src/facts/ask';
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

/** An organization of an earlier version, with a field of the person's own whose key means something else for organizations. */
const withStage = (data: Record<string, string>) => {
  app.mind.profiles.save('me', { about: 'Draws lamps' });
  app.store.updateFields('mind-profile', [...app.store.getCollection('mind-profile').fields, { key: 'status', label: 'Stage', type: 'text' }]);
  app.store.importRecords('mind-profile', [{ name: 'Fernlight Studio', ...data }], [OLD]);
};
const again = () => { app.close(); app = openApp(home.home, options); };
const addFact = (body: object) => call<RecordFacts>('POST', `/api/records/${OLD}/facts`, body);
const readFacts = async () => (await call<RecordFacts>('GET', `/api/records/${OLD}/facts`)).facts;

test('a disagreement nobody settled stays open when the field gets another key', async () => {
  withStage({ status: 'Growing' });
  await addFact({ field: 'status' });
  await addFact({ label: 'Stage', value: 'Closing' });
  await addFact({ label: 'Stage', value: 'Hiring' });
  await addFact({ label: 'Stage', value: 'Moving' });
  // "Hiring" is true beside every other value. "Moving" is true beside "Growing" and still disagrees with "Closing".
  const beside = async (value: string, other: string) => {
    const facts = await readFacts();
    const [fact, second] = [value, other].map((name) => facts.find((item) => item.value === name)!);
    await call('POST', `/api/facts/${fact!.id}`, { action: 'beside', other: second!.id, seen: fact!.updatedAt });
  };
  for (const other of ['Growing', 'Closing', 'Moving']) await beside('Hiring', other);
  await beside('Moving', 'Growing');
  const shown = async () => (await readFacts()).map(({ label, value, disagrees }) => [label, value, disagrees.length]).sort();
  expect(await shown()).toEqual([['Stage', 'Closing', 2], ['Stage', 'Growing', 1], ['Stage', 'Hiring', 0], ['Stage', 'Moving', 1]]);

  again();
  expect(await shown()).toEqual([['Stage (2)', 'Closing', 2], ['Stage (2)', 'Growing', 1], ['Stage (2)', 'Moving', 1], ['Stage', 'Hiring', 0]]);
  expect(factsForAsk(app.db, OLD).filter((fact) => fact.state === 'not settled').map((fact) => fact.value).sort()).toEqual(['Closing', 'Growing', 'Moving']);
});

test('earlier facts of a field that is empty now keep its name', async () => {
  withStage({ status: 'Growing' });
  await addFact({ field: 'status', from: '2019' });
  const { status: _, ...rest } = app.store.getRecord(OLD).data;
  app.store.updateRecord(OLD, rest);
  const [before] = await readFacts();
  expect(before).toMatchObject({ field: 'status', label: 'Stage', state: 'past' });

  again();
  await call('PUT', `/api/profile/organizations/${OLD}`, { status: 'active' });
  await addFact({ field: 'status' });
  const facts = await readFacts();
  expect(facts.find(({ value }) => value === 'Growing')).toEqual({ ...before!, field: null });
  expect(facts.find(({ value }) => value === 'active')).toMatchObject({ field: 'status', label: 'Status', state: 'current' });
});

test('going back to a version from before the move puts a value where it belongs now', async () => {
  withStage({ status: 'Growing', about: 'Makes lamps' });
  await addFact({ field: 'status', from: '2019' });
  const { id } = new HistoryStore(app.store).latest(OLD)!;
  app.store.updateRecord(OLD, { ...app.store.getRecord(OLD).data, about: 'Makes chairs' });

  again();
  const timeline = await call<RecordTimeline>('GET', `/api/records/${OLD}/timeline`);
  const entry = timeline.entries.find((item) => item.type === 'version' && item.id === id);
  expect(entry).toMatchObject({ restores: ['about'] });
  const history = new HistoryStore(app.store);
  const { undo } = history.restoreWithUndo(OLD, id);
  expect(app.store.getRecord(OLD).data).toEqual({ name: 'Fernlight Studio', status_2: 'Growing', about: 'Makes lamps' });
  expect((await readFacts()).map(({ field, value, trueFrom, state }) => [field, value, trueFrom, state])).toEqual([['status_2', 'Growing', '2019', 'current']]);
  history.restore(OLD, undo!.id, true, undo!.expect);
  expect(app.store.getRecord(OLD).data).toMatchObject({ status_2: 'Growing', about: 'Makes chairs' });

  // A version from after the move already has the keys of now, also when both are in use.
  await call('PUT', `/api/profile/organizations/${OLD}`, { status: 'active' });
  const later = history.latest(OLD)!.id;
  await call('PUT', `/api/profile/organizations/${OLD}`, { status: 'planned' });
  history.restore(OLD, later);
  expect(app.store.getRecord(OLD).data).toMatchObject({ status: 'active', status_2: 'Growing' });
});

test('a value of a field that was empty when it moved comes back beside the field of now, and the organization can still be edited', async () => {
  withStage({ status: 'Growing' });
  const { id } = new HistoryStore(app.store).latest(OLD)!;
  const { status: _, ...rest } = app.store.getRecord(OLD).data;
  app.store.updateRecord(OLD, { ...rest, about: 'Makes lamps' });

  again();
  new HistoryStore(app.store).restore(OLD, id);
  const { data } = app.store.getRecord(OLD);
  // Lumen's own field has choices, and "Growing" is none of them.
  expect(data.status ?? null).toBeNull();
  expect(Object.values(data)).toContain('Growing');
  await call('PUT', `/api/profile/organizations/${OLD}`, { goals: 'A second shop' });
  expect(app.store.getRecord(OLD).data).toMatchObject({ goals: 'A second shop' });
  expect(Object.values(app.store.getRecord(OLD).data)).toContain('Growing');
});
