import { afterEach, expect, test } from 'bun:test';
import { ChatStore } from '../src/chat/store';
import { type ChatScope, observedChat } from '../src/chat/types';
import type { ErasePlan } from '../src/data/erase-types';
import { ModelCatalog } from '../src/model-catalog/service';
import { NOTHING_RULE } from '../src/profile/lens';
import { chatRoutes } from '../src/server/chat-routes';
import { dispatch } from '../src/server/router';
import { UsageStore } from '../src/usage/service';
import { fakeStudio, MODEL, openWith } from './fake-lm-studio';
import { temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** Someone invented with three organizations, a project for two of them and one of their own. */
function workspace(method = 'classic') {
  const fake = fakeStudio({ loaded: 32_768 });
  const app = openWith(fake.fetcher, cleanup);
  app.store.setSetting('retrieval.method', method);
  const { organizations } = app.mind.profiles;
  const studio = organizations.create({ name: 'Fernlight Studio', other_names: 'Fernlight' });
  const trust = organizations.create({ name: 'Quỹ Cánh Diều', other_names: 'Kite Trust' });
  const projects = app.store.createCollection({ name: 'Projects', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'client', label: 'Client', type: 'text' }, { key: 'goal', label: 'Goal', type: 'text' }] });
  const [museum, lamps, kites] = app.store.createRecords(projects.id, [{ title: 'Museum exhibition', client: 'Fernlight Studio', goal: 'Paper lamps' }, { title: 'Desk lamp', client: 'Fernlight Studio' },
    { title: 'Kite day', client: 'Kite Trust' }, { title: 'Balcony garden' }], 'user').map(({ id }) => id) as [string, string, string];
  const prices = temporaryHome();
  cleanup.push(prices.cleanup);
  const chats = new ChatStore(app.store, new UsageStore(app.store.db, new ModelCatalog(prices.home)));
  const post = (path: string, body: unknown) => new Request(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const ask = async (question: string, scope: ChatScope = { kind: 'all' }) => {
    const { id } = chats.create({ scope });
    const response = await dispatch(chatRoutes(chats, app.generation), post(`/api/chat/${id}/send`, { question, provider: 'lmstudio', model: MODEL, thinking: 'standard', observed: observedChat(chats.detail(id)) })) as Response;
    expect(await response.text()).toContain('"type":"done"');
    return { id, sent: JSON.stringify(fake.state.chats.at(-1)!.messages) };
  };
  /** What the answer shows, read again from the database, as titles. */
  const shown = (id: string) => {
    const { leftOut } = chats.turns(id)[0]!;
    return leftOut && { organizations: leftOut.organizations.map(({ title }) => title), records: leftOut.records.map(({ title }) => title) };
  };
  const stored = () => JSON.stringify(app.db.query('SELECT activity FROM chat_turns').all());
  const erase = async (id: string) => {
    const plan = await dispatch(app.routes, new Request(`http://localhost/api/records/${id}/erase`)) as ErasePlan;
    await dispatch(app.routes, post(`/api/records/${id}/erase`, { token: plan.token, confirm: true }));
    return plan;
  };
  const send = (path: string, body: unknown) => dispatch(app.routes, post(path, body));
  return { app, send, ask, shown, stored, erase, studio: studio.id, trust: trust.id, projects: projects.id, museum, lamps, kites };
}

