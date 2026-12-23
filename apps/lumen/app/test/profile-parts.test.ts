// An organization can be part of another one, and never of itself, whichever way it is written.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { HistoryStore } from '../src/data/history';
import { bindProject, parseAccess } from '../src/mcp/project';
import { toolset } from '../src/mcp/tools';
import type { Organization, OrganizationList } from '../src/profile/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
const options = { keychain: memoryKeychain(), logsPath: ':memory:' };
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); app = openApp(data.home, options); });
afterEach(() => { app.close(); data.cleanup(); });

const DATASET = 'mind-organizations';
const PATH = '/api/profile/organizations';
const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const fails = async (work: () => unknown) => { try { await work(); return 'worked'; } catch (error) { return (error as { code: string }).code; } };
const make = async (name: string, parent: string | null = null) => {
  const { id } = await call<Organization>('POST', PATH, { name });
  return parent ? (await call<Organization>('PUT', `${PATH}/${id}`, { parent })).id : id;
};
const parentOf = (id: string) => app.store.getRecord(id).data.parent ?? null;
const parts = async () => Object.fromEntries((await call<OrganizationList>('GET', PATH)).organizations.map(({ name, parent, id }) => [name, { id, parent }]));
const put = (id: string, parent: string | null) => call('PUT', `/api/records/${id}`, { changes: { parent }, base: { parent: parentOf(id) } });

test('one links to its parent by record, so another name changes nothing', async () => {
  const whole = await make('Northgate School');
  const part = await make('Faculty of Arts', whole);
  await call('PUT', `${PATH}/${whole}`, { name: 'Northgate University' });
  expect(await parts()).toEqual({ 'Northgate University': { id: whole, parent: null }, 'Faculty of Arts': { id: part, parent: whole } });
  expect(app.store.links.graph().edges).toContainEqual(expect.objectContaining({ source: part, target: whole }));
});

test('no edit makes one a part of itself, alone or through others, or of two', async () => {
  const top = await make('Northgate School');
  const middle = await make('Faculty of Arts', top);
  const low = await make('Print workshop', middle);
  const other = await make('Fernlight Studio');
  for (const [id, parent] of [[top, top], [top, middle], [top, low], [low, `${top},${other}`]] as const) {
    expect(await fails(() => call('PUT', `${PATH}/${id}`, { parent }))).toBe('organization_parent');
    expect(await fails(() => put(id, parent))).toBe('organization_parent');
  }
  expect(await fails(() => call('POST', `/api/collections/${DATASET}/records`, { data: { name: 'Two', parent: [top, other] } }))).toBe('organization_parent');
  expect([top, middle, low].map(parentOf)).toEqual([null, top, middle]);
  // Moving a part elsewhere is no loop.
  await put(low, other);
  await put(top, low);
  expect([top, middle, low].map(parentOf)).toEqual([low, top, other]);
});

test('nor does a model through the MCP', async () => {
  const top = await make('Northgate School');
  const part = await make('Faculty of Arts', top);
  app.close();
  const access = parseAccess(['--allow-write']);
  const tools = toolset(access, bindProject(data.home, access, (action) => action(), options));
  const run = (name: string, input: object) => tools.find(name)!(input, new AbortController().signal);
  const { updatedAt } = JSON.parse((await run('lumen_record', { recordId: top })).content[0]!.text) as { updatedAt: number };
  expect(await fails(() => run('lumen_record_update', { recordId: top, updatedAt, data: { parent: part } }))).toBe('organization_parent');
  app = openApp(data.home, options);
  expect(parentOf(top)).toBeNull();
});

test('an older version and an undone deletion come back without a parent that would make a loop', async () => {
  const history = new HistoryStore(app.store);
  const top = await make('Northgate School');
  const part = await make('Faculty of Arts', top);
  // Turned around since, so the version in which the faculty was a part of the school cannot stand as it was.
  const then = history.latest(part)!;
  await put(part, null);
  await put(top, part);
  await call('POST', `/api/records/${part}/history/restore`, { id: then.id });
  expect([parentOf(part), parentOf(top)]).toEqual([null, part]);
  // While the faculty is gone the school becomes a part of the workshop, and the workshop of the school.
  await put(top, null);
  await put(part, top);
  const { undo } = history.deleteWithUndo([part]);
  const shop = await make('Print workshop', null);
  await put(top, shop);
  history.undoDelete(undo);
  expect([parentOf(part), parentOf(top)]).toEqual([top, shop]);
  const again = history.deleteWithUndo([shop]).undo;
  history.undoDelete(again);
  expect((await parts())['Northgate School']!.parent).toBe(shop);
});

test('two that were deleted together come back as they were, and one whose parent was given to it meanwhile does not loop', async () => {
  const history = new HistoryStore(app.store);
  const top = await make('Northgate School');
  const part = await make('Faculty of Arts', top);
  const low = await make('Print workshop', part);
  for (const order of [[top, part, low], [low, part, top]]) {
    history.undoDelete(history.deleteWithUndo(order).undo);
    expect([top, part, low].map(parentOf)).toEqual([null, top, part]);
  }
  const { undo } = history.deleteWithUndo([part]);
  await put(top, low);
  history.undoDelete(undo);
  // The workshop still names the faculty, the school is a part of the workshop now, so the faculty comes back alone.
  expect([top, part, low].map(parentOf)).toEqual([low, null, part]);
});

test('deleting a parent, also for good, leaves its parts in place without one', async () => {
  const top = await make('Northgate School');
  const part = await make('Faculty of Arts', top);
  await call('DELETE', `/api/records/${top}`);
  expect(await parts()).toEqual({ 'Faculty of Arts': { id: part, parent: null } });
  // Other fields can still be changed.
  await call('PUT', `${PATH}/${part}`, { my_role: 'Teacher' });
  const { token } = await call<{ token: string }>('GET', `/api/records/${top}/erase`);
  await call('POST', `/api/records/${top}/erase`, { token, confirm: true });
  expect(await parts()).toEqual({ 'Faculty of Arts': { id: part, parent: null } });
  await call('PUT', `${PATH}/${part}`, { my_role: 'Tutor' });
  expect(app.store.links.graph().edges).toEqual([]);
});

test('a circle that an earlier version wrote is read as organizations without a parent, and can be put right', async () => {
  const [top, part, low] = [await make('Northgate School'), await make('Faculty of Arts'), await make('Print workshop')];
  for (const [id, parent] of [[top, part], [part, top], [low, part]] as const) app.store.db.query("UPDATE records SET data = json_set(data, '$.parent', ?) WHERE id = ?").run(parent, id);
  expect(await parts()).toEqual({ 'Northgate School': { id: top, parent: null }, 'Faculty of Arts': { id: part, parent: null }, 'Print workshop': { id: low, parent: part } });
  // Other fields can be saved meanwhile.
  await call('PUT', `${PATH}/${top}`, { about: 'Founded in 1961' });
  await call('PUT', `${PATH}/${top}`, { parent: null });
  expect(await parts()).toMatchObject({ 'Northgate School': { parent: null }, 'Faculty of Arts': { parent: top } });
});
