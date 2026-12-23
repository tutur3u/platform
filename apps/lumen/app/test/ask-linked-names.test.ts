import { afterEach, expect, test } from 'bun:test';
import { ChatStore } from '../src/chat/store';
import { observedChat } from '../src/chat/types';
import { ModelCatalog } from '../src/model-catalog/service';
import { UsageStore } from '../src/usage/service';
import { fakeStudio, MODEL, openWith } from './fake-lm-studio';
import { temporaryHome } from './helpers';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

function workspace(method = 'classic') {
  const fake = fakeStudio({ loaded: 32_768 });
  const app = openWith(fake.fetcher, cleanup);
  app.store.setSetting('retrieval.method', method);
  const text = (key: string) => ({ key, label: key, type: 'text' as const });
  const link = (key: string, target: string) => ({ key, label: key, type: 'relation' as const, target });
  const firms = app.store.createCollection({ name: 'Firms', fields: [text('name')] });
  const people = app.store.createCollection({ name: 'People', fields: [text('name'), link('firm', firms.id)] });
  const projects = app.store.createCollection({ name: 'Projects', fields: [text('name'), text('state'), link('lead', people.id), link('team', people.id)] });
  const [firm] = app.store.createRecords(firms.id, [{ name: 'Harbour Works' }]);
  const [lan, oskar, gone] = app.store.createRecords(people.id, [{ name: 'Lan Phạm', firm: firm!.id }, { name: 'Oskar Lind' }, { name: 'Ida Gone' }]);
  const [kiln, shed] = app.store.createRecords(projects.id, [
    { name: 'Kiln rebuild', state: 'The kiln waits for bricks', lead: lan!.id, team: [lan!.id, gone!.id, oskar!.id].join(',') },
    { name: 'Shed roof', state: 'The roof is done', lead: gone!.id },
  ]);
  app.store.deleteRecord(gone!.id);
  const ask = async (more: object = {}) => {
    await app.generation.ask({ provider: 'lmstudio', model: MODEL, question: 'Who leads the kiln rebuild?', ...more });
    const messages = fake.state.chats.at(-1)!.messages as { content: string }[];
    return messages.map(({ content }) => content).join('\n');
  };
  const line = (prompt: string, holds: string) => prompt.split('\n').find((item) => /^\[\d+\]/.test(item) && item.includes(holds))!;
  return { app, ask, line, firm: firm!, lan: lan!, oskar: oskar!, gone: gone!, kiln: kiln!, shed: shed!, projects, people };
}

for (const method of ['classic', 'lexical', 'outline', 'hybrid']) {
  test(`${method}: a linked field gives the names of the linked records, without a deleted one`, async () => {
    const { ask, line, lan, oskar, gone } = workspace(method);
    const prompt = await ask();
    const project = line(prompt, 'The kiln waits');
    expect(project).toContain('"lead":"Lan Phạm"');
    expect(project).toContain('"team":"Lan Phạm, Oskar Lind"');
    for (const { id } of [lan, oskar, gone]) expect(prompt).not.toContain(id);
    expect(prompt).not.toContain('Ida Gone');
  });
}

test('chosen records alone: a record that was not chosen is not named, and its field is left out', async () => {
  const { ask, kiln, shed, lan, oskar } = workspace();
  const prompt = await ask({ recordIds: [kiln.id, shed.id], expandLinks: false });
  expect(prompt).toContain('Kiln rebuild');
  for (const hidden of ['Lan Phạm', 'Oskar Lind', lan.id, oskar.id, '"lead"', '"team"']) expect(prompt).not.toContain(hidden);
});

test('chosen records alone: the ones that were chosen are named, and a field with one that was not is left out whole', async () => {
  const { ask, line, kiln, lan } = workspace();
  const project = line(await ask({ recordIds: [kiln.id, lan.id], expandLinks: false }), 'Kiln rebuild');
  expect(project).toContain('"lead":"Lan Phạm"');
  expect(project).not.toContain('"team"');
});

test('a chat about chosen records does not name others either', async () => {
  const { app, ask, kiln } = workspace();
  const temp = temporaryHome();
  cleanup.push(temp.cleanup);
  const chats = new ChatStore(app.store, new UsageStore(app.db, new ModelCatalog(temp.home)));
  const thread = chats.create({ scope: { kind: 'records', ids: [kiln.id] } });
  const prompt = await ask({ threadId: thread.id, observed: observedChat(chats.detail(thread.id)) });
  expect(prompt).toContain('Kiln rebuild');
  expect(prompt).not.toContain('Lan Phạm');
  expect(prompt).not.toContain('"lead"');
});

test('a record that came along over a link does not name records one more link away', async () => {
  const { ask, line, kiln, firm } = workspace();
  const prompt = await ask({ recordIds: [kiln.id], expandLinks: true });
  // Linked records come in no fixed order.
  expect(line(prompt, '"name":"Lan Phạm"')).toContain('linked from [1]');
  expect(prompt).not.toContain('Harbour Works');
  expect(prompt).not.toContain(firm.id);
});
