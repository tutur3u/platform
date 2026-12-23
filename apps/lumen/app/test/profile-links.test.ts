// Linking what names an organization to it, all at once, and answering several found names at once.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { Field } from '../src/domain/fields';
import type { Found, MadeLink, Organization, OrganizationList, Unlinked } from '../src/profile/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); });

const PATH = '/api/profile/organizations';
const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const fails = async (work: () => unknown) => { try { await work(); return 'worked'; } catch (error) { return (error as { code: string }).code; } };
const make = async (name: string, more: object = {}) => (await call<Organization>('PUT', `${PATH}/${(await call<Organization>('POST', PATH, { name })).id}`, more)).id;
const add = (collection: string, ...rows: Record<string, unknown>[]) => app.store.createRecords(collection, rows, 'user').map(({ id }) => id);
const text = (key: string, label: string): Field => ({ key, label, type: 'text' });
const edges = async () => (await call<{ edges: { source: string; target: string }[] }>('GET', '/api/relationships/edges')).edges.map(({ source, target }) => `${source} ${target}`).sort();

describe('links to an organization', () => {
  const offered = async (id: string) => (await call<Unlinked>('GET', `${PATH}/${id}/links`)).items.map(({ title }) => title);
  async function workspace() {
    const client = await make('Harbor Trams', { relationship: 'client', other_names: 'HTC' });
    const longer = await make('Harbor Trams Museum', { relationship: 'partner' });
    const studio = await make('Fernlight Studio');
    const projects = app.store.createCollection({ name: 'Projects', fields: [text('title', 'Title'), text('client', 'Client'), text('note', 'Note')] }).id;
    const contacts = add('default-contacts', { name: 'Ana Reyes', organisation: 'Harbor Trams' }, { name: 'Bo Lind', organisation: 'HTC; Lighthouse' }, { name: 'Cy Marsh', organisation: 'Harbor Trams Museum' }, { name: 'Di Moss', note: 'Met at Harbor Trams' });
    const work = add(projects, { title: 'Timetable', client: 'Harbor Trams' }, { title: 'Harbor Trams posters' }, { title: 'Harbor Trams Museum guide' }, { title: 'Lamps', note: 'Seen by Harbor Trams people in passing' });
    return { client, longer, studio, projects, contacts, work };
  }

  test('are offered for contacts whose organization field names it and for projects about it, and for nothing else', async () => {
    const { client, longer, studio } = await workspace();
    expect((await offered(client)).sort()).toEqual(['Ana Reyes', 'Bo Lind', 'Harbor Trams posters', 'Timetable']);
    expect((await offered(longer)).sort()).toEqual(['Cy Marsh', 'Harbor Trams Museum guide']);
    // Records that no organization claims could be of the only one the person has. That is a guess, not something they say.
    expect(await offered(studio)).toEqual([]);
    expect(await edges()).toEqual([]);
  });

  test('are not offered for a record that is only linked with one that names it', async () => {
    const studio = await make('Fernlight Studio');
    const [ana] = add('default-contacts', { name: 'Ana Reyes', organisation: 'Fernlight Studio' });
    const projects = app.store.createCollection({ name: 'Projects', fields: [text('title', 'Title')] }).id;
    const [lamps] = add(projects, { title: 'Lamps' });
    expect(await offered(studio)).toEqual(['Ana Reyes']);
    await call('POST', '/api/relationships', { sourceId: lamps, targetId: ana });
    expect(await offered(studio)).toEqual(['Ana Reyes']);
  });

  test('are made all at once, and Undo takes them all back', async () => {
    const { client, contacts, work, studio } = await workspace();
    await call('POST', '/api/relationships', { sourceId: contacts[0], targetId: client, label: 'Buyer' });
    const { items } = await call<Unlinked>('GET', `${PATH}/${client}/links`);
    expect(items.map(({ id }) => id).sort()).toEqual([contacts[1]!, work[0]!, work[1]!].sort());
    // What is not offered is not linked, whoever asks.
    const { made } = await call<{ made: MadeLink[] }>('POST', `${PATH}/${client}/links`, { records: [...items.map(({ id }) => id), contacts[3], studio] });
    expect(made).toHaveLength(3);
    expect(await edges()).toEqual([contacts[0], contacts[1], work[0], work[1]].map((id) => `${id} ${client}`).sort());
    expect(await offered(client)).toEqual([]);
    expect(await fails(() => call('POST', `${PATH}/${client}/links`, { records: [contacts[1]] }))).toBe('organization_links');
    await call('POST', `${PATH}/${client}/links/undo`, { made });
    expect(await edges()).toEqual([`${contacts[0]} ${client}`]);
    // They were just taken away, so they are not offered again.
    expect(await offered(client)).toEqual([]);
  });

  test('Undo takes back all or nothing, and only links of this organization', async () => {
    const { client, longer } = await workspace();
    const all = (await call<Unlinked>('GET', `${PATH}/${client}/links`)).items.map(({ id }) => id);
    const { made } = await call<{ made: MadeLink[] }>('POST', `${PATH}/${client}/links`, { records: all });
    const before = await edges();
    expect(await fails(() => call('POST', `${PATH}/${longer}/links/undo`, { made }))).toBe('organization_links');
    await call('PATCH', `/api/relationships/${made[2]!.id}`, { label: 'Main contact' });
    expect(await fails(() => call('POST', `${PATH}/${client}/links/undo`, { made }))).toBe('organization_links');
    expect(await edges()).toEqual(before);
  });

  test('leave out datasets the person keeps from Fill', async () => {
    const { client, projects } = await workspace();
    app.store.setSetting('profile.fill', JSON.stringify({ chats: false, datasets: [projects], sources: [] }));
    expect((await offered(client)).sort()).toEqual(['Ana Reyes', 'Bo Lind']);
  });
});

