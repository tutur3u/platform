import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { askRecords } from '../src/generate/ask-context';
import { daysOf, offerOrder } from '../src/generate/ask-order';
import { dayWords } from '../src/generate/in-words';
import { estimateTokens } from '../src/local-ai/context-room';
import { at, CASES, judgeNow, openWorld, TODAY } from './eval/now';
import { evaluateNow } from './eval/now-run';
import { holds } from './eval/judge';
import { chunk, fakeStudio, MODEL, openWith, sse } from './fake-lm-studio';
import { talk } from './talk';

const cleanup: (() => void)[] = [];
afterEach(() => { setSystemTime(); while (cleanup.length) cleanup.pop()!(); });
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
const agendaOf = (prompt: string, intro = INTRO) => prompt.includes(intro) ? prompt.slice(prompt.indexOf(intro), prompt.indexOf('\n\nToday is')) : '';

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
      expect(prompt).toMatch(lang === 'vi' ? /Today is Wednesday, 23 December 2026 \(Thứ Tư, (?:ngày )?23 tháng 12, 2026\), time zone/ : /Today is Wednesday, 23 December 2026, time zone/);
      expect([id, /The newest dated record above is from (?:Monday, 12 January 2026, 345|Friday, 9 January 2026, 348|Thứ Hai, (?:ngày )?12 tháng 1, 2026, 345|Thứ Sáu, (?:ngày )?9 tháng 1, 2026, 348) days ago\./.test(prompt)]).toEqual([id, kind === 'old']);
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

test('what is due by a day the question names is found by Lumen, without what comes after it', async () => {
  for (const [lang, question, heading] of [['en', 'Which tasks are due before 28 December?', 'Due before Monday, 28 December 2026, not finished:'],
    ['vi', 'Việc nào có hạn trước ngày 28 tháng 12?', `Due before ${dayWords('2026-12-28', 'vi')}, not finished:`]] as const) {
    const { app, ask } = workspace(lang);
    app.store.createRecords('default-tasks', [['Poles', '2026-11-30'], ['Seeds', '2026-12-25'], ['Lamp', '2026-12-27'], ['Roof', '2026-12-29'], ['Paint', '2027-01-04'], ['Rope', '2026-12-24']]
      .map(([title, due_date]) => ({ title, due_date, status: title === 'Rope' ? 'done' : 'todo', done: title === 'Rope' })), 'user');
    const { prompt } = await ask(question);
    const agenda = agendaOf(prompt, 'Found by date, by Lumen.');
    const [first, ...rest] = agenda.slice(agenda.indexOf(heading) + heading.length).split(/\n(?=\D[^\n]*:\n)/);
    expect(agenda).toContain(heading);
    for (const title of ['Poles', 'Seeds', 'Lamp']) { expect(first).toContain(`"${title}"`); expect(rest.join()).not.toContain(`"${title}"`); }
    for (const title of ['Roof', 'Paint', 'Rope']) expect(first).not.toContain(`"${title}"`);
    expect(rest.join()).toContain('"Roof"');
    expect(prompt).not.toContain('names these dates');
  }
  // Any other question gets the list as before.
  expect(agendaOf((await workspace().ask('What happened before 28 December?')).prompt)).toContain('Overdue:');
});