for (const method of ['classic', 'hybrid']) test(`${method}: an answer keeps whose records its question left out, and the closest of them, and the model is not told`, async () => {
  const { app, ask, shown, stored, studio, projects, museum } = workspace(method);
  const { id, sent } = await ask('What is the budget of the museum exhibition at Kite Trust?');
  expect(shown(id)).toEqual({ organizations: ['Fernlight Studio'], records: ['Museum exhibition'] });
  expect(sent).toContain('Kite day');
  // It ends with what to do when the records that are left hold no answer.
  expect(sent.split(NOTHING_RULE)[1]).toMatch(/^"\}\]$/);
  expect(sent).not.toMatch(/Fernlight|Museum exhibition|Paper lamps|[Ll]eft out/);
  // Only ids are kept with the answer, so a new name shows, and a name is nowhere else.
  expect(stored()).toContain(studio);
  expect(stored()).not.toMatch(/Fernlight|Museum/);
  app.store.updateRecord(museum, { title: 'Lamp museum' });
  expect(shown(id)!.records).toEqual(['Lamp museum']);
  // Nothing is closest when no word of the question is in them, and the name of the organization asked about is no such word.
  app.store.createRecords(projects, [{ title: 'Kite lamp', client: 'Fernlight Studio' }], 'user');
  expect(shown((await ask('What is new at Kite Trust?')).id)).toEqual({ organizations: ['Fernlight Studio'], records: [] });
});

test('the last line is the same for a question and for a text to write, and says that a text is always written', async () => {
  const { ask } = workspace();
  for (const asked of ['Who pays for Kite Trust?', 'Write a thank-you note to Kite Trust.']) {
    const { sent } = await ask(asked);
    expect(sent).toContain(`Question: ${asked}\\n`);
    expect(sent).toEndWith(`\\nIf the records hold nothing about what the question asks, say so in one sentence and end there, without describing other records. If you are asked to write something, such as a note, an email or a message, always write it. The records do not have to mention it."}]`);
  }
});

test('nothing is said when nothing was left out', async () => {
  const { app, ask, shown, erase, projects, trust, studio, museum, lamps } = workspace();
  for (const question of ['Which projects are there?', 'What do Kite Trust and Fernlight Studio plan?']) {
    const { id, sent } = await ask(question);
    expect(shown(id)).toBeUndefined();
    expect(sent).not.toContain(NOTHING_RULE);
  }
  // What the person picked is all read, whatever the question names.
  for (const scope of [{ kind: 'collections', ids: [projects] }, { kind: 'records', ids: [museum] }] as const) {
    const { id, sent } = await ask('What does Kite Trust plan?', { ...scope, ids: [...scope.ids] });
    expect(sent).toContain('Museum exhibition');
    expect(shown(id)).toBeUndefined();
  }
  // With no other organization there is nobody to name.
  for (const id of [museum, lamps, studio]) await erase(id);
  expect(app.mind.profiles.organizations.state().organizations.map(({ id }) => id)).toEqual([trust]);
  expect(shown((await ask('What does Kite Trust plan?')).id)).toBeUndefined();
});

for (const method of ['classic', 'hybrid']) test(`${method}: what Lumen remembers about an organization the question leaves out is not sent`, async () => {
  const { app, send, ask, studio, trust } = workspace(method);
  const { organizations } = app.mind.profiles;
  organizations.save(studio, { ...app.store.getRecord(studio).data, goals: 'Sell forty lamps', focus: 'The lamp fair' });
  organizations.save(trust, { ...app.store.getRecord(trust).data, goals: 'Teach kites' });
  organizations.choose({ primary: studio });
  app.store.setSetting('mind.recall', 'true');
  for (const body of ['The kite goals of Fernlight are painted on paper.', 'The kite goals of Kite Trust are flown in May.', 'My own kite goals are red.']) {
    const { revision } = await dispatch(app.routes, new Request('http://localhost/api/studio')) as { revision: string };
    await send('/api/studio/entries', { kind: 'memory', title: 'Kite goals', body, revision });
  }
  const { sent } = await ask('What are the kite goals of Kite Trust?');
  for (const text of ['Teach kites', 'flown in May', 'My own kite goals']) expect(sent).toContain(text);
  expect(sent).not.toMatch(/forty lamps|lamp fair|painted on paper/);
  // An open question gets all of it.
  const open = (await ask('What are the kite goals?')).sent;
  for (const text of ['forty lamps', 'painted on paper', 'flown in May']) expect(open).toContain(text);
});

for (const method of ['classic', 'hybrid']) test(`${method}: a record of another organization is read when it names the one asked about, and marked with its own`, async () => {
  const { app, ask, shown, projects } = workspace(method);
  app.store.createRecords(projects, [{ title: 'Spring tents', client: 'Fernlight Studio', goal: 'Kite Trust gets the blue tent on Friday.' }, { title: 'Lamps for Kite Trust', client: 'Fernlight Studio', goal: 'Paid in full' }], 'user');
  const { id, sent } = await ask('When does Kite Trust get the blue tent, and are the lamps paid?');
  expect(sent).toMatch(/\(about \\"Fernlight Studio\\"\)[^\n]*?blue tent on Friday/);
  expect(sent).toContain('Paid in full');
  expect(sent).not.toMatch(/Paper lamps|Desk lamp/);
  expect(shown(id)!.records).not.toContain('Spring tents');
});

for (const method of ['classic', 'hybrid']) test(`${method}: a link field does not give the title of a record that was left out`, async () => {
  const { app, ask, shown, projects, museum, kites } = workspace(method);
  const visits = app.store.createCollection({ name: 'Visits', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'client', label: 'Client', type: 'text' }, { key: 'project', label: 'Project', type: 'relation', target: projects }] }).id;
  app.store.createRecords(visits, [{ title: 'Hill visit', client: 'Kite Trust', project: museum }, { title: 'Beach visit', client: 'Kite Trust', project: kites }], 'user');
  const { id, sent } = await ask('What happened on the hill visit and the beach visit for Kite Trust?');
  expect(sent).toContain('Hill visit');
  expect(sent).toMatch(/\\"project\\":\\"Kite day/);
  expect(sent).not.toContain('Museum exhibition');
  expect(shown(id)!.organizations).toEqual(['Fernlight Studio']);
});

