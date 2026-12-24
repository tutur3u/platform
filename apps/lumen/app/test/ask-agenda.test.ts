import { afterEach, expect, test } from 'bun:test';
import { trackActivity } from '../src/chat/activity';
import { askRecords } from '../src/generate/ask-context';
import { daysOf, offerOrder } from '../src/generate/ask-order';
import { estimateTokens } from '../src/local-ai/context-room';
import { at, CASES, judgeNow, openWorld, TODAY } from './eval/now';
import { evaluateNow } from './eval/now-run';
import { holds } from './eval/judge';
import { chunk, fakeStudio, MODEL, openWith, sse } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const INTRO = 'Found by date, not by the words of the question.';

function workspace(lang: 'en' | 'vi' = 'en', world: 'busy' | 'old' = 'busy', loaded = 32_768) {
  const fake = fakeStudio({ loaded });
  const app = openWith(fake.fetcher, cleanup);
  const records = openWorld(app, lang, world);
  const ask = async (question: string, extra = {}) => {
    const reply = await app.generation.ask({ provider: 'lmstudio', model: MODEL, question, locale: lang, ...extra });
    return { reply, prompt: fake.state.chats.at(-1)!.messages.at(-1).content as string };
  };
  return { app, records, ask, fake };
}
/** The part found by date, up to the line with the day. */
const agendaOf = (prompt: string) => prompt.includes(INTRO) ? prompt.slice(prompt.indexOf(INTRO), prompt.indexOf('\n\nToday is')) : '';

test('there are 24 cases, half in each language, six of them not about time', () => {
  expect(CASES).toHaveLength(24);
  expect(CASES.filter(({ lang }) => lang === 'vi')).toHaveLength(12);
  expect(CASES.filter(({ kind }) => kind === 'plain')).toHaveLength(6);
});

for (const method of ['classic', 'hybrid']) for (const loaded of [8_192, 32_768]) {
  test(`${method} with ${loaded} tokens sends what each case needs, and marks old records as old`, async () => {
    const answers = await evaluateNow({ model: MODEL, method, localFetch: fakeStudio({ loaded }).fetcher });
    expect(answers.filter(({ error, sent }) => error || !sent).map(({ id, error, prompt }) => ({ id, error, prompt }))).toEqual([]);
    for (const { id, kind, lang, prompt } of answers) {
      expect(prompt).toContain(`Today is Wednesday, 23 December 2026${lang === 'vi' ? ' (Thứ Tư, ngày 23 tháng 12, 2026)' : ''}, time zone`);
      expect([id, /The newest dated record above is from (?:Monday, 12 January 2026, 345|Friday, 9 January 2026, 348|Thứ Hai, ngày 12 tháng 1, 2026, 345|Thứ Sáu, ngày 9 tháng 1, 2026, 348) days ago\./.test(prompt)]).toEqual([id, kind === 'old']);
      expect(estimateTokens(prompt)).toBeLessThan(loaded - loaded / 4);
    }
  });
}

test('the agenda names late, close, running and latest work, and leaves out what is finished', async () => {
  const { prompt } = await workspace().ask('What should I focus on this week?');
  const agenda = agendaOf(prompt);
  expect(agenda).toMatch(/Overdue:\n\[\d+\] "Renew the water permit" \("Tasks"\): due Friday, 18 December 2026, 5 days ago, high priority\n\[\d+\] "Pay the hedge trimmer"/);
  expect(agenda).toMatch(/Today and the rest of this week:\n(?=[\s\S]*"Visit from the soil inspector" \("Events"\): Thursday, 24 December 2026, tomorrow)/);
  expect(agenda).toMatch(/After that:\n\[\d+\] "Pruning course in Millbeck" \("Events"\): Monday, 18 January 2027, in 26 days, until Tuesday, 19 January 2027\n\[\d+\] "Count the apple crates"/);
  expect(agenda).toMatch(/Going on now:\n\[\d+\] "Rain tank" \("Projects"\): Monday, 2 November 2026 to Friday, 26 February 2027/);
  expect(agenda).toMatch(/Latest dated record of each dataset:\n\[\d+\] "Buy the steel tank, not the plastic one" \("Decisions"\): Thursday, 17 December 2026, 6 days ago/);
  for (const title of ['Repaint the greenhouse door', 'Farm shop', 'Harvest supper']) expect(agenda).not.toContain(title);
  expect(agendaOf((await workspace('vi').ask('Mật ong')).prompt)).toMatch(/Going on now:\n\[\d+\] "Bể nước mưa"/);
});