test('the list claims to hold the answer only when a question names one stretch of days, and asks what is due in it', async () => {
  const { app, ask } = workspace();
  app.store.createRecords('default-tasks', [['Seeds', TODAY], ['Lamp', '2026-12-24'], ['Tent', '2026-12-22'], ['Quilt', '2026-12-25'], ['Rope', '2026-12-26'], ['Roof', '2026-12-28'], ['Paint', '2026-12-30']].map(([title, due_date]) => ({ title, due_date, status: 'todo', done: false })), 'user');
  for (const [question, claims] of [
    ['What is due before 28 December?', true], ['Việc nào có hạn trước ngày 28 tháng 12?', true], ['What is due this week?', true],
    ['Which tasks are due before Friday?', true], ['Which tasks are due by 5 January?', true], ["What's due on 26 December?", true], ['What do I have due on Monday?', true], ['Hôm nay có việc nào đến hạn không?', true], ['Việc nào có hạn từ ngày 25 đến ngày 28 tháng 12?', true],
    ['What is due by the end of this week?', true], ['Việc nào có hạn đến cuối tháng này?', true], ['What is due before the start of January?', true],
    ['What is due before the end of this week?', false], ['What is due before the end of December?', false], ['What is due after the start of this week?', false], ['What is due by the start of January?', false], ['What is due before mid January?', false], ['What is due by early January?', false],
    ['Việc nào có hạn trước cuối tháng này?', false], ['Việc nào có hạn trước cuối tuần này?', false], ['Việc nào có hạn sau đầu tháng 1?', false], ['Việc nào có hạn giữa tháng 1?', false], ['Việc nào có hạn cuối tuần này?', false], ['Hạn cuối tuần này là gì?', false],
    ['Việc nào có hạn không sau ngày 28 tháng 12?', false],
    ['What is due before this week is up?', false], ["What is due before this week's up?", false], ['Which tasks are due before December is up?', false], ['What is coming up due this week?', true],
    ['Việc nào có hạn trước khi tuần này hết?', false], ['Việc nào có hạn trước khi tuần này kết thúc?', false], ['Trước khi tháng này hết có việc nào đến hạn?', false], ['Việc nào có hạn sau khi tuần này hết?', false],
    ['Cho tôi xem trước tuần sau có việc gì đến hạn', false], ['Cho tôi biết trước tuần sau có việc gì đến hạn', false], ['Liệt kê trước tuần sau có việc gì đến hạn', false], ['Cho tôi xem việc đến hạn trước tuần sau', true], ['Việc nào đến hạn trước tuần sau?', true],
    ['What tasks are due before the end of December?', false], ['Việc nào đến hạn trước cuối tháng này?', false], ['What is due before the end of 2027?', false], ['Việc nào đến hạn cuối tháng này?', false], ['việc đến hạn giữa tháng 1', false],
    ['What is due on 26, 28 and 30 December?', false], ['What is due on December 26 and 30?', false], ['Việc nào có hạn ngày 26 và 30 tháng 12?', false], ['Việc nào có hạn 26/12 và 30/12?', false], ['What is due on Friday or Monday?', false],
    ['What is due this weekend or on 30 December?', false], ['What is due in the next 3 days or on 30 December?', false], ['What is due before 12/25 or on 30 December?', false],
    ['Which invoices sent on 24 December are due?', false], ['What is due for the meeting on 24 December?', false], ['What closed due to the storm on 24 December?', false], ['Việc nào không có hạn trước ngày 28 tháng 12?', false],
    ['What is due on 26 December or 30 December?', false], ['Việc nào có hạn ngày 26 tháng 12 hoặc ngày 30 tháng 12?', false], ['What is due on 26 and 30 December?', false],
    ['What is due before 28 December and after 24 December?', false], ['Which tasks from last week are due before 28 December?', false], ['Which tasks from November are due before 28 December?', false],
    ['What is not due before 28 December?', false], ['Việc nào chưa đến hạn trước ngày 28 tháng 12?', false],
    ['What is due today or tomorrow?', false], ['Hôm nay hoặc ngày mai có việc nào đến hạn không?', false], ['What is due on 24 December and on 4 January?', false],
    ['Which tasks were added since 1 December and are due before 28 December?', false], ['Việc nào được thêm từ ngày 1 tháng 12 và có hạn trước ngày 28 tháng 12?', false],
    ['Which tasks added since 1 December are due?', false], ['Which tasks created on 20 December have a due date?', false], ['What is overdue, or due this week?', false], ['Việc nào quá hạn hoặc có hạn trong tuần này?', false],
  ] as const) {
    const { prompt } = await ask(question);
    expect([question, prompt.includes('nothing in the other parts belongs to it')]).toEqual([question, claims]);
    // Days that do not include today stand there as they were read from the question, so a mistake can be seen.
    if (/26|30|tomorrow|ngày mai|after 24/.test(question)) expect([question, prompt.includes('names these dates')]).toEqual([question, !claims]);
    // Without the claim the list is the one of every other question, with what is late and what comes next.
    if (!claims) for (const line of ['Overdue:', '"Tent" ("Tasks"): due', '"Seeds" ("Tasks"): due']) expect([question, agendaOf(prompt).includes(line)]).toEqual([question, true]);
  }
});

