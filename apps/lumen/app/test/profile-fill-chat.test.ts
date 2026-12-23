import { afterEach, expect, test } from 'bun:test';
import { dispatch } from '../src/server/router';
import { fakeStudio, MODEL, openWith } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** Someone invented with two organizations, work for each, work for both and work of their own. */
function workspace(method = 'classic') {
  const fake = fakeStudio({ loaded: 32_768 });
  const app = openWith(fake.fetcher, cleanup);
  app.store.setSetting('retrieval.method', method);
  const { organizations } = app.mind.profiles;
  const studio = organizations.create({ name: 'Fernlight Studio' });
  const trust = organizations.create({ name: 'Quỹ Cánh Diều', other_names: 'Kite Trust' });
  const projects = app.store.createCollection({ name: 'Projects', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'client', label: 'Client', type: 'text' }, { key: 'due', label: 'Due', type: 'date' }] });
  app.store.createRecords(projects.id, [{ title: 'Lamp fair plan', client: 'Fernlight Studio', due: '2020-01-02' }, { title: 'Kite day plan', client: 'Kite Trust', due: '2020-01-03' }, { title: 'Dentist plan', due: '2020-01-04' }], 'user');
  const ask = async (question: string, extra = {}) => {
    await app.generation.ask({ provider: 'lmstudio', model: MODEL, question, locale: 'en', ...extra });
    const { messages } = fake.state.chats.at(-1)!;
    return { prompt: messages.at(-1).content.split('\nQuestion: ')[0] as string };
  };
  return { app, ask, studio, trust, projects };
}

for (const method of ['classic', 'hybrid']) test(`${method}: an open question covers every organization, and a record that does not say whose it is gets a mark`, async () => {
  const { app, ask, trust, studio } = workspace(method);
  const [lamp, kite] = app.store.createRecords('default-notes', [{ title: 'Lamp stock plan', body: 'Twelve boxes.' }, { title: 'Kite stock plan', body: 'Nine rolls.' }], 'user');
  const said = await ask('What should I plan this week?');
  expect(said.prompt).not.toContain('A record marked "about" an organization');
  expect(said.prompt).toContain('Kite stock plan');
  expect(said.prompt).not.toContain('(about ');
  for (const [source, target] of [[studio, lamp], [trust, kite]]) await dispatch(app.routes, new Request('http://localhost/api/relationships', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sourceId: source!.id, targetId: target!.id, label: 'about' }) }));
  const { prompt } = await ask('What should I plan this week?');
  expect(prompt).toContain('A record marked "about" an organization');
  expect(prompt).toMatch(/\(about "Fernlight Studio"\)[^\n]*Lamp stock plan/);
  expect(prompt).toMatch(/\(about "Quỹ Cánh Diều"\)[^\n]*Kite stock plan/);
  // These say it themselves, one of them by another name, also in the list of dates that points to them.
  expect(prompt).toMatch(/\n\[\d+\] \(collection "Projects"\)(?! \(about)[^\n]*Kite Trust/);
  expect(prompt).toMatch(/"Kite day plan" \("Projects"\): due /);
  expect(prompt).toMatch(/"Dentist plan" \("Projects"\): due /);
  expect(prompt).not.toMatch(/"Fernlight Studio" \("Organizations"\)/);
  app.mind.profiles.organizations.choose({ project: trust.id });
  const here = (await ask('What should I plan this week?')).prompt;
  expect(here.indexOf('Kite day plan')).toBeLessThan(here.indexOf('Lamp fair plan'));
});

for (const method of ['classic', 'hybrid']) test(`${method}: a question that names one organization leaves the others out, and what was picked is all read`, async () => {
  const { ask, projects } = workspace(method);
  const { prompt } = await ask('What is the plan of Kite Trust?');
  expect(prompt).toContain('Kite day plan');
  expect(prompt).toContain('Dentist plan');
  expect(prompt).not.toMatch(/Lamp fair plan|Fernlight|2020-01-02/);
  const picked = await ask('What is the plan of Kite Trust?', { collectionIds: [projects.id] });
  expect(picked.prompt).toContain('Lamp fair plan');
});

test('a record of the organization named does not bring in a linked one of another', async () => {
  const { app, ask, projects } = workspace();
  const text = (key: string) => ({ key, label: key, type: 'text' as const });
  const visits = app.store.createCollection({ name: 'Visits', fields: [text('title'), text('client'), text('notes'), { key: 'plan', label: 'plan', type: 'relation', target: projects.id }] });
  const [lamp] = app.store.createRecords(projects.id, [{ title: 'Lantern walk', client: 'Fernlight Studio', due: '2020-01-05' }], 'user');
  app.store.createRecords(visits.id, [{ title: 'Hill visit', client: 'Kite Trust', notes: 'Wind from the east', plan: lamp!.id }], 'user');
  const { prompt } = await ask('What happened on the hill visit for Kite Trust?');
  expect(prompt).toContain('Wind from the east');
  expect(prompt).not.toMatch(/Fernlight Studio|2020-01-05/);
  expect((await ask('What happened on the hill visit?')).prompt).toContain('"client":"Fernlight Studio"');
});

test('the latest record of a dataset is the latest of the organization the question names', async () => {
  const { app, ask } = workspace();
  const decisions = app.store.createCollection({ name: 'Decisions', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'for', label: 'For', type: 'text' }, { key: 'day', label: 'Day', type: 'date' }] });
  app.store.createRecords(decisions.id, [{ title: 'Rent the hill', for: 'Kite Trust', day: '2020-01-01' }, { title: 'Buy brass', for: 'Fernlight Studio', day: '2020-02-01' }], 'user');
  const latest = (prompt: string) => prompt.split('Latest dated record of each dataset:\n')[1]!.split('\n')[0]!;
  expect(latest((await ask('What should I plan this week?')).prompt)).toContain('"Buy brass"');
  expect(latest((await ask('What is new at Kite Trust?')).prompt)).toContain('"Rent the hill" ("Decisions"): ');
});

test('without organizations nothing is marked and no rule is added', async () => {
  const fake = fakeStudio({ loaded: 32_768 });
  const app = openWith(fake.fetcher, cleanup);
  app.store.createRecords('default-notes', [{ title: 'Kite day plan' }], 'user');
  await app.generation.ask({ provider: 'lmstudio', model: MODEL, question: 'Kite day?', locale: 'en' });
  expect(JSON.stringify(fake.state.chats.at(-1)!.messages)).not.toMatch(/\(about |marked \\"about/);
});