describe('found names', () => {
  const contacts = () => add('default-contacts', ...['Harbor Trams', 'Lighthouse', 'Alder Books'].flatMap((organisation) => [{ name: `One of ${organisation}`, organisation }, { name: `Two of ${organisation}`, organisation }]));
  const names = async () => (await call<Found>('GET', `${PATH}/find`)).candidates.map(({ name }) => name).sort();
  const list = async () => (await call<OrganizationList>('GET', PATH)).organizations.map(({ name, relationship }) => [name, relationship]);

  test('get one answer for several, and a yes says what they are', async () => {
    contacts();
    expect(await names()).toEqual(['Alder Books', 'Harbor Trams', 'Lighthouse']);
    const { organizations } = await call<OrganizationList>('POST', `${PATH}/answers`, { names: ['Harbor Trams', 'Alder Books', 'harbor trams'], answer: 'yes', relationship: 'client' });
    expect(organizations.map(({ name, relationship }) => [name, relationship]).sort()).toEqual([['Alder Books', 'client'], ['Harbor Trams', 'client']]);
    await call('POST', `${PATH}/answers`, { names: ['Lighthouse'], answer: 'no' });
    expect(await names()).toEqual([]);
    expect((await call<Found>('GET', `${PATH}/find`)).answered).toEqual([{ name: 'Lighthouse', answer: 'no' }]);
  });

  test('are all saved or none, when one was added elsewhere meanwhile', async () => {
    contacts();
    await make('Lighthouse');
    expect(await fails(() => call('POST', `${PATH}/answers`, { names: ['Harbor Trams', 'Lighthouse'], answer: 'yes' }))).toBe('organization_known');
    expect(await list()).toEqual([['Lighthouse', 'member']]);
    expect(await names()).toEqual(['Alder Books', 'Harbor Trams']);
    for (const body of [{ names: [], answer: 'yes' }, { names: ['A'], answer: 'no', relationship: 'client' }, { names: ['A'], answer: 'same' }]) expect(await fails(() => call('POST', `${PATH}/answers`, body))).toBe('invalid_request');
  });
});