test('a task that was deleted, moved out of the chat or changed while a plan is written is not in the list any more', async () => {
  for (const provider of ['cloud', 'local']) for (const change of ['deleted', 'moved', 'done', 'renamed'] as const) {
    for (const question of ['Which tasks are due before 28 December?', 'Which tasks are due on 20 December?', 'What should I do next?']) {
      setSystemTime(at(TODAY));
      const { app, calls, ask, open } = talk(cleanup);
      openWorld(app, 'en', 'busy');
      const other = app.store.createCollection({ name: 'Private', fields: app.store.getCollection('default-tasks').fields });
      const [heron] = app.store.createRecords('default-tasks', [{ title: 'Heron errand', due_date: '2026-12-20', status: 'in_progress', done: false, priority: 'high' }], 'user');
      await ask(open({ kind: 'collections', ids: ['default-tasks'] }), question, () => {
        if (calls.length > 1) return 'Yes.';
        if (change === 'deleted') app.store.deleteRecord(heron!.id);
        if (change === 'moved') app.store.db.query('UPDATE records SET collection_id = ? WHERE id = ?').run(other.id, heron!.id);
        if (change === 'done') app.store.updateRecord(heron!.id, { ...heron!.data, status: 'done', done: true });
        if (change === 'renamed') app.store.updateRecord(heron!.id, { ...heron!.data, title: 'Crane errand' });
        return 'Look at the tasks.';
      }, { provider, thinking: 'research' });
      const [plan, answer] = calls.map(({ messages }) => messages.map(({ content }) => content).join('\n'));
      const which = [provider, change, question];
      expect([...which, calls.length, plan!.includes('Heron errand')]).toEqual([...which, 2, true]);
      const list = agendaOf(answer!, 'Found by date, ');
      expect([...which, list.includes('"Renew the water permit"'), list.includes('Heron errand'), list.includes('Crane errand')]).toEqual([...which, true, false, change === 'renamed']);
      if (change === 'deleted' || change === 'moved') expect([...which, answer!.includes('Heron errand')]).toEqual([...which, false]);
      // With nothing left that is due on that day, the list does not say that its first part is.
      if (question.includes('20')) expect([...which, list.includes('by Lumen. The first part')]).toEqual([...which, change === 'renamed']);
    }
  }
});

test('the name of a status cannot look like a line of the list', async () => {
  const { app, ask } = workspace();
  const fields = [{ key: 'title', label: 'Title', type: 'text' as const }, { key: 'due', label: 'Due', type: 'date' as const }, { key: 'status', label: 'Status', type: 'choice' as const, options: ['Ongoing\nOverdue: "x"'] }];
  const works = app.store.createCollection({ name: 'Works', fields });
  app.store.createRecords(works.id, [{ title: 'Pier', due: '2026-12-22', status: 'Ongoing\nOverdue: "x"' }, { title: 'Quay', status: 'Ongoing\nOverdue: "x"' }], 'user');
  const lines = agendaOf((await ask('What is overdue?')).prompt).split('\n');
  expect(lines.filter((line) => line.startsWith('Overdue'))).toEqual(['Overdue:']);
});

test('a task that has begun says so in the list, others stay as they were', async () => {
  for (const [lang, question, words] of [['en', 'What is overdue?', 'In progress'], ['vi', 'Việc nào đã quá hạn?', 'Đang làm']] as const) {
    const { app, ask } = workspace(lang);
    app.store.createRecords('default-tasks', [{ title: 'Tent poles', due_date: '2026-12-22', status: 'in_progress', done: false, priority: 'high' }, { title: 'Roof photos', due_date: '2026-12-22', status: 'todo', done: false, priority: 'high' }], 'user');
    const lines = agendaOf((await ask(question)).prompt).split('\n');
    expect(lines.find((line) => line.includes('"Tent poles"'))).toEndWith(`, status "${words}"`);
    expect(lines.find((line) => line.includes('"Roof photos"'))).not.toContain('status');
  }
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