test('a question about chosen records names no organization that is not in them', async () => {
  const { app, send, ask, studio, projects, museum } = workspace();
  const [linked] = app.store.createRecords(projects, [{ title: 'Balcony', goal: 'Herbs' }], 'user').map(({ id }) => id) as [string];
  await send('/api/relationships', { sourceId: linked, targetId: studio, label: '' });
  const { sent } = await ask('What is this?', { kind: 'records', ids: [linked] });
  expect(sent).toContain('Herbs');
  expect(sent).not.toContain('Fernlight');
  // Its name stands in this one, so it needs no mark. In the other question the organization was chosen too.
  const said = (await ask('What is this?', { kind: 'records', ids: [museum] })).sent;
  expect(said).toContain('Fernlight Studio');
  expect(said).not.toContain('(about ');
  expect((await ask('What is this?', { kind: 'records', ids: [linked, studio] })).sent.split('(about \\"Fernlight Studio\\")')).toHaveLength(2);
});

test('the closest records are found whichever way a name is typed, and a short name inside a word is no name', async () => {
  const { app, ask, shown, projects } = workspace();
  app.mind.profiles.organizations.create({ name: 'Art' });
  app.store.createRecords(projects, [{ title: 'Party lights', client: 'Fernlight Studio' }], 'user');
  expect(shown((await ask('Who brings party lights to Art?')).id)!.records).toEqual(['Party lights']);
  expect(shown((await ask('Quỹ Cánh Diều có đèn party không?'.normalize('NFD'))).id)!.records).toEqual(['Party lights']);
});

test('two organizations left out are both named', async () => {
  const { app, ask, shown, erase, studio } = workspace();
  const third = app.mind.profiles.organizations.create({ name: 'Harbour Choir' });
  const { data } = app.store.getRecord(third.id);
  const { id } = await ask('Does Kite Trust plan a museum exhibition?');
  expect(shown(id)!.organizations.sort()).toEqual(['Fernlight Studio', 'Harbour Choir']);
  expect(shown(id)!.records).toEqual(['Museum exhibition']);
  app.store.deleteRecord(third.id);
  expect(shown(id)!.organizations).toEqual(['Fernlight Studio']);
  app.store.restoreRecord(third.id, data);
  expect(shown(id)!.organizations).toHaveLength(2);
  // Without the one it belongs to, a record would stand under the other.
  app.store.deleteRecord(studio);
  expect(shown(id)).toEqual({ organizations: ['Harbour Choir'], records: [] });
  await erase(studio);
  expect(shown(id)).toEqual({ organizations: ['Harbour Choir'], records: [] });
});

test('what is deleted for good leaves saved answers too, and the rest of the answer stays', async () => {
  const { app, ask, shown, stored, erase, projects, studio, museum, lamps } = workspace();
  const { id } = await ask('Did Kite Trust ask for a lamp, or for a museum?');
  expect(shown(id)!.records.sort()).toEqual(['Desk lamp', 'Museum exhibition']);
  const steps = () => (JSON.parse((app.db.query('SELECT activity FROM chat_turns').get() as { activity: string }).activity) as { steps: unknown[] }).steps;
  const before = steps();
  // The answer says nothing about the record, so its chat is not offered for deletion.
  expect((await erase(museum)).chats).toEqual([]);
  const [word] = app.store.createRecords(projects, [{ title: 'Organizations' }], 'user').map((record) => record.id) as [string];
  expect((await erase(word)).chats).toEqual([]);
  expect(shown(id)).toEqual({ organizations: ['Fernlight Studio'], records: ['Desk lamp'] });
  expect(stored()).not.toContain(museum);
  await erase(studio);
  expect(shown(id)).toBeUndefined();
  for (const gone of [studio, museum, lamps, 'leftOut']) expect(stored()).not.toContain(gone);
  expect(steps()).toEqual(before);
});

test('a damaged note keeps no chat from opening and no record from being deleted for good', async () => {
  const { app, ask, shown, stored, erase, museum } = workspace();
  const { id } = await ask('Does Kite Trust plan a museum exhibition?');
  for (const leftOut of [{ id: museum }, { organizations: museum, records: null }]) {
    app.db.query('UPDATE chat_turns SET activity = ?').run(JSON.stringify({ mode: 'standard', steps: [], leftOut }));
    expect(shown(id)).toBeUndefined();
  }
  await erase(museum);
  expect(stored()).not.toContain(museum);
});