test('the day a file was changed is not a plan, but still says what is new and how old a note is', async () => {
  for (const method of ['classic', 'hybrid']) {
    const { app, ask } = workspace();
    app.store.setSetting('retrieval.method', method);
    const before = agendaOf((await ask('What are my plans for the next days?')).prompt);
    // Reading a first text makes the library. The others are files changed today, last week and long ago.
    app.mind.sources.text('Ferry minutes', 'The ferry crew talked about the ropes.', 'test');
    const [first] = app.store.listRecords('mind-library').records;
    app.store.updateRecord(first!.id, { ...first!.data, modified: TODAY });
    const files = ['Kiln notes', 'Loom notes', 'Dye notes', 'Raft notes', 'Sail notes'].map((title) => ({ title, text: `${title} about the ropes.`, modified: TODAY }));
    app.store.createRecords('mind-library', [...files, { title: 'Tide notes', text: 'Ropes at low tide.', modified: '2026-12-16' }, { title: 'Moss notes', text: 'Ropes in the moss.', modified: '2025-02-03' }], 'import');
    const agenda = agendaOf((await ask('What are my plans for the next days?')).prompt);
    // The tasks, events and projects are those of before, line by line. Only the newest file is added, as what it is.
    const lines = (text: string) => text.split('\n').map((line) => line.replace(/^\[\d+\] /, ''));
    const added = lines(agenda).filter((line) => !lines(before).includes(line));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatch(/^"(?:Ferry minutes|\w+ notes)" \("Library"\): file changed Wednesday, 23 December 2026, today$/);
    expect(lines(before).filter((line) => !lines(agenda).includes(line))).toEqual([]);
    expect(agenda.indexOf('"Library"')).toBeGreaterThan(agenda.indexOf('Latest dated record of each dataset:'));
    expect(before).toContain('"Visit from the soil inspector" ("Events"): Thursday, 24 December 2026, tomorrow');
    // The age of a note and the order of notes still come from that day.
    const notes = app.store.listRecords('mind-library').records.filter(({ data }) => ['Kiln notes', 'Tide notes', 'Moss notes'].includes(String(data.title)));
    expect(offerOrder(app.store, notes, at(TODAY)).map(({ data }) => data.title)).toEqual(['Kiln notes', 'Tide notes', 'Moss notes']);
    expect(daysOf(app.store, notes, TODAY).get(notes.find(({ data }) => data.title === 'Moss notes')!.id)).toBe('2025-02-03');
  }
});

test('a date the person added to the library is still a plan', async () => {
  const { app, ask } = workspace();
  app.mind.sources.text('Ferry minutes', 'The ferry crew talked about the ropes.', 'test');
  const library = app.store.getCollection('mind-library');
  app.store.updateFields('mind-library', [...library.fields, { key: 'talk', label: 'Talk', type: 'date' }]);
  const [note] = app.store.listRecords('mind-library').records;
  app.store.updateRecord(note!.id, { ...note!.data, modified: TODAY, talk: '2026-12-28' });
  const agenda = agendaOf((await ask('What are my plans?')).prompt);
  expect(agenda).toContain('"Ferry minutes" ("Library"): Monday, 28 December 2026, in 5 days');
  // This week ends on Sunday the 27th, and the list says so itself.
  const next = agenda.indexOf('After this week, in the next 14 days:');
  expect(next).toBeGreaterThan(agenda.indexOf('Thursday, 24 December 2026, tomorrow'));
  expect(agenda.indexOf('"Ferry minutes"')).toBeGreaterThan(next);
});

