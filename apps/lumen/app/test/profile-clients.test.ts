// Clients, partners and suppliers are in the dataset of organizations, and never taken for one the person belongs to.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { Field } from '../src/domain/fields';
import type { Fetch } from '../src/net/pinned-fetch';
import { organizationLens } from '../src/profile/lens';
import { Organizations, ORGANIZATION_FIELDS } from '../src/profile/organizations';
import type { FillState, Found, Organization, OrganizationList } from '../src/profile/types';
import { dispatch } from '../src/server/router';
import { chunk, sse } from './fake-lm-studio';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let sent: { system: string; prompt: string }[];
const server: Fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.pathname === '/api/tags') return Response.json({ models: [{ name: 'pretend:8b' }] });
  if (url.pathname !== '/v1/chat/completions') return new Response(null, { status: 404 });
  const [system, prompt] = (JSON.parse(String(init?.body)) as { messages: { content: string }[] }).messages.map(({ content }) => content);
  sent.push({ system: system!, prompt: prompt! });
  return sse(chunk({ role: 'assistant', content: JSON.stringify({ items: [] }) }), chunk({}, 'stop'), 'data: [DONE]\n\n');
};
const options = { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: server };
beforeEach(() => {
  data = temporaryHome();
  sent = [];
  app = openApp(data.home, options);
  app.store.setSetting('default.ask.provider', 'ollama');
  app.store.setSetting('default.ask.model', 'pretend:8b');
  app.store.setSetting('embeddings.provider', 'off');
});
afterEach(() => { app.close(); data.cleanup(); });

const DATASET = 'mind-organizations';
const PATH = '/api/profile/organizations';
const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const fails = async (work: Promise<unknown>) => { try { await work; return 'worked'; } catch (error) { return (error as { code: string }).code; } };
const list = () => call<OrganizationList>('GET', PATH);
const make = (name: string, more: object = {}) => call<Organization>('POST', PATH, { name }).then(({ id }) => call<Organization>('PUT', `${PATH}/${id}`, more));
const add = (collection: string, ...rows: Record<string, unknown>[]) => app.store.createRecords(collection, rows, 'user');
const link = (sourceId: string, targetId: string) => call('POST', '/api/relationships', { sourceId, targetId, label: '' });
const fill = async (path: string, field: string) => {
  await call('POST', `${path}/start`, { fields: [field], locale: 'en' });
  await app.profileFill.finished();
  return (await call<FillState>('GET', path)).drafts.find((draft) => draft.field === field);
};
const text = (key: string, label: string): Field => ({ key, label, type: 'text' });
const relation = (list: OrganizationList) => list.organizations.map(({ name, relationship }) => [name, relationship]);

