import { afterEach, expect, test } from 'bun:test';
import type { TextInput } from '../src/generate/types';
import { recordsPrompt } from '../src/llm/prompts';
import { fakeStudio, MODEL, openWith } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** Wednesday, at noon where the test runs. */
const at = (day: string) => new Date(`${day}T12:00:00`).getTime();
const TODAY = '2026-12-23';

function workspace(loaded = 32_768) {
  const fake = fakeStudio({ loaded });
  const app = openWith(fake.fetcher, cleanup);
  app.generation.now = () => at(TODAY);
  const save = (collection: string, data: Record<string, string>, added: string, changed = added, actor: 'user' | 'import' = 'user') => {
    const [record] = app.store.createRecords(collection, [data], actor);
    app.db.query('UPDATE records SET created_at = ?, updated_at = ? WHERE id = ?').run(at(added), at(changed), record!.id);
    return record!;
  };
  const ask = async (question: string, extra: { locale?: string; history?: TextInput['messages'] } = {}) => {
    await app.generation.ask({ provider: 'lmstudio', model: MODEL, question, ...extra });
    return fake.state.chats.at(-1)!.messages as { role: string; content: string }[];
  };
  return { app, save, ask };
}

test('every question carries the day, the weekday, the week and the time zone, in both languages', async () => {
  const { save, ask } = workspace();
  save('default-notes', { title: 'Lamp', body: 'A brass lamp.' }, '2026-12-20');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  expect((await ask('What colour is the lamp?')).at(-1)!.content)
    .toContain(`Today is Wednesday, 2026-12-23, time zone ${zone}. This week is 2026-12-21 to 2026-12-27.\nCounted by Lumen: 1 records in total. All of them are shown above.\n\nQuestion: What colour is the lamp?`);
  expect((await ask('Đèn màu gì?', { locale: 'vi' })).at(-1)!.content).toContain('Today is Wednesday (Thứ Tư), 2026-12-23,');
});

test('the day comes last, so instructions, earlier turns and records stay the same the next day', async () => {
  const { app, save, ask } = workspace();
  save('default-notes', { title: 'Lamp', body: 'A brass lamp.' }, '2026-12-01');
  const history: TextInput['messages'] = [{ role: 'user', content: 'Hello' }, { role: 'assistant', content: 'Hello.' }];
  const before = await ask('What colour is the lamp?', { history });
  app.generation.now = () => at('2026-12-24');
  const after = await ask('What colour is the lamp?', { history });
  expect(after.slice(0, -1)).toEqual(before.slice(0, -1));
  const [one, two] = [before.at(-1)!.content, after.at(-1)!.content];
  expect(one).not.toBe(two);
  expect(two.slice(0, two.indexOf('Today is'))).toBe(one.slice(0, one.indexOf('Today is')));
  expect(one.indexOf('Today is')).toBeGreaterThan(one.indexOf('brass'));
});

test('a record says when it was added, and when it was changed if that was another day', async () => {
  const { save, ask } = workspace();
  save('default-notes', { title: 'Weekly note', body: 'This week: paint the fence.' }, '2026-01-12', '2026-12-18');
  save('default-notes', { title: 'Fence prices', body: 'Pine is cheapest.' }, '2026-12-20', '2026-12-20', 'import');
  save('default-tasks', { title: 'Order fence paint', due_date: '2026-12-24' }, '2026-12-20');
  const text = (await ask('What about the fence this week?')).at(-1)!.content;
  expect(text).toMatch(/\(added 2026-01-12, changed 2026-12-18\) \{"title":"Weekly note"/);
  expect(text).toMatch(/\(imported 2026-12-20\) \{"title":"Fence prices"/);
  expect(text).toMatch(/\(added 2026-12-20\) \{"title":"Order fence paint".*"due_date":"2026-12-24"/);
});

test('an excerpt names the date fields it may have lost, and that the work is finished', async () => {
  const { app, save, ask } = workspace();
  app.store.setSetting('retrieval.method', 'hybrid');
  save('default-tasks', { title: 'Order fence paint', details: 'Ask for the fence colour chart.', due_date: '2026-12-24', status: 'todo' }, '2026-12-20');
  save('default-tasks', { title: 'Wash the fence', details: 'Use the soft brush on the fence.', due_date: '2026-12-10', status: 'done' }, '2026-12-01');
  const text = (await ask('Which fence work is open?')).at(-1)!.content;
  expect(text).toMatch(/\("Due date" 2026-12-24, added 2026-12-20\) \{"title":"Order fence paint"/);
  expect(text).toMatch(/\("Due date" 2026-12-10, finished, added 2026-12-01\) \{"title":"Wash the fence"/);
});

test('a small window still holds the day and the question', async () => {
  const { app, ask } = workspace(8_192);
  app.store.createRecords('default-notes', Array.from({ length: 150 }, (_, n) => ({ title: `Log ${n}`, body: `Fence log ${n}. ${'Checked posts and paint. '.repeat(20)}` })), 'import');
  const messages = await ask('What about the fence this week?');
  expect(messages.at(-1)!.content).toContain('Today is Wednesday, 2026-12-23');
  // About four characters of English for each token, with room left for the reply.
  expect(messages.map((message) => message.content).join('').length / 3.8).toBeLessThan(8_192 - 2_048);
});

test('a request for new records knows the day too', () => {
  expect(recordsPrompt({ collectionName: 'Tasks', count: 2, instruction: 'Tasks for next week', today: 'Today is Wednesday, 2026-12-23.' }))
    .toBe('Collection: Tasks\nNumber of records: 2\nToday is Wednesday, 2026-12-23.\nRequest: Tasks for next week');
});