test('a line of the agenda can be cited, with the number the record already has', async () => {
  const { app, ask, fake } = workspace();
  const { prompt } = await ask('Who is the soil inspector?');
  const number = /\[(\d+)\] "Visit from the soil inspector" \("Events"\): /.exec(prompt)![1]!;
  expect(prompt).toMatch(new RegExp(`\\[${number}\\] \\(collection "Events"\\).*"Visit from the soil inspector"`));
  // With no room for whole records beside it, the agenda gives the record a number of its own.
  app.store.setSetting('retrieval.method', 'hybrid');
  const only = (await ask('Pellworth Print honey labels')).prompt;
  const own = /\[(\d+)\] "Visit from the soil inspector" \("Events"\): /.exec(only)![1]!;
  const studio = fakeStudio({ loaded: 32_768, answer: () => sse(chunk({ role: 'assistant', content: `Tomorrow [${own}].` }), chunk({}, 'stop'), 'data: [DONE]\n\n') });
  fake.state.chats.length = 0;
  const second = openWith(studio.fetcher, cleanup);
  second.store.setSetting('retrieval.method', 'hybrid');
  openWorld(second, 'en', 'busy');
  const reply = await second.generation.ask({ provider: 'lmstudio', model: MODEL, question: 'Pellworth Print honey labels', locale: 'en' });
  expect(reply.sources.map(({ title }) => title)).toEqual(['Visit from the soil inspector']);
});

test('the agenda holds nothing from datasets or records outside the question', async () => {
  const { app, records, ask } = workspace();
  const fields = [{ key: 'title', label: 'Title', type: 'text' }, { key: 'due', label: 'Due', type: 'date' }];
  const secret = app.store.createCollection({ name: 'Private', fields });
  app.store.createRecords(secret.id, [{ title: 'Secret errand', due: '2026-12-24' }], 'user');
  expect(agendaOf((await ask('What is due?')).prompt)).toContain('Secret errand');
  for (const extra of [{ collectionIds: ['default-tasks', 'projects'] }, { collectionId: 'default-tasks' }]) {
    const { prompt } = await ask('What is due?', { ...extra, expandLinks: false });
    expect(agendaOf(prompt)).toContain('Renew the water permit');
    expect(prompt).not.toContain('Secret errand');
    expect(prompt).not.toContain('soil inspector');
  }
  const chosen = records.filter(({ data }) => data.title === 'Mend the gate latch' || data.title === 'Paint').map(({ id }) => id);
  const { prompt } = await ask('What is due?', { recordIds: chosen });
  expect(agendaOf(prompt)).toContain('Mend the gate latch');
  expect(prompt).not.toContain('Renew the water permit');
});

test('the profile stays out unless the person lets chats use it', async () => {
  const { app, ask } = workspace();
  app.mind.profiles.save('me', { name: 'Ottilie', goals: 'Open the cider press', focus: 'The rain tank' });
  expect(agendaOf((await ask('What should I focus on this week?')).prompt)).not.toContain('cider press');
  app.store.setSetting('mind.recall', 'true');
  expect((await ask('What should I focus on this week?')).prompt).toContain('Open the cider press');
});

test('a full workspace keeps the agenda short, and says how much there is', async () => {
  const { app, ask } = workspace('vi', 'busy', 8_192);
  app.store.createRecords('default-tasks', Array.from({ length: 300 }, (_, n) => ({ title: `Việc trễ hạn số ${n} ở khu vườn phía đông`, due_date: `2026-${String(n % 11 + 1).padStart(2, '0')}-10` })), 'import');
  const { prompt } = await ask('Việc nào đã quá hạn?');
  const agenda = agendaOf(prompt);
  expect(agenda).toContain('Overdue (Counted by Lumen: 302):');
  // What is important, then what was due last.
  expect(agenda).toMatch(/Overdue \(Counted by Lumen: 302\):\n\[\d+\] "Gia hạn giấy phép nước"/);
  expect(agenda.length).toBeLessThanOrEqual(2_000);
  expect(estimateTokens(agenda)).toBeLessThan(8_192 / 8);
});