describe('a client', () => {
  test('is never primary, never what a project is about, and never made one by being first', async () => {
    const client = await call<Organization>('POST', PATH, { name: 'Harbor Trams', relationship: 'client' });
    expect(await list()).toMatchObject({ primary: null, current: null, organizations: [{ relationship: 'client' }] });
    expect(await fails(call('PUT', `${PATH}/chosen`, { primary: client.id }))).toBe('organization_own');
    expect(await fails(call('PUT', `${PATH}/chosen`, { project: client.id }))).toBe('organization_own');
    const studio = await make('Fernlight Studio');
    expect(await list()).toMatchObject({ primary: studio.id, current: studio.id });
    // The one organization in use turns into a client.
    await call('PUT', `${PATH}/chosen`, { project: studio.id });
    await call('PUT', `${PATH}/${studio.id}`, { relationship: 'client' });
    expect(await list()).toMatchObject({ primary: null, current: null, project: 'none', gone: true });
    await call('PUT', `${PATH}/${studio.id}`, { relationship: 'member' });
    expect(await list()).toMatchObject({ primary: studio.id, current: studio.id });
  });

  test('is not in what chat and suggestions get about the person, nor are its goals next steps', async () => {
    const client = await make('Harbor Trams', { relationship: 'client', my_role: 'Consultant', goals: 'Open the northern tram line', focus: 'New tickets' });
    const { profiles } = app.mind;
    expect([profiles.context(), profiles.words().trim(), profiles.goals()]).toEqual(['', '', []]);
    await make('Fernlight Studio', { my_role: 'Designer', goals: 'Sell lamps online' });
    await make('Kite Trust', { my_role: 'Volunteer' });
    expect(profiles.context()).toBe(['{"organization":{"name":"Fernlight Studio","my_role":"Designer","status":"active","goals":"Sell lamps online"}}',
      '{"other_organizations_of_the_user":[{"name":"Kite Trust","my_role":"Volunteer"}]}'].join('\n'));
    expect(profiles.context(new Set([client.id]))).toBe('');
    expect(profiles.goals()).toEqual([{ kind: 'organization', goal: 'Sell lamps online' }]);
    expect(JSON.stringify(await call('GET', '/api/mind/steps'))).not.toContain('northern tram');
  });

  test('is not written to as the organization of the person', async () => {
    const client = await make('Harbor Trams', { relationship: 'client', about: 'Runs trams.' });
    await call('PUT', '/api/mind/profile/organization', { name: 'Fernlight Studio', about: 'Makes lamps.' });
    expect(app.store.getRecord(client.id).data.about).toBe('Runs trams.');
    expect(relation(await list())).toEqual([['Harbor Trams', 'client'], ['Fernlight Studio', 'member']]);
  });

  test('is not in Fill: not in the role, not in what a model reads, and it takes no projects from the only organization', async () => {
    const [me] = add('default-contacts', { name: 'Robin Vale', organisation: 'Fernlight Studio' });
    await call('PUT', '/api/mind/identity', { record: me!.id });
    const studio = await make('Fernlight Studio', { my_role: 'Designer' });
    const client = await make('Harbor Trams', { relationship: 'client', my_role: 'Consultant', goals: 'Open the northern tram line' });
    await link(me!.id, client.id);
    expect((await fill('/api/profile/fill', 'role'))!.text).toBe('Designer, Fernlight Studio');
    await fill('/api/profile/fill', 'goals');
    expect(sent.map(({ prompt }) => prompt).join()).not.toContain('northern tram');
    const projects = app.store.createCollection({ name: 'Projects', fields: [text('title', 'Title')] }).id;
    const [posters, lamps] = add(projects, { title: 'Tram posters' }, { title: 'Spring lamps' });
    await link(posters!.id, client.id);
    // One is for the client, and none says whose they are, so both are of the only organization the person has.
    expect((await fill(`${PATH}/${studio.id}/fill`, 'projects'))!.text.split('\n').sort()).toEqual(['[[Spring lamps]]', '[[Tram posters]]']);
    expect((await fill(`${PATH}/${client.id}/fill`, 'projects'))!.text).toBe('[[Tram posters]]');
    expect(lamps).toBeDefined();
  });

  test('has a note of its own a model can draft, which does not say that the person belongs to it', async () => {
    const client = await make('Harbor Trams', { relationship: 'client' });
    add('default-notes', { title: 'Harbor Trams', body: 'Harbor Trams runs twelve lines.' });
    await fill(`${PATH}/${client.id}/fill`, 'role');
    await call('PUT', `${PATH}/${client.id}`, { relationship: 'member' });
    await fill(`${PATH}/${client.id}/fill`, 'role');
    expect(sent.map(({ system }) => /a person who (.*?)\./.exec(system)![1])).toEqual(['works with it but does not belong to it', 'belongs to it']);
  });

  test('has a record that says what it is, also when it is linked with an organization of the person or part of one', async () => {
    const studio = await make('Fernlight Studio');
    await make('Kite');
    const client = await make('Harbor Trams', { relationship: 'client' });
    const marks = () => { const [open, asked] = ['What next?', 'What is next at Kite?'].map((question) => organizationLens(app.store, question)); const record = app.store.getRecord(client.id); return [open!.label(record), open!.marked(), asked!.out(record)]; };
    const said = [' (a client of the user)', false, false];
    expect(marks()).toEqual(said);
    await link(client.id, studio.id);
    expect(marks()).toEqual(said);
    await call('PUT', `${PATH}/${client.id}`, { parent: studio.id });
    expect(marks()).toEqual(said);
    const says = async (relationship: string) => { await call('PUT', `${PATH}/${client.id}`, { relationship }); return organizationLens(app.store, 'What next?').label(app.store.getRecord(client.id)); };
    expect([await says('partner'), await says('supplier'), await says('other'), await says('member')]).toEqual([' (a partner of the user)', ' (a supplier of the user)', ' (the user does not belong to it)', ' (about "Harbor Trams") (the user belongs to it)']);
  });

  test('marks no record in a chat, leaves none out, and its longer name is not the name of the person\'s own', async () => {
    const kite = await make('Kite');
    const studio = await make('Fernlight Studio');
    const client = await make('Kite Trams', { relationship: 'client' });
    const [bill, plan] = add('default-notes', { title: 'Bill', body: 'For the trams.' }, { title: 'Plan', body: 'For the studio.' });
    await link(bill!.id, client.id);
    await link(plan!.id, studio.id);
    const get = (id: string) => app.store.getRecord(id);
    const asked = organizationLens(app.store, 'What do we bill Kite Trams?');
    expect([asked.named.size, asked.label(get(bill!.id)), asked.out(get(bill!.id)), asked.out(get(plan!.id)), asked.last()]).toEqual([0, '', false, false, '']);
    const own = organizationLens(app.store, 'What is next at Kite?');
    expect([...own.named]).toEqual([kite.id]);
    // What is about a client is about nobody else, so it stays, like any record without an organization.
    expect([own.out(get(plan!.id)), own.out(get(bill!.id)), own.out(get(client.id))]).toEqual([true, false, false]);
    expect(own.leftOut([], 5)!.organizations).toEqual([studio.id]);
  });
});

