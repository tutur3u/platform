// A table with organizations, their relationship and what they are part of, brought in the way the import dialog does it.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { guessMapping } from '../src/domain/convert-record';
import type { Field } from '../src/domain/fields';
import type { UnresolvedRelation } from '../src/domain/resolve-relations';
import type { StoredRecord } from '../src/db/store';
import type { OrganizationList } from '../src/profile/types';
import { dispatch } from '../src/server/router';
import { parseImport } from '../src/ui/lib/import-parse';
import { planImport } from '../src/ui/lib/import-plan';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); });

const DATASET = 'mind-organizations';
const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const fails = async (work: () => unknown) => { try { await work(); return 'worked'; } catch (error) { return (error as { code: string }).code; } };
const first = () => call('POST', '/api/profile/organizations', { name: 'Fernlight Studio' });
/** What the dialog sends for a file, with the columns it matches by itself. */
async function bring(collection: string, file: string) {
  const table = parseImport(file, 'table.csv');
  const { fields } = app.store.getCollection(collection);
  const columns: Field[] = table.columns.map((column) => ({ key: column, label: column, type: 'text' }));
  const plan = planImport(table, fields, guessMapping(columns, fields));
  expect(plan.losses).toEqual([]);
  expect(plan.unused).toEqual([]);
  return call<{ records: StoredRecord[]; unresolved: UnresolvedRelation[] }>('POST', `/api/collections/${collection}/records/bulk`, { items: plan.items.map((item) => item.data), source: 'import', resolveRelations: true });
}
const organizations = async () => {
  const { organizations: all } = await call<OrganizationList>('GET', '/api/profile/organizations');
  const names = new Map(all.map(({ id, name }) => [id, name]));
  return Object.fromEntries(all.map(({ name, relationship, parent, data: { my_role } }) => [name, [relationship, my_role ?? null, parent && names.get(parent)]]));
};
const count = () => app.store.listRecords(DATASET).total;

test('organizations with their parents in any order, then contacts and projects that link to them', async () => {
  await first();
  const { unresolved } = await bring(DATASET, `name,relationship,parent,my_role,status
Print workshop,member,Faculty of Arts,Lab assistant,active
Faculty of Arts,member,Northgate School,,active
Northgate School,member,,Lecturer,active
Alder Books,client,,,active
Alder Books Export,client,alder books,,active
Copper Lane Press,partner,Fernlight Studio,,
Tin Whistle Hosting,supplier,,,inactive`);
  expect(unresolved).toEqual([]);
  expect(await organizations()).toEqual({
    'Fernlight Studio': ['member', null, null],
    'Print workshop': ['member', 'Lab assistant', 'Faculty of Arts'],
    'Faculty of Arts': ['member', null, 'Northgate School'],
    'Northgate School': ['member', 'Lecturer', null],
    'Alder Books': ['client', null, null],
    'Alder Books Export': ['client', null, 'Alder Books'],
    'Copper Lane Press': ['partner', null, 'Fernlight Studio'],
    'Tin Whistle Hosting': ['supplier', null, null],
  });

  const project = app.store.createCollection({ name: 'Projects', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'organization', label: 'Organization', type: 'relation', target: DATASET }] });
  const contacts = await bring('default-contacts', 'name,organisation\nMira Tan,Alder Books\nJonas Reed,Northgate School');
  expect(contacts.records.map((record) => record.data.organisation)).toEqual(['Alder Books', 'Northgate School']);
  const projects = await bring(project.id, 'title,organization\nSpring catalogue,Alder Books\nPoster course,Faculty of Arts');
  expect(projects.unresolved).toEqual([]);
  const ids = new Map(app.store.listRecords(DATASET, { limit: 50 }).records.map(({ id, data: said }) => [said.name, id]));
  expect(projects.records.map((record) => record.data.organization)).toEqual([ids.get('Alder Books')!, ids.get('Faculty of Arts')!]);
  // A parent is a link like any other, and the client is not the person's own.
  expect(app.store.links.graph().edges).toContainEqual(expect.objectContaining({ source: ids.get('Print workshop'), target: ids.get('Faculty of Arts') }));
  const { primary, current } = await call<OrganizationList>('GET', '/api/profile/organizations');
  expect([primary, current]).toEqual([ids.get('Fernlight Studio')!, ids.get('Fernlight Studio')!]);
});

test('rows that are part of each other in a circle leave nothing behind', async () => {
  await first();
  expect(await fails(() => bring(DATASET, 'name,parent\nNorthgate School,Print workshop\nFaculty of Arts,Northgate School\nPrint workshop,Faculty of Arts'))).toBe('organization_parent');
  expect(count()).toBe(1);
  expect(await fails(() => bring(DATASET, 'name,parent\nNorthgate School,\nFaculty of Arts,"Northgate School, Fernlight Studio"'))).toBe('organization_parent');
  expect(count()).toBe(1);
});

test('a row that names itself or something that is not there comes in without a parent, and is counted', async () => {
  await first();
  const { unresolved } = await bring(DATASET, 'name,parent\nNorthgate School,Northgate School\nFaculty of Arts,Nowhere\nPrint workshop,Faculty of Arts');
  expect(unresolved).toHaveLength(2);
  expect(unresolved).toContainEqual({ row: 0, field: 'parent', value: 'Northgate School' });
  expect(unresolved).toContainEqual({ row: 1, field: 'parent', value: 'Nowhere' });
  expect(await organizations()).toMatchObject({ 'Northgate School': ['member', null, null], 'Faculty of Arts': ['member', null, null], 'Print workshop': ['member', null, 'Faculty of Arts'] });
});