test('a task that is deleted or moved out of the chat while a plan is written is not in the list any more', async () => {
  for (const change of ['deleted', 'moved'] as const) for (const question of ['Which tasks are due before 28 December?', 'What should I do next?']) {
    let between = () => {};
    const fake = fakeStudio({ loaded: 32_768, answer: () => { between(); between = () => {}; return sse(chunk({ role: 'assistant', content: 'Look at the tasks.' }), chunk({}, 'stop'), 'data: [DONE]\n\n'); } });
    const app = openWith(fake.fetcher, cleanup);
    openWorld(app, 'en', 'busy');
    const other = app.store.createCollection({ name: 'Private', fields: app.store.getCollection('default-tasks').fields });
    const [heron] = app.store.createRecords('default-tasks', [{ title: 'Heron errand', due_date: '2026-12-22', status: 'in_progress', done: false, priority: 'high' }], 'user');
    between = () => {
      if (change === 'deleted') app.store.deleteRecord(heron!.id);
      else app.store.db.query('UPDATE records SET collection_id = ? WHERE id = ?').run(other.id, heron!.id);
    };
    await app.generation.ask({ provider: 'lmstudio', model: MODEL, question, locale: 'en', collectionIds: ['default-tasks', 'projects'], expandLinks: false, trace: trackActivity('research', () => {}) });
    const [plan, answer] = fake.state.chats.map(({ messages }) => JSON.stringify(messages));
    expect(fake.state.chats).toHaveLength(2);
    expect(plan).toContain('Heron errand');
    expect([change, question, answer!.includes('Heron errand')]).toEqual([change, question, false]);
    // The instructions before the list speak of the line "Today is" too.
    const list = answer!.slice(answer!.indexOf(INTRO));
    expect(list.slice(0, list.indexOf('Today is'))).toContain('Renew the water permit');
  }
});

test('a question that is not about time still puts its own record first', async () => {
  const cost: string[] = [];
  for (const method of ['classic', 'hybrid']) for (const item of CASES.filter(({ kind }) => kind === 'plain')) {
    const { app, ask } = workspace(item.lang);
    app.store.setSetting('retrieval.method', method);
    const { prompt } = await ask(item.ask);
    const first = prompt.split('\n').slice(1, 4).join('\n');
    expect([item.id, method, item.needs.some((text) => holds(first, { text }))]).toEqual([item.id, method, true]);
    cost.push(`${item.id} ${method}: agenda ${estimateTokens(agendaOf(prompt))} of ${estimateTokens(prompt)} tokens`);
  }
  console.log(cost.join('\n'));
});

test('records are offered closest to today first, with each dataset in turn and unknown days last', () => {
  const { app, records } = workspace();
  const wanted = ['Weekly note 2026-01-12', 'Weekly note 2026-12-14', 'Honey labels', 'Send the seed order', 'Count the apple crates', 'Renew the water permit'];
  const chosen = askRecords(app.store, records.filter(({ data }) => wanted.includes(String(data.title))).map(({ id }) => id));
  expect(offerOrder(app.store, chosen, at(TODAY)).map(({ data }) => String(data.title))).toEqual([
    'Weekly note 2026-12-14', 'Send the seed order', 'Weekly note 2026-01-12', 'Renew the water permit', 'Honey labels', 'Count the apple crates']);
});

test('the judge wants the date of old records in the first sentence', () => {
  const old = CASES.find(({ id }) => id === 'en-08')!;
  expect(judgeNow(old, 'Your only plan is from 12 January 2026, so it may be out of date. It said to repaint the boathouse [1].')).toBe('correct');
  expect(judgeNow(old, 'Repaint the boathouse [1].\n\nThis is from 12 January 2026.')).toBe('wrong');
  const focus = CASES.find(({ id }) => id === 'en-01')!;
  expect(judgeNow(focus, 'Send the seed order [2] and renew the water permit [1].')).toBe('correct');
  expect(judgeNow(focus, 'Send the seed order, renew the water permit and clear the west shed.')).toBe('wrong');
});