describe('found names', () => {
  const contacts = () => add('default-contacts', { name: 'Ana Reyes', organisation: 'Harbor Trams' }, { name: 'Cy Marsh', organisation: 'Harbor Trams' }, { name: 'Bo Lind', organisation: 'Lighthouse' }, { name: 'Di Moss', organisation: 'Lighthouse' });
  const find = () => call<Found>('GET', `${PATH}/find`);

  test('become a client with one answer, and are not asked about again', async () => {
    contacts();
    const { organization } = await call<{ organization: Organization }>('POST', `${PATH}/answer`, { name: 'Harbor Trams', answer: 'yes', relationship: 'client' });
    expect(organization).toMatchObject({ name: 'Harbor Trams', relationship: 'client' });
    expect((await find()).candidates.map(({ name }) => name)).toEqual(['Lighthouse']);
    expect(await list()).toMatchObject({ primary: null, current: null });
    expect(await fails(call('POST', `${PATH}/answer`, { name: 'Lighthouse', answer: 'partner' }))).toBe('invalid_request');
  });

  test('that were called a client or partner before are offered again, first, until they are answered', async () => {
    contacts();
    const [cards] = add('default-contacts', { name: 'Robin Vale', organisation: 'Fernlight Studio' });
    await call('PUT', '/api/mind/identity', { record: cards!.id });
    app.store.setSetting('profile.organizations.answered', JSON.stringify([{ name: 'Harbor Trams', answer: 'partner' }, { name: 'Lighthouse', answer: 'no' }]));
    const before = await find();
    expect(before.candidates.map(({ name, partner }) => [name, partner])).toEqual([['Harbor Trams', true], ['Fernlight Studio', undefined]]);
    expect(before.answered).toEqual([{ name: 'Lighthouse', answer: 'no' }]);
    await call('POST', `${PATH}/answer`, { name: 'Harbor Trams', answer: 'yes', relationship: 'supplier' });
    expect(relation(await list())).toEqual([['Harbor Trams', 'supplier']]);
    expect(JSON.parse(app.store.getSetting('profile.organizations.answered')!)).toEqual([{ name: 'Lighthouse', answer: 'no' }]);
  });
});

