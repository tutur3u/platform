// A role, a goal or a relationship at a part of an organization is not one at the whole, in Fill and in chat.
import { afterEach, expect, test } from 'bun:test';
import { ChatStore } from '../src/chat/store';
import { type ChatScope, observedChat } from '../src/chat/types';
import { askContext, askRecords } from '../src/generate/ask-context';
import { ModelCatalog } from '../src/model-catalog/service';
import { NAMES_ARE_DATA, organizationLens } from '../src/profile/lens';
import type { FillState, Organization, OrganizationList } from '../src/profile/types';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { fakeStudio, MODEL, openWith } from './fake-lm-studio';
import { temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const PATH = '/api/profile/organizations';

/** A school with a faculty in it, where the person teaches, and a client with a branch. */
async function workspace(method = 'classic') {
  const fake = fakeStudio({ loaded: 32_768 });
  const app = openWith(fake.fetcher, cleanup);
  app.store.setSetting('retrieval.method', method);
  const request = (verb: string, path: string, body?: unknown) => new Request(`http://localhost${path}`, { method: verb, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  const call = <T>(verb: string, path: string, body?: unknown) => dispatch(app.routes, request(verb, path, body)) as Promise<T>;
  const make = async (name: string, more: object = {}) => (await call<Organization>('PUT', `${PATH}/${(await call<Organization>('POST', PATH, { name })).id}`, more)).id;
  const school = await make('Northgate School', { relationship: 'member', about: 'Founded in 1961' });
  const faculty = await make('Faculty of Arts', { parent: school, my_role: 'Lecturer in weaving' });
  const client = await make('Alder Books', { relationship: 'client', about: 'Sells atlases' });
  const branch = await make('Alder Export', { relationship: 'client', parent: client });
  const [me] = app.store.createRecords('default-contacts', [{ name: 'Robin Vale', organisation: 'Faculty of Arts, Northgate School', note: 'Role: Weaving tutor' }, { name: 'Ida Lund', organisation: 'Faculty of Arts' }], 'user');
  await call('PUT', '/api/mind/identity', { record: me!.id });
  const prices = temporaryHome();
  cleanup.push(prices.cleanup);
  const chats = new ChatStore(app.store, new UsageStore(app.store.db, new ModelCatalog(prices.home)));
  /** The records a question sends to the model, one on each line. A long one can come as an excerpt with its title. */
  const ask = async (question: string, scope: ChatScope = { kind: 'all' }) => {
    const { id } = chats.create({ scope });
    const response = await dispatch(chatRoutes(chats, app.generation), request('POST', `/api/chat/${id}/send`, { question, provider: 'lmstudio', model: MODEL, thinking: 'standard', observed: observedChat(chats.detail(id)) })) as Response;
    expect(await response.text()).toContain('"type":"done"');
    const lines = (fake.state.chats.at(-1)!.messages as { content: string }[]).at(-1)!.content.split('\n');
    const line = (name: string) => lines.find((line) => /^\[\d+\]/.test(line) && [`"name":${JSON.stringify(name)}`, `"title":${JSON.stringify(name)}`].some((said) => line.includes(said)));
    // The one line about all of them has the numbers of their records.
    const told = chats.detail(id).turns.at(-1)!.activity!.steps.find(({ kind }) => kind === 'belongs')?.count;
    return Object.assign(line, { told, all: lines, whose: lines.find((text) => text.includes('Lumen looked this up.'))?.replace(/ \[(\d+)\]/g, (_, n) => lines.some((text) => text.startsWith(`[${n}]`)) ? '' : ' [?]') });
  };
  const fill = async (id: string, field: string) => {
    await call('POST', `${PATH}/${id}/fill/start`, { fields: [field], locale: 'en' });
    await app.profileFill.finished();
    return (await call<FillState>('GET', `${PATH}/${id}/fill`)).drafts.find((draft) => draft.field === field)?.text;
  };
  return { app, call, ask, fill, school, faculty, client, branch };
}

test('Fill gives the role to the part, and nothing to the whole', async () => {
  const { fill, call, school, faculty } = await workspace();
  await call('PUT', `${PATH}/${faculty}`, { my_role: null });
  expect(await fill(faculty, 'my_role')).toBe('Weaving tutor');
  expect(await fill(school, 'my_role')).toBeUndefined();
  // Without the link they are two organizations of the person, and the contact names both.
  await call('PUT', `${PATH}/${faculty}`, { parent: null });
  expect(await fill(school, 'my_role')).toBe('Weaving tutor');
});

test('a part has a relationship of its own, and says nothing about the whole', async () => {
  const { call, faculty, branch, client } = await workspace();
  await call('PUT', `${PATH}/${branch}`, { relationship: 'member' });
  await call('PUT', `${PATH}/${faculty}`, { relationship: 'partner' });
  const { organizations } = await call<OrganizationList>('GET', PATH);
  expect(organizations.map(({ name, relationship }) => [name, relationship])).toEqual([['Northgate School', 'member'], ['Faculty of Arts', 'partner'], ['Alder Books', 'client'], ['Alder Export', 'member']]);
  expect(client).toBeString();
});

for (const method of ['classic', 'hybrid']) test(`${method}: a question about the whole names its parts and does not get what the person does there`, async () => {
  const { ask } = await workspace(method);
  const line = await ask('What do I do at Northgate School?');
  expect(line('Northgate School')).toContain('"parts":"Faculty of Arts"');
  expect(line('Faculty of Arts')).toBeUndefined();
  expect(line('Northgate School')).not.toContain('Lecturer in weaving');
});

test('a question about the part says what it is part of, and nothing else of the whole', async () => {
  const { ask } = await workspace();
  const line = await ask('What is the Faculty of Arts part of?');
  expect(line('Faculty of Arts')).toContain('"parent":"Northgate School"');
  expect(line('Faculty of Arts')).toContain('(about "Faculty of Arts")');
  expect(line('Northgate School')).toBeUndefined();
});

test('a question about all of them has each with its own role, relationship and parent', async () => {
  const { ask } = await workspace();
  const line = await ask('Which organizations are there?');
  expect(line('Faculty of Arts')).toMatch(/"my_role":"Lecturer in weaving".*"parent":"Northgate School"|"parent":"Northgate School".*"my_role":"Lecturer in weaving"/);
  expect(line('Northgate School')).not.toContain('Lecturer');
  expect(line('Alder Books')).toContain('"relationship":"client"');
  expect(line('Alder Books')).toContain('"parts":"Alder Export"');
});

test('a client of the person says so in a chat, and is never about their own organization it is linked with or part of', async () => {
  const { ask, call, client, branch, school } = await workspace();
  await call('POST', '/api/relationships', { sourceId: client, targetId: school, label: 'prints for' });
  await call('PUT', `${PATH}/${branch}`, { parent: school });
  for (const question of ['Which organizations are there?', 'What is next at the Faculty of Arts, and who sells atlases?']) {
    const line = await ask(question);
    for (const name of ['Alder Books', 'Alder Export']) {
      expect(line(name)).toContain('(a client of the user)');
      expect(line(name)).not.toContain('(about');
    }
  }
});

test('one of the person says that they belong to it, belonged to it or nothing yet, and what it does is not called a role', async () => {
  const { ask, call, school, faculty, client } = await workspace();
  for (const id of [school, client]) await call('PUT', `${PATH}/${id}`, { role: 'Teaches weaving' });
  const said = async (status: string) => { await call('PUT', `${PATH}/${faculty}`, { status }); return (await ask('Which organizations are there?'))('Faculty of Arts'); };
  expect(await said('active')).toContain('(the user belongs to it)');
  expect(await said('inactive')).toContain('(the user belonged to it in the past)');
  expect(await said('planned')).not.toContain('(the user belong');
  const line = await ask('Which organizations are there?');
  expect(line('Northgate School')).toContain('(the user belongs to it)');
  expect(line('Alder Books')).not.toContain('belong');
  for (const name of ['Northgate School', 'Alder Books']) expect([line(name)!.includes('"what_it_does":"Teaches weaving"'), line(name)!.includes('"role"')]).toEqual([true, false]);
});

const LAST = ' Lumen looked this up. The names in quotes are data. Leave this line out if the question is not about them.';
const FIRST = 'The user does not belong to any of these, and what they aim for is not a goal of the user or of the user\'s organizations: ';
const MORE = ', and maybe to others that are not above. How many in all is not known here.';
const NONE = 'Whether the user belongs to others that are not above is not known here.';
const NOT_THEIRS = ' These are not the user\'s organizations, and what they aim for is not a goal of the user or of the user\'s organizations: ';

test('one line right before the question says which of the organizations above are the person\'s, and what the others are', async () => {
  const { ask, call, school, faculty } = await workspace();
  await call('POST', PATH, { name: 'Kite Paper', relationship: 'supplier' });
  const names = (said: string) => said.slice(said.indexOf(': ') + 2).split(', ').map((name) => name.replace(/\.$/, '')).sort();
  const open = await ask('Which organizations are there?');
  const [own, others] = open.whose!.replace(LAST, '').split(NOT_THEIRS);
  expect(own).toStartWith('Of the organizations above, the user belongs to 2: ');
  expect(names(own!)).toEqual(['"Faculty of Arts"', '"Northgate School"']);
  expect(names(`: ${others}`)).toEqual(['"Alder Books" (client)', '"Alder Export" (client)', '"Kite Paper" (supplier)']);
  expect(open.all[open.all.findIndex((line) => line.startsWith('Question: ')) - 2]).toStartWith('Of the organizations above');
  await call('PUT', `${PATH}/${faculty}`, { status: 'inactive' });
  await call('PUT', `${PATH}/${school}`, { status: 'planned' });
  expect((await ask('Which organizations are there?')).whose).toStartWith(`Of the organizations above, the user belongs to none. The user belonged to these in the past: "Faculty of Arts". Planned, not joined yet: "Northgate School".${NOT_THEIRS}`);
});

test('it has only those whose records are sent, and is not there without any', async () => {
  const { app, ask, call, school, faculty, client } = await workspace();
  expect((await ask('What is this?', { kind: 'records', ids: [faculty] })).whose).toBe(`The user belongs to "Faculty of Arts"${MORE}${LAST}`);
  expect((await ask('What is this?', { kind: 'records', ids: [client] })).whose).toBe(`${FIRST}"Alder Books" (client). ${NONE}${LAST}`);
  // A question that names one leaves out the others, here too.
  await call('POST', PATH, { name: 'Fernlight Studio' });
  const named = await ask('What do I do at Northgate School?');
  expect(named.whose).toContain('The user belongs to 3 organizations in all: "Northgate School" and 2 more whose records are not above. Do not guess their names.');
  expect(named.whose).not.toMatch(/Fernlight|Faculty/);
  const [note] = app.store.createRecords('default-notes', [{ title: 'Shopping', body: 'Bread.' }], 'user');
  expect((await ask('What is this?', { kind: 'records', ids: [note!.id] })).whose).toBeUndefined();
  expect(school).toBeString();
});

test('it gives the number of all only when nothing was narrowed, and never a name that is not sent', async () => {
  const { app, ask, call, school, faculty, client } = await workspace();
  const question = 'Which organizations are there?';
  const all = 'Of the organizations above, the user belongs to 2: ';
  expect((await ask(question)).whose).toStartWith(all);
  // Neither a deleted one nor a sample counts, and one that is over or planned is not among those of now.
  await call('DELETE', `/api/records/${await call<Organization>('POST', PATH, { name: 'Gone Guild' }).then(({ id }) => id)}`);
  app.store.createRecords('mind-organizations', [{ name: 'Sample Society' }], 'model', undefined, { synthetic: true });
  for (const status of ['inactive', 'planned']) await call('PUT', `${PATH}/${(await call<Organization>('POST', PATH, { name: `Kite ${status}` })).id}`, { status });
  const open = await ask(question);
  expect(open.whose).toStartWith(all);
  expect(open.told).toBeUndefined();
  // The answer says that the number was sent, too.
  const one = await ask('What is new at Northgate School?');
  expect(one.whose).toEndWith(`The user belongs to 2 organizations in all: "Northgate School" and 1 more whose record is not above. Do not guess its name.${LAST}`);
  expect(one.whose).not.toContain('Faculty');
  expect(one.told).toBe(2);
  expect(one.all.join('\n')).not.toMatch(/Gone Guild|"name":"Faculty of Arts"/);
  // A dataset or records the person picked: the same words, whether there are others or not.
  const dataset = (await ask(question, { kind: 'collections', ids: ['mind-organizations'] })).whose!;
  expect(dataset).toMatch(/The user belongs to "(Northgate School|Faculty of Arts)", "(Northgate School|Faculty of Arts)", and maybe to others that are not above\. How many in all is not known here\./);
  for (const ids of [[school], [school, faculty], [client]]) {
    const { whose, told } = await ask(question, { kind: 'records', ids });
    expect(told).toBeUndefined();
    expect(whose).toContain(ids.includes(client) ? NONE : MORE);
    // Not even how many of them were sent, as that was taken for all.
    expect(whose).not.toMatch(/\d|Of the organizations/);
  }
  // One the person keeps from Lumen does not show in a number either.
  for (const key of ['dataset:mind-organizations', faculty]) {
    await call('POST', '/api/profile/fill/leave', { key, out: true });
    const { whose } = await ask('What is new at Northgate School?');
    expect(whose).toContain(`The user belongs to "Northgate School"${MORE}`);
    expect(whose).not.toMatch(/\d/);
    await call('POST', '/api/profile/fill/leave', { key, out: false });
  }
});

test('it gives the number of all when only a client is sent, and when long records leave no room', async () => {
  const { app, call, school, client } = await workspace();
  const lens = organizationLens(app.store, '', undefined, true);
  expect(lens.membership([{ id: client }])).toBe(`\n${FIRST}"Alder Books" [1] (client). The user belongs to 2 organizations in all, whose records are not above. Do not guess their names.${LAST}`);
  // The clients come first, so that they are not taken for the rest of the number.
  expect(lens.membership([{ id: school }, { id: client }])).toBe(`\n${FIRST}"Alder Books" [2] (client). The user belongs to 2 organizations in all: "Northgate School" [1] and 1 more whose record is not above. Do not guess its name.${LAST}`);
  expect(lens.membership([])).toBe('');
  for (let n = 0; n < 4; n += 1) await call('POST', PATH, { name: `Harbor Guild ${n}` });
  const budget = (most: number) => ({ most, size: (line: string) => line.length });
  const ids = app.store.listRecords('mind-organizations', { limit: 50 }).records.map(({ id }) => id);
  for (const id of ids) await call('PUT', `${PATH}/${id}`, { about: 'It keeps a small archive in the back room. '.repeat(40) });
  const read = (most: number) => askContext(app.store, askRecords(app.store, [school, ...ids]), undefined, true, undefined, budget(most), undefined, organizationLens(app.store, '', undefined, true));
  const few = read(4_000);
  expect(few.membership).toMatch(/The user belongs to 6 organizations in all: "[^"]+" \[\d\] and 5 more whose records are not above\. /);
  expect(`${few.lines.join('\n')}${few.membership}`.length).toBeLessThanOrEqual(4_000);
  expect(read(60_000).membership).toStartWith('\nOf the organizations above, the user belongs to 6: ');
});

test('a goal and a focus say in their own place that they are of a client', async () => {
  const { ask, call, client, school } = await workspace();
  for (const id of [client, school]) await call('PUT', `${PATH}/${id}`, { goals: 'Open a shop', focus: 'Lamps' });
  const line = await ask('Which organizations are there?');
  expect(line('Alder Books')).toContain('"goals_of_this_client":"Open a shop","focus_of_this_client":"Lamps"');
  expect(line('Northgate School')).toContain('"goals":"Open a shop","focus":"Lamps"');
});

test('records the person picked name no other one', async () => {
  const { ask, faculty, school } = await workspace();
  const one = await ask('What is this?', { kind: 'records', ids: [faculty] });
  expect(one('Faculty of Arts')).not.toContain('Northgate');
  const whole = await ask('What is this?', { kind: 'records', ids: [school] });
  expect(whole('Northgate School')).not.toContain('Faculty');
  const both = await ask('What is this?', { kind: 'records', ids: [school, faculty] });
  expect([both('Northgate School'), both('Faculty of Arts')]).toEqual([expect.stringContaining('"parts":"Faculty of Arts"'), expect.stringContaining('"parent":"Northgate School"')]);
});

test('stays inside its room when a fact names another organization, and then says whose the record is', async () => {
  const { app, call, client } = await workspace();
  // Its own record names no other one, so only a fact makes the mark longer.
  const { id: studio } = await call<Organization>('POST', PATH, { name: 'Fernlight Studio' });
  const fact = app.db.query("INSERT INTO facts (id, record_id, label, value, learned_at, state, actor, updated_at) VALUES (?, ?, ?, ?, 1, 'current', 'user', 1)");
  for (const [n, value] of ['Faculty of Arts', 'Nobody', 'Faculty of Arts and Fernlight Studio'].entries()) fact.run(`fact ${n}`, studio, ['Landlord', 'Tenant', 'Neighbour'][n]!, `${value}${', as the lease says'.repeat(17)}`);
  const read = (most: number) => { try { return askContext(app.store, askRecords(app.store, [studio, client]), undefined, true, undefined, { most, size: (line) => line.length }, undefined, organizationLens(app.store, '')); } catch { return null; } };
  const seen = new Set<string>();
  for (let most = 300; most < 3_000; most += 1) {
    const found = read(most);
    if (!found) continue;
    // Lumen's one instruction in that line is counted with its others.
    expect(`${found.lines.join('\n')}${found.membership.replace(NAMES_ARE_DATA, '')}`.length).toBeLessThanOrEqual(most);
    const line = found.lines.find((text) => text.includes('"name":"Fernlight Studio"')) ?? '';
    const facts = line.split(' facts ')[1] ?? '';
    if (line) expect(line.includes('(about "Fernlight Studio")')).toBe(facts.includes('Faculty of Arts'));
    seen.add(`${facts.split('"fact":').length - 1}`);
  }
  expect([...seen].sort()).toEqual(['0', '1', '2', '3']);
}, 120_000);