describe('a dataset from before', () => {
  const reopen = () => { app.close(); app = openApp(data.home, options); };
  const fields = () => app.store.getCollection(DATASET).fields;
  const later = ['relationship', 'parent'];
  const old = ORGANIZATION_FIELDS.filter(({ key }) => !later.includes(key));
  const before = (...extra: Field[]) => {
    app.store.createCollection({ id: DATASET, name: 'Organizations', fields: [...old, ...extra] });
    return add(DATASET, { name: 'Fernlight Studio', status: 'active' })[0]!.id;
  };

  test('gets both fields once, after everything that is there, and its records stay as they are', async () => {
    const id = before(text('motto', 'Motto'));
    const was = app.store.getRecord(id);
    reopen();
    expect(fields().map(({ key }) => key)).toEqual([...old.map(({ key }) => key), 'motto', ...later]);
    expect(app.store.getRecord(id)).toEqual(was);
    const { updatedAt } = app.store.getCollection(DATASET);
    reopen();
    expect(app.store.getCollection(DATASET).updatedAt).toBe(updatedAt);
    expect(relation(await list())).toEqual([['Fernlight Studio', 'member']]);
  });

  test('without room says so when a client is saved, and changes nothing', async () => {
    const id = before(...Array.from({ length: 30 - old.length }, (_, n) => text(`own_${n}`, `Own ${n}`)));
    reopen();
    expect(fields()).toHaveLength(30);
    expect(await fails(call('PUT', `${PATH}/${id}`, { relationship: 'client' }))).toBe('organization_fields');
    expect(await fails(call('POST', PATH, { name: 'Harbor Trams', relationship: 'client' }))).toBe('organization_fields');
    expect(relation(await list())).toEqual([['Fernlight Studio', 'member']]);
    await call('PUT', `${PATH}/${id}`, { my_role: 'Designer' });
  });

  test('with fields of the person\'s own under these keys keeps them, and they say nothing about belonging', async () => {
    const own = [text('relationship', 'Relationship'), text('parent', 'Parent')];
    const id = before(...own);
    app.store.updateRecord(id, { ...app.store.getRecord(id).data, relationship: 'client', parent: 'My uncle' });
    reopen();
    expect(fields().filter(({ key }) => later.includes(key))).toEqual(own);
    const [shown] = (await list()).organizations;
    expect(shown).toMatchObject({ relationship: 'member', parent: null });
    expect([shown!.data.relationship, shown!.data.parent]).toEqual([undefined, undefined]);
    expect(await fails(call('PUT', `${PATH}/${id}`, { relationship: 'partner' }))).toBe('organization_taken');
    expect(await fails(call('POST', PATH, { name: 'Harbor Trams', relationship: 'client' }))).toBe('organization_taken');
    await call('PUT', `${PATH}/${id}`, { my_role: 'Designer' });
    expect(app.store.getRecord(id).data).toMatchObject({ relationship: 'client', parent: 'My uncle', my_role: 'Designer' });
  });

  test('a choice the person added to the field counts as something else than belonging', async () => {
    const id = (await make('Fernlight Studio')).id;
    app.store.updateFields(DATASET, fields().map((field) => field.key === 'relationship' ? { ...field, options: [...field.options!, 'investor'] } : field));
    app.store.updateRecord(id, { ...app.store.getRecord(id).data, relationship: 'investor' });
    expect(new Organizations(app.store).state()).toMatchObject({ primary: null, organizations: [{ relationship: 'other' }] });
  });
});
