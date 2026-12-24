import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { ErasePlan } from '../src/data/erase-types';
import { LumenError } from '../src/errors';
import { localDay } from '../src/guidance/facts';
import { GenerationService } from '../src/generate/service';
import { LOCAL_PROVIDERS, localGenerator } from '../src/llm/local';
import { checkBrief, FORM, goneNow } from '../src/mind/brief';
import type { Brief, NextStep, Overview } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

const WORD = 'zebrafinch';
type Asked = { system: string; prompt: string; format: { name: string } };
let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
let asked: Asked[];
let answer: (request: Asked) => unknown;

/** Lumen with a model that answers with `answer`. */
function open() {
  app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  (app.generation as unknown as { workspaceText: unknown }).workspaceText = async (request: Asked) => {
    if (request.format?.name !== 'picture') return { text: '{"suggestions":[]}', model: 'm' };
    asked.push(request);
    const reply = await answer(request);
    return { text: typeof reply === 'string' ? reply : JSON.stringify(reply), model: 'm' };
  };
}

beforeEach(() => {
  data = temporaryHome();
  asked = [];
  open();
});
afterEach(() => { app.close(); data.cleanup(); });

const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;
const home = () => call<Overview>('GET', '/api/mind/overview');
const saved = () => JSON.parse(app.store.getSetting('mind.brief') ?? 'null') as Brief | null;
const save = (brief: Partial<Brief>) => app.store.setSetting('mind.brief', JSON.stringify({ form: FORM, text: 'x', questions: [], steps: [], model: 'm', ts: Date.now() + 1, records: 1, ...brief }));
const notes = (...titles: string[]) => app.store.createRecords('default-notes', titles.map((title) => ({ title, body: 'Some words.' }))).map(({ id }) => id);
const pass = () => app.mind.understanding.run('google', 'm', 'en', new AbortController().signal);
/** The number a record had in the request. */
const numberOf = (title: string, { prompt }: Asked) => prompt.split('\nRecords:\n')[1]!.split('\n').map((line) => JSON.parse(line) as { n: number; title: string }).find((row) => row.title === title)!.n;
const erase = async (id: string) => call('POST', `/api/records/${id}/erase`, { token: (await call<ErasePlan>('GET', `/api/records/${id}/erase`)).token, confirm: true });

describe('what of a reply is kept', () => {
  const check = (reply: unknown, had = false) => checkBrief(reply, ['a', 'b'], { away: [], had });
  const point = (topic: string, text: string, n?: unknown) => ({ topic, text, n });

  test('a point that is too long or incomplete goes as a whole, and nothing is cut inside a word', () => {
    const long = `${'word '.repeat(60)}end.`;
    const kept = check({ summary: 'The fair opens on Friday.', points: [point('Stand', long), point('Lamps', 'Two are missing.', 1), point('', 'No topic.'), { topic: 'No text' }, 'nonsense', null, point('t'.repeat(61), 'Long topic.')],
      questions: [long, 'Who opens the stand?', 7], steps: [long, 'Call the printer'] })!;
    expect(kept.points).toEqual([{ topic: 'Lamps', text: 'Two are missing.', record: 'a' }]);
    expect(kept.questions).toEqual(['Who opens the stand?']);
    expect(kept.steps).toEqual(['Call the printer']);
    // What build 53 shows.
    expect(kept.text).toBe('The fair opens on Friday.\nLamps: Two are missing.');
  });

  test('no dot ends the first part: not after a title, an initial, a short form or in a number', () => {
    for (const summary of [
      'The team under Dr. Mai Lan Phan needs Mr. J. R. Holm to sign for Alder Bros. Inc. before the fair opens, e.g. today.',
      'No. 5 at St. Olaf St. is still 1.500 lamps short. Prof. Reyes waits for the list, and Ms. Quill for the price of approx. 20 per lamp, so both are asked again in the morning before the van leaves for the fair in the old town hall. Then it is late.',
      'Nhóm của TS. Trần Mai và ThS. Lê Vy ở TP. Hồ Chí Minh cần PGS. Đỗ An ký đơn 1.500 đèn của Cty. CP. Sen Đá trước hội chợ.',
      'A sentence without a last dot, by Dr. Reyes',
    ]) {
      expect(check({ summary, points: [] })!.lead).toBe(summary);
      expect(check({ summary: 'Now.', points: [point('Lamps', summary.slice(0, 170))], questions: [summary.slice(0, 110)], steps: [summary.slice(0, 150)] })).toMatchObject({ points: [{ text: summary.slice(0, 170).trim() }], questions: [summary.slice(0, 110).trim()], steps: [summary.slice(0, 150).trim()] });
    }
  });

  test('a first part that is far too long is left out as a whole, and its points stand alone', () => {
    const long = `${'Many words stand here '.repeat(20).trim()}.`;
    expect(check({ summary: long, points: [point('Lamps', 'Two are missing.')] })).toMatchObject({ lead: '', points: [{ topic: 'Lamps' }], text: 'Lamps: Two are missing.' });
    expect(check({ summary: long, points: [] })).toBeNull();
    expect(check({ points: [point('Lamps', 'Two are missing.')] })).toBeNull();
  });

  test('a link leads only to a record that was sent', () => {
    const numbers = [1, '2', 0, 3, -1, 1.5, null, undefined, 'b', '__proto__'];
    const topics = (from: number) => check({ summary: 'Now.', points: numbers.slice(from, from + 5).map((n, at) => point(`T${at}`, 'Text.', n)) })!.points.map(({ record }) => record);
    expect([...topics(0), ...topics(5)]).toEqual(['a', 'b', ...Array(8).fill(undefined)]);
  });

  test('a reply that says too little does not count', () => {
    for (const reply of [undefined, null, [], 'text', {}, { summary: '' }, { summary: 7 }, { summary: 'Now.', points: ['only text'] }]) expect(check(reply)).toBeNull();
    expect(check({ summary: 'One note about tides.', points: [] })).toMatchObject({ lead: 'One note about tides.', points: [], questions: [], steps: [] });
    // Without a list the points before it stay, and a workspace that had none gets its sentence.
    expect(check({ summary: 'Now.' }, true)).toBeNull();
    expect(check({ summary: 'Now.' })).toMatchObject({ lead: 'Now.', points: [] });
    expect(check({ summary: 'Now.', points: [] }, true)).toMatchObject({ lead: 'Now.', points: [] });
  });
});

test('the new summary has points with links, and the request names no lengths a model would stop at', async () => {
  const [lamps] = notes('Lamps for the fair', 'Printer');
  answer = (request) => ({ summary: 'The fair opens on Friday.', questions: ['Who opens the stand?'], steps: ['Call the printer'],
    points: [{ topic: '**Lamps**', text: 'Two are missing.', n: numberOf('Lamps for the fair', request) }, { topic: 'Weather', text: 'Rain is likely.', n: 0 }] });
  await pass();
  expect(JSON.stringify(asked[0]!.format)).not.toContain('maxLength');
  const { brief, steps } = await home();
  expect(brief).toMatchObject({ lead: 'The fair opens on Friday.', questions: ['Who opens the stand?'],
    points: [{ topic: 'Lamps', text: 'Two are missing.', record: { id: lamps, title: 'Lamps for the fair' } }, { topic: 'Weather', text: 'Rain is likely.', record: null }] });
  expect(steps.find(({ kind }) => kind === 'suggested')?.title).toBe('Call the printer');
});

test('the record of a point goes along in the next pass as it is now, also when it did not change', async () => {
  const [lamps] = notes('Lamps for the fair');
  answer = () => ({ summary: 'The fair opens on Friday.', points: [{ topic: 'Lamps', text: 'Two are missing.', n: 1 }], questions: [], steps: [] });
  await pass();
  app.store.setSetting('mind.ai.cursor', String(Date.now()));
  const [printer] = notes('Printer');
  app.db.query('UPDATE records SET updated_at = ? WHERE id = ?').run(Date.now() + 1_000, printer!);
  const [tent] = notes('Tent');
  app.db.query('UPDATE records SET updated_at = 1 WHERE id = ?').run(tent!);
  answer = (request) => {
    const [old, fresh] = [numberOf('Lamps for the fair', request), numberOf('Printer', request)];
    expect(request.prompt).toContain(`{"n":${old},"topic":"Lamps","text":"Two are missing."}`);
    // Others that did not change stay out.
    expect(request.prompt).not.toContain('Tent');
    return { summary: 'The fair opens on Friday.', points: [{ topic: 'Printer', text: 'Needs ink.', n: fresh }, { topic: 'Lamps', text: 'Two are missing.', n: old }], questions: [], steps: [] };
  };
  await pass();
  expect(saved()!.points!.map(({ record }) => record)).toEqual([printer!, lamps!]);
  // Only what changed counts as read, so nothing waits and nothing is asked twice.
  expect(app.mind.understanding.waiting()).toBe(0);
  expect(await pass()).toBeNull();
});

test('a point the model forgets stays while its record is open and unchanged, and there is room', async () => {
  const [lamps, cover, tent] = app.store.createRecords('default-tasks', ['Lamps', 'Cover', 'Tent'].map((title) => ({ title, status: 'todo' }))).map(({ id }) => id);
  const at = (id: string, ts: number) => app.db.query('UPDATE records SET updated_at = ? WHERE id = ?').run(ts, id);
  const old = Date.now() - 60_000;
  for (const id of [lamps!, cover!, tent!]) at(id, old);
  const [fresh] = notes('Printer');
  const point = (topic: string, record: string, more = {}) => ({ topic, text: `${topic} is open.`, record, ...more });
  let over: string[] | undefined = [];
  const topics = async (before: Partial<Brief>, ...points: object[]) => {
    app.store.setSetting('mind.ai.cursor', String(old));
    save({ lead: 'Now.', locale: 'en', points: [point('Lamps', lamps!), point('Cover', cover!), point('Tent', tent!)], ...before });
    answer = (request) => ({ over: over?.map((title) => numberOf(title, request)), summary: 'Next.', points: [{ topic: 'Printer', text: 'Needs ink.', n: numberOf('Printer', request) }, ...points], questions: [], steps: [] });
    await pass();
    return saved()!.points!.map(({ topic }) => topic);
  };

  expect(await topics({})).toEqual(['Printer', 'Lamps', 'Cover', 'Tent']);
  expect(saved()!.text).toContain('Tent: Tent is open.');
  expect(saved()!.points!.map(({ record }) => record)).toEqual([fresh!, lamps!, cover!, tent!]);
  // One about the same takes its place, also without a link. New ones make room, and no more than five stand there.
  const more = ['lamps', 'A', 'B'].map((topic) => ({ topic, text: 'New.', n: 0 }));
  expect(await topics({}, ...more)).toEqual(['Printer', 'lamps', 'A', 'Cover', 'Tent']);

  // A new record settles one although its own did not change. A reply that does not say what is over keeps none.
  over = ['Cover'];
  expect(await topics({})).toEqual(['Printer', 'Lamps', 'Tent']);
  over = undefined;
  expect(await topics({})).toEqual(['Printer']);
  over = [];

  // Too old, in another language, finished, deleted or changed: what the model left out stays out.
  expect(await topics({ points: [point('Lamps', lamps!, { since: Date.now() - 15 * 86_400_000 })] })).toEqual(['Printer']);
  expect(await topics({ locale: 'vi' })).toEqual(['Printer']);
  app.db.query("UPDATE records SET data = json_set(data, '$.status', 'done') WHERE id = ?").run(lamps!);
  app.store.deleteRecord(cover!);
  at(tent!, Date.now());
  expect(await topics({})).toEqual(['Printer']);
});

test('Lumen shows the day of a record itself, as it is now', async () => {
  const [task] = app.store.createRecords('default-tasks', [{ title: 'Print the cover', due_date: '2026-12-29', status: 'todo' }]);
  const [event] = app.store.createRecords('default-events', [{ title: 'Winter fair', start_date: '2027-01-08', end_date: '2027-01-08' }]);
  const [note] = notes('Lamps');
  save({ lead: 'Now.', points: [task!.id, event!.id, note!].map((record) => ({ topic: record, text: 'Open.', record })) });
  const days = async () => (await home()).brief!.points.map(({ day }) => day);
  expect(await days()).toEqual([{ date: '2026-12-29', due: true }, { date: '2027-01-08', due: false }, undefined]);
  app.db.query("UPDATE records SET data = json_set(data, '$.due_date', '2027-01-04') WHERE id = ?").run(task!.id);
  expect((await days())[0]).toEqual({ date: '2027-01-04', due: true });
  app.db.query("UPDATE records SET data = json_set(data, '$.status', 'done') WHERE id = ?").run(task!.id);
  expect((await days())[0]).toBeUndefined();
});

test('a small model on this computer gets nothing of the last summary, but the records that changed last', async () => {
  (app.generation as unknown as { large: unknown }).large = async () => false;
  const [lamps, tent] = app.store.createRecords('default-tasks', ['Lamps', 'Tent'].map((title) => ({ title, status: 'todo' }))).map(({ id }) => id);
  save({ lead: 'An old sentence.', locale: 'en', points: [{ topic: 'Bulbs', text: 'An old point.', record: lamps! }], gone: goneNow(app.store) });
  app.store.setSetting('mind.ai.cursor', String(Date.now()));
  await Bun.sleep(2);
  notes('Printer');
  let over: string[] = [];
  answer = (request) => {
    expect(request.prompt).not.toMatch(/Previous picture|An old|Bulbs/);
    expect(request.system).not.toContain('previous picture');
    return { over: over.map((title) => numberOf(title, request)), summary: 'Now.', points: [{ topic: 'Tent', text: 'To buy.', n: numberOf('Tent', request) }, { topic: 'Printer', text: 'Needs ink.', n: numberOf('Printer', request) }], questions: [], steps: [] };
  };
  // Lumen itself keeps the point the model does not know of, until a record settles it.
  await pass();
  expect(saved()!.points!.map(({ topic }) => topic)).toEqual(['Tent', 'Printer', 'Bulbs']);
  expect(saved()!.points![0]!.record).toBe(tent!);
  await Bun.sleep(2);
  notes('The lamps came');
  over = ['Lamps'];
  await pass();
  expect(saved()!.points!.map(({ topic }) => topic)).toEqual(['Tent', 'Printer']);
});

test('the size of the file decides, and no model is loaded to learn it', async () => {
  const paths: string[] = [];
  const models = [{ type: 'llm', key: 'small', size_bytes: 3e9 }, { type: 'llm', key: 'big', size_bytes: 12e9 }, { type: 'llm', key: 'unsaid' }];
  const studio = localGenerator(LOCAL_PROVIDERS.find(({ id }) => id === 'lmstudio')!, app.store, (async (url: unknown) => {
    paths.push(new URL(String(url instanceof Request ? url.url : url)).pathname);
    return Response.json({ models });
  }) as unknown as typeof fetch);
  const service = new GenerationService(app.store, [studio, { id: 'cloud', label: 'Cloud', defaultModel: 'c', ready: async () => true, generate: async () => [] }]);
  expect(await Promise.all(['small', 'big', 'unsaid', 'gone'].map((model) => service.large('lmstudio', model)))).toEqual([false, true, false, false]);
  expect(await service.large('cloud', 'c')).toBe(true);
  expect(await service.large('nobody', 'c')).toBe(false);
  expect(new Set(paths)).toEqual(new Set(['/api/v1/models']));
});

test('only a status says that something is open, and without one a yes or no goes along by its name', async () => {
  const field = (key: string, type: string, more = {}) => ({ key, label: key[0]!.toUpperCase() + key.slice(1).replace('_', ' '), type, ...more });
  const secret = `AIza${'Sy'.repeat(17)}x`;
  const { id } = app.store.createCollection({ name: 'Bills', fields: [field('title', 'text'), field('due_date', 'date'), field('paid', 'boolean'), { key: 'code', label: secret, type: 'boolean' }, field('done', 'boolean'), field('status', 'text')] });
  app.store.createRecords(id, [
    { title: 'Rent', due_date: '2026-12-01', paid: true }, { title: 'Power', due_date: '2026-12-01', paid: false },
    { title: 'Water', due_date: '2026-12-01', paid: true, status: 'Paid' }, { title: 'Phone', due_date: '2026-12-01', paid: true, status: 'Pending' }, { title: 'Gas', due_date: '2026-12-01', status: 'closed' },
    // One has the box "Done".
    { title: 'Tax', due_date: '2026-12-01', done: true }, { title: 'Heating', due_date: '2026-12-01', done: false },
  ]);
  // These fields came after the bill, so it says nothing about them.
  const [old] = app.store.createRecords(id, [{ title: 'Broadband', due_date: '2026-12-01' }]);
  app.db.query("UPDATE records SET data = json_remove(data, '$.paid', '$.code', '$.done') WHERE id = ?").run(old!.id);
  app.store.createRecords('default-tasks', ['todo', 'in_progress', 'done'].map((status) => ({ title: status, status })));
  answer = () => ({ over: [], summary: 'Now.', points: [], questions: [], steps: [] });
  await pass();
  const lines = asked[0]!.prompt.split('\nRecords:\n')[1]!.split('\n').map((line) => JSON.parse(line) as { title: string; text: string; done?: boolean; open?: boolean });
  expect(Object.fromEntries(lines.map(({ title, done, open }) => [title, done ? 'done' : open ? 'open' : 'neither']))).toEqual({
    Rent: 'neither', Power: 'neither', Water: 'neither', Phone: 'open', Gas: 'done', Tax: 'done', Heating: 'neither', Broadband: 'neither', todo: 'open', in_progress: 'open', done: 'done',
  });
  // A box that is not ticked is stored as "no". The key in the name of a field is taken out.
  const boxes = (paid: string, done: string) => `Paid: ${paid}\n[redacted]: no\nDone: ${done}`;
  expect(Object.fromEntries(lines.map(({ title, text }) => [title, text]))).toEqual({
    Rent: boxes('yes', 'no'), Power: boxes('no', 'no'), Tax: boxes('no', 'yes'), Heating: boxes('no', 'no'), Broadband: '',
    Water: 'Paid', Phone: 'Pending', Gas: 'closed', todo: 'todo', in_progress: 'in_progress', done: 'done',
  });
  expect(asked[0]!.prompt).not.toContain(secret);
});

test('no day of a record is sent, and the most urgent stand first', async () => {
  const day = (n: number) => localDay(Date.now() + n * 86_400_000);
  const task = (title: string, due: number, status = 'todo') => ({ title, due_date: day(due), status, details: `${title} text` });
  const event = (title: string, from: number, to: number) => ({ title, start_date: day(from), end_date: day(to) });
  app.store.createRecords('default-tasks', [task('Next year', 200), task('Painted', -9, 'done'), task('Tomorrow', 1), task('Late', -3)]);
  notes('Plain note');
  app.store.createRecords('default-contacts', [{ name: 'Sam', birthday: '1990-04-05' }]);
  app.store.createRecords('default-events', [event('Over', -5, -4), event('Going on', -1, 1), event('Fair', 9, 9)]);
  answer = () => ({ over: [], summary: 'Now.', points: [], questions: [], steps: [] });
  await pass();
  const text = asked[0]!.prompt.split('\nRecords:\n')[1]!;
  const lines = text.split('\n').map((line) => JSON.parse(line) as { n: number; title: string; done?: boolean; open?: boolean });
  expect(lines.map(({ n }) => n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(lines.slice(0, 4).map(({ title }) => title)).toEqual(['Late', 'Going on', 'Tomorrow', 'Fair']);
  expect(lines.slice(4, 6).map(({ title }) => title).sort()).toEqual(['Plain note', 'Sam']);
  expect(lines[6]!.title).toBe('Next year');
  expect(lines.filter(({ done }) => done).map(({ title }) => title).sort()).toEqual(['Over', 'Painted']);
  // What is still to do says so, and a bare yes or no is not sent.
  expect(lines.filter(({ open }) => open).map(({ title }) => title).sort()).toEqual(['Late', 'Next year', 'Tomorrow']);
  expect(text).not.toMatch(/\b(false|true)\b(?=\\n|")/);
  expect(text).toContain('Late text');
  expect(asked[0]!.prompt).not.toMatch(/\d{4}-\d\d-\d\d/);
  // All of them count as read.
  expect(app.mind.understanding.waiting()).toBe(0);
});

test('an answer that cannot be used leaves the summary that was there, and the records wait for the next pass', async () => {
  notes('Lamps');
  answer = () => ({ summary: 'The fair opens on Friday.', points: [{ topic: 'Lamps', text: 'Two are missing.', n: 1 }], questions: [], steps: [] });
  await pass();
  const before = app.store.getSetting('mind.brief');
  app.db.query('UPDATE records SET updated_at = updated_at + 1000').run();
  for (const reply of ['Sorry.', '{"summary":"Cut in the mid', { summary: 'Now.', points: [{ topic: 'Lamps', text: 'x'.repeat(400), n: 1 }] }]) {
    answer = () => reply;
    expect(pass()).rejects.toThrow('mind_reply');
    await Bun.sleep(0);
    expect(app.store.getSetting('mind.brief')).toBe(before);
    expect(app.mind.understanding.waiting()).toBe(1);
  }
});

describe('a summary from an older version', () => {
  const text = `${'Robin leads the river study under '.repeat(6)}Dr. Mai Lan Phan. The lamps are missing.`;
  // As build 55 wrote it, and as build 56 did, which cut the first part at a dot.
  const older: [string, Partial<Brief>][] = [['build 55', { form: undefined, text }], ['build 56', { form: undefined, text, lead: 'Robin leads the river study under Dr.', points: [{ topic: 'Robin', text: 'Under Dr.' }], gone: 'x', locale: 'en' }]];
  const reply = () => ({ over: [], summary: 'The lamps under Dr. Mai Lan Phan are missing.', points: [{ topic: 'Lamps', text: 'Two are missing.', n: 1 }], questions: [], steps: ['Call Mr. Holm'] });
  const suggested = async () => (await home()).steps.filter(({ kind }) => kind === 'suggested').map(({ title }) => title);
  const ready = () => {
    app.store.setSetting('default.ask.provider', 'google');
    app.store.setSetting('default.ask.model', 'gemini-test');
    app.mind.configure({ ai: true });
    app.mind.start = () => {};
  };
  /** All records are read, so only the older summary asks for a pass. */
  const read = () => app.store.setSetting('mind.ai.cursor', String(Date.now()));
  const own = () => app.mind.status().ai;

  test.each(older)('of %s is not shown, its steps stay, and opening Home asks no model', async (_, brief) => {
    notes('Lamps');
    save({ ...brief, questions: ['Who is Robin?'], steps: ['s'.repeat(200), 'Call the printer'] });
    const before = app.store.getSetting('mind.brief');
    expect((await home()).brief).toBeNull();
    expect(await suggested()).toEqual(['Call the printer']);
    expect(asked).toEqual([]);
    // Going back to the older version finds it as it was.
    expect(app.store.getSetting('mind.brief')).toBe(before);
  });

  test.each(older)('of %s is written again once, also when no record changed, and nothing of it is sent', async (_, brief) => {
    ready();
    notes('Lamps', 'Printer');
    save({ ...brief, questions: ['Who is Robin?'], steps: ['Old step'] });
    read();
    const cursor = app.store.getSetting('mind.ai.cursor');
    expect(own().summaryAt).not.toBeNull();
    answer = reply;
    await app.mind.run();
    await app.mind.run();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.prompt).toContain('Previous picture:\n""');
    expect(asked[0]!.prompt).not.toContain('Robin');
    for (const title of ['Lamps', 'Printer']) expect(asked[0]!.prompt).toContain(title);
    expect((await home()).brief!.lead).toBe('The lamps under Dr. Mai Lan Phan are missing.');
    expect(await suggested()).toEqual(['Call Mr. Holm']);
    expect(saved()).toMatchObject({ form: FORM, records: 2 });
    expect(saved()!.tried).toBeUndefined();
    expect(app.store.getSetting('mind.ai.cursor')).toBe(cursor);
    expect(own().summaryAt).toBeNull();
  });

  test('a try that fails is not repeated by itself, also after opening Lumen again', async () => {
    ready();
    notes('Lamps');
    save({ form: undefined, text, steps: ['Call the printer'] });
    read();
    answer = () => 'Sorry.';
    const passes = async () => { for (let n = 0; n < 3; n++) { (app.mind as unknown as { aiAfter: number }).aiAfter = 0; await app.mind.run(); } };
    await passes();
    expect(asked).toHaveLength(1);
    expect(own()).toMatchObject({ usedToday: 1, summaryAt: null });
    app.close();
    open();
    await passes();
    // One changed record is not enough either. The rest of Home is as before.
    notes('Tent');
    await passes();
    expect(asked).toHaveLength(1);
    expect(await suggested()).toEqual(['Call the printer']);
    // The person may ask for it at any time.
    answer = reply;
    await app.mind.run(true);
    expect(asked).toHaveLength(2);
    expect((await home()).brief!.lead).toContain('Dr. Mai Lan Phan');
  });

  test('a failed try stays the only one when other background work, or a try the person asks for, finds the model busy', async () => {
    ready();
    notes('Lamps');
    save({ form: undefined, text });
    read();
    let searches = 0;
    const mind = app.mind as unknown as { aiAfter: number; finder: { backlog: () => unknown[]; background: () => unknown; once: () => Promise<never> } };
    Object.assign(mind.finder, { backlog: () => Array(8).fill({}), background: () => ({ provider: 'google', model: 'gemini-test', place: 'cloud' }),
      once: async () => { searches += 1; throw new LumenError('generation_busy', 409); } });
    const passes = async (n: number) => { for (; n > 0; n--) { mind.aiAfter = 0; await app.mind.run(); } };
    answer = () => 'Sorry.';
    await passes(6);
    expect(searches).toBeGreaterThan(2);
    expect(asked).toHaveLength(1);
    expect(saved()!.tried).toBe(true);
    // Only the summary is left, and the person asks for it while the model is busy.
    mind.finder.backlog = () => [];
    answer = () => { throw new LumenError('generation_busy', 409); };
    await app.mind.run(true);
    expect(asked).toHaveLength(2);
    await passes(3);
    expect(asked).toHaveLength(2);
    // Pausing and resuming is a wish for another try.
    answer = reply;
    await call('PUT', '/api/mind/settings', { running: false });
    await call('PUT', '/api/mind/settings', { running: true });
    await passes(1);
    expect(asked).toHaveLength(3);
    expect((await home()).brief!.lead).toContain('Dr. Mai Lan Phan');
  });

  test('without steps does not keep Home from opening', async () => {
    notes('Lamps');
    save({ form: undefined, text, steps: undefined });
    expect((await home()).brief).toBeNull();
  });

  test('waits without a request while the daily limit is reached, and is not used up by a model that was busy', async () => {
    ready();
    notes('Lamps');
    save({ form: undefined, text });
    read();
    app.store.setSetting('mind.aiDaily', '0');
    await app.mind.run();
    expect(asked).toEqual([]);
    expect(own()).toMatchObject({ state: 'waiting' });
    expect(own().summaryAt).not.toBeNull();
    app.store.setSetting('mind.aiDaily', '10');
    answer = () => { throw new LumenError('generation_busy', 409); };
    await app.mind.run();
    expect(own()).toMatchObject({ usedToday: 0 });
    expect(own().summaryAt).not.toBeNull();
    answer = reply;
    (app.mind as unknown as { aiAfter: number }).aiAfter = 0;
    await app.mind.run();
    expect((await home()).brief!.lead).toContain('Dr. Mai Lan Phan');
  });

  test('is written from a selection, and what that leaves out is still read later', async () => {
    const ids = notes(...Array.from({ length: 100 }, (_, n) => `Note ${n}`));
    ids.forEach((id, n) => app.db.query('UPDATE records SET updated_at = ? WHERE id = ?').run(1_000 + n, id));
    save({ form: undefined, text });
    app.store.setSetting('mind.ai.cursor', '1001');
    answer = reply;
    await pass();
    // The newest 80 are read. The place stays before the oldest that is not.
    expect(app.store.getSetting('mind.ai.cursor')).toBe('1001');
    expect(app.mind.understanding.waiting()).toBe(18);
    await pass();
    expect(app.store.getSetting('mind.ai.cursor')).toBe('1099');
    expect(app.mind.understanding.waiting()).toBe(0);
  });

  test('in a workspace without records nothing is asked', async () => {
    save({ form: undefined, text });
    expect(await pass()).toBeNull();
    expect(asked).toEqual([]);
  });

  test('build 53 finds all it reads in a new one', async () => {
    notes('Lamps');
    answer = () => ({ summary: 'The fair opens on Friday.', points: [{ topic: 'Lamps', text: 'Two are missing.', n: 1 }], questions: ['Who?'], steps: ['Call'] });
    await pass();
    const { text, questions, steps, model, ts, records } = saved()!;
    expect({ text, questions, steps, model, records }).toEqual({ text: 'The fair opens on Friday.\nLamps: Two are missing.', questions: ['Who?'], steps: ['Call'], model: 'm', records: 1 });
    expect(ts).toBeGreaterThan(0);
  });
});

describe('questions', () => {
  test('one that was put away stays away, also when the model asks it again', async () => {
    notes('Lamps');
    const reply = (questions: string[]) => ({ summary: 'Now.', points: [{ topic: 'Lamps', text: 'Missing.', n: 1 }], questions, steps: [] });
    answer = () => reply(['Who opens the stand?', 'When is it?']);
    await pass();
    await call('POST', '/api/mind/steps', { key: 'question:Who opens the stand?' });
    expect((await home()).brief!.questions).toEqual(['When is it?']);
    expect(app.store.getSetting('mind.dismissed')).not.toContain('stand');
    for (let round = 1; round <= 2; round += 1) {
      app.db.query('UPDATE records SET updated_at = updated_at + 1000').run();
      answer = ({ prompt }) => { expect(prompt).toContain('["Who opens the stand?"]'); return reply(['who opens the stand?', 'Who opens the stand?', 'Where is it?']); };
      await pass();
      expect((await home()).brief!.questions).toEqual(['Where is it?']);
    }
    await call('POST', '/api/mind/steps', { key: 'question:Where is it?' });
    await call('POST', '/api/mind/steps', { key: 'question:Where is it?', restore: true });
    expect((await home()).brief!.questions).toEqual(['Where is it?']);
  });

  test('one that is put away or brought back while the model writes counts as it is then', async () => {
    notes('Lamps');
    const put = (question: string, restore = false) => call('POST', '/api/mind/steps', { key: `question:${question}`, restore });
    save({ lead: 'Now.', points: [], questions: ['Who?', 'When?'] });
    await put('Who?');
    answer = async () => { await put('Who?', true); await put('When?'); return { summary: 'Now.', points: [], questions: ['Who?', 'When?'], steps: [] }; };
    await pass();
    expect(saved()).toMatchObject({ questions: ['Who?'], away: ['When?'] });
  });
});

test('the last point may be done: an empty list takes its place and nothing is asked again', async () => {
  const [fair] = notes('Fair');
  answer = () => ({ summary: 'The fair is on.', points: [{ topic: 'Fair', text: 'It is on.', n: 1 }], questions: [], steps: [] });
  await pass();
  app.db.query('UPDATE records SET updated_at = updated_at + 1000 WHERE id = ?').run(fair!);
  answer = () => ({ summary: 'The fair is over.', points: [], questions: [], steps: [] });
  await pass();
  expect(saved()).toMatchObject({ lead: 'The fair is over.', points: [] });
  expect(app.mind.understanding.waiting()).toBe(0);
});

test('at most five records of the last summary go along, and a secret in a title does not', async () => {
  const old = notes(...Array.from({ length: 8 }, (_, n) => `Old ${n}`));
  app.store.setSetting('mind.ai.cursor', String(Date.now()));
  const secret = `AIza${'Sy'.repeat(17)}x`;
  const [fresh] = notes(`Key ${secret}`);
  app.db.query('UPDATE records SET updated_at = ? WHERE id = ?').run(Date.now() + 1_000, fresh!);
  save({ lead: 'Now.', points: old.map((record) => ({ topic: record, text: 'Open.', record })) });
  answer = () => ({ summary: 'Now.', points: [], questions: [], steps: [] });
  await pass();
  expect(asked[0]!.prompt.split('\nRecords:\n')[1]!.split('\n')).toHaveLength(6);
  expect(asked[0]!.prompt).not.toContain(secret);
});

describe('deleting', () => {
  const tables = () => (app.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
    .filter(({ name }) => JSON.stringify(app.db.query(`SELECT * FROM "${name}"`).all()).includes(WORD)).map(({ name }) => name);

  test('for good takes the points, links and questions, and what was put away', async () => {
    const [id] = notes(`About ${WORD}`);
    answer = () => ({ summary: `The ${WORD} matters.`, points: [{ topic: WORD, text: `Feed the ${WORD}.`, n: 1 }], questions: [`Whose ${WORD}?`, `Which ${WORD}?`], steps: [`Buy ${WORD} food`] });
    await pass();
    await call('POST', '/api/mind/steps', { key: `question:Whose ${WORD}?` });
    app.db.query('UPDATE records SET updated_at = updated_at + 1000').run();
    await pass();
    expect(saved()!.away).toEqual([`Whose ${WORD}?`]);
    app.store.deleteRecord(id!);
    await erase(id!);
    expect((await home()).brief).toBeNull();
    expect(app.store.getSetting('mind.dismissed')).toBeNull();
    expect(tables()).toEqual([]);
  });

  test('for good takes a summary that links to the record, whatever its date says', async () => {
    const [id, other] = notes(`About ${WORD}`, 'Lamps');
    save({ text: WORD, lead: WORD, points: [{ topic: WORD, text: WORD, record: id! }], ts: 1 });
    await erase(id!);
    expect(saved()).toBeNull();
    // One from before the record that does not link to it says nothing about it, and stays.
    save({ text: 'Lamps', lead: 'Lamps', points: [], ts: 1 });
    await erase(other!);
    expect(saved()).not.toBeNull();
  });

  test('for good while the model writes keeps the reply out', async () => {
    const [id] = notes(`About ${WORD}`);
    answer = async () => { await erase(id!); return { summary: WORD, points: [{ topic: WORD, text: WORD, n: 1 }], questions: [], steps: [] }; };
    expect(await pass()).toBeNull();
    expect(tables()).toEqual([]);
  });

  test('a record hides its point here and in the next request until it is restored', async () => {
    const [id] = notes(`About ${WORD}`, 'Lamps');
    save({ text: 'Now.', lead: 'Now.', points: [{ topic: WORD, text: 'Feed it.', record: id! }, { topic: 'Lamps', text: 'Missing.' }] });
    app.store.deleteRecord(id!);
    expect((await home()).brief!.points.map(({ topic }) => topic)).toEqual(['Lamps']);
    answer = ({ prompt }) => { expect(prompt).not.toContain(WORD); return 'nothing'; };
    expect(pass()).rejects.toThrow('mind_reply');
    await Bun.sleep(0);
    expect(asked).toHaveLength(1);
    app.db.query('UPDATE records SET deleted = 0 WHERE id = ?').run(id!);
    expect((await home()).brief!.points.map(({ topic, record }) => [topic, record?.id])).toEqual([[WORD, id!], ['Lamps', undefined]]);
  });

  test('a record keeps the last sentence, its questions and other points out of the next request', async () => {
    const [id, lamps] = notes(`About ${WORD}`, 'Lamps');
    const full = { text: WORD, lead: `The ${WORD} matters.`, questions: [`Whose ${WORD}?`], locale: 'en' as const,
      points: [{ topic: 'Lamps', text: `Near the ${WORD}.`, record: lamps! }, { topic: WORD, text: 'No link.' }] };
    const reply = (request: Asked, text = 'One is broken.') => ({ over: [], summary: 'Lamps are missing.', points: [{ topic: 'Lamps', text, n: numberOf('Lamps', request) }], questions: [], steps: [] });
    save(full);
    await call('POST', '/api/mind/steps', { key: `question:Whose ${WORD}?` });
    app.store.deleteRecord(id!);
    answer = (request) => { expect(request.prompt).not.toContain(WORD); return reply(request); };
    await pass();
    expect(JSON.stringify(saved())).not.toContain(WORD);

    // Deleted while the model writes: that reply may name it, so the pass after it does not get it.
    await Bun.sleep(2);
    const [late] = notes(`More ${WORD}`);
    answer = (request) => { app.store.deleteRecord(late!); return { ...reply(request, `Near the ${WORD}.`), summary: `The ${WORD} is back.` }; };
    await pass();
    expect(saved()!.lead).toContain(WORD);
    await Bun.sleep(2);
    notes('Tent');
    // It leaves the point out as well, and still that one is not kept.
    answer = (request) => { expect(request.prompt).not.toContain(WORD); expect(numberOf('Lamps', request)).toBeGreaterThan(0); return { ...reply(request), points: [] }; };
    await pass();
    expect(JSON.stringify(saved())).not.toContain(WORD);

    // Nothing was deleted since, so the last summary goes along again.
    save({ lead: 'Lamps are missing.', points: [{ topic: 'Lamps', text: 'One is broken.', record: lamps! }], gone: saved()!.gone });
    await Bun.sleep(2);
    notes('Stand');
    answer = (request) => { expect(request.prompt).toContain('One is broken.'); expect(request.prompt).toContain('Lamps are missing.'); return reply(request); };
    await pass();
    expect(asked).toHaveLength(4);
  });

  test('a summary of an older version is not sent, and recent records stand in for it', async () => {
    const [id] = notes(`About ${WORD}`, 'Lamps', 'Tent');
    app.store.deleteRecord(id!);
    // Build 54 repeated its own text, so it can name a record that was deleted days before.
    app.db.query('UPDATE records SET updated_at = ? WHERE id = ?').run(Date.now() - 5 * 86_400_000, id!);
    save({ form: undefined, text: `The ${WORD} matters.`, questions: [`Whose ${WORD}?`] });
    app.store.setSetting('mind.ai.cursor', String(Date.now()));
    await Bun.sleep(2);
    notes('Printer');
    answer = ({ prompt }) => {
      expect(prompt).not.toContain(WORD);
      for (const title of ['Printer', 'Lamps', 'Tent']) expect(prompt).toContain(title);
      return { over: [], summary: 'Now.', points: [{ topic: 'Lamps', text: 'Missing.', n: 1 }], questions: [], steps: [] };
    };
    await pass();
    expect(asked).toHaveLength(1);
    expect(app.mind.understanding.waiting()).toBe(0);
    expect(JSON.stringify(saved())).not.toContain(WORD);
  });

  test('Forget takes the new summary too', async () => {
    save({ lead: WORD, points: [{ topic: WORD, text: WORD }], away: [WORD] });
    await call('POST', '/api/mind/forget');
    expect(tables()).toEqual([]);
  });
});

test('nothing is asked while the background model is switched off', async () => {
  app.store.setSetting('default.ask.provider', 'google');
  app.store.setSetting('default.ask.model', 'gemini-test');
  notes('Lamps');
  for (const old of [{ form: undefined, text: 'An older summary.' }, { lead: 'The lamps are missing.', points: [] }]) {
    save(old);
    await app.mind.run(true);
  }
  expect(asked).toEqual([]);
  expect((await home()).brief!.lead).toBe('The lamps are missing.');
});

describe('To do next', () => {
  const day = (n: number) => localDay(Date.now() + n * 86_400_000);
  const steps = async () => (await call<NextStep[]>('GET', '/api/mind/steps'));

  test('names all late work up to five, whatever else is close', async () => {
    const add = (titles: string[], due: string, more = {}) => app.store.createRecords('default-tasks', titles.map((title) => ({ title, due_date: due, status: 'todo', ...more })));
    add(['Late 1', 'Late 2', 'Late 3', 'Late 4'], day(-2));
    add(['Soon 1', 'Soon 2'], day(2), { priority: 'high' });
    expect((await steps()).filter(({ kind }) => kind === 'overdue')).toHaveLength(4);
    add(['Late 5', 'Late 6'], day(-2));
    expect((await steps()).filter(({ kind }) => kind === 'overdue')).toHaveLength(5);
    expect((await home()).numbers.overdue).toBe(6);
  });

  test('names the longest overdue first, after what the goals and a high priority put first', async () => {
    const late = async () => (await steps()).filter(({ kind }) => kind === 'overdue').map(({ title }) => title);
    const add = (title: string, due: number, more = {}) => app.store.createRecords('default-tasks', [{ title, due_date: day(due), status: 'todo', ...more }]);
    for (const n of [2, 9, 3, 12, 5]) add(`Late ${n}`, -n);
    expect(await late()).toEqual(['Late 12', 'Late 9', 'Late 5', 'Late 3', 'Late 2']);
    add('Urgent', -1, { priority: 'high' });
    expect(await late()).toEqual(['Urgent', 'Late 12', 'Late 9', 'Late 5', 'Late 3']);
    await call('PUT', '/api/mind/profile/me', { name: 'Sam', goals: '- Launch the pottery studio', focus: 'pottery' });
    add('Order pottery wheel', -1);
    expect(await late()).toEqual(['Order pottery wheel', 'Urgent', 'Late 12', 'Late 9', 'Late 5']);
  });

  test('names the goal a step is about, and none where only one word is the same', async () => {
    const goal = 'Launch the pottery studio in spring';
    await call('PUT', '/api/mind/profile/me', { name: 'Sam', role: 'Potter', goals: `- ${goal}\n- Hoàn thành báo cáo khảo sát`, focus: 'pottery' });
    const task = (title: string) => app.store.createRecords('default-tasks', [{ title, due_date: day(-2), status: 'todo' }]);
    for (const title of ['Order pottery wheel', 'Rent the pottery studio', 'Pay water bill', 'Viết báo cáo khảo sát']) task(title);
    const named = Object.fromEntries((await steps()).map(({ title, goal }) => [title, goal]));
    expect(named).toMatchObject({ 'Order pottery wheel': undefined, 'Rent the pottery studio': goal, 'Pay water bill': undefined, 'Viết báo cáo khảo sát': 'Hoàn thành báo cáo khảo sát' });
    // Both goals have a task, so neither is said to have nothing yet.
    expect((await steps()).filter(({ kind }) => kind === 'goal')).toEqual([]);
  });

  test('a suggested step leads to the record it is clearly about', async () => {
    const [lamps, printer, form] = notes('Lamps for the fair', 'Halden Print', 'Biểu mẫu đặt chỗ');
    const points = [{ topic: 'Museum lamps', record: lamps! }, { topic: 'Printer', record: printer! }, { topic: 'Biểu mẫu', record: form! }, { topic: 'Weather' }].map((point) => ({ ...point, text: 'Open.' }));
    save({ lead: 'Now.', points, steps: ['Test the museum lamps', 'Ask Halden Print for a price', 'Move the lamps', 'Sửa biểu mẫu đặt chỗ', 'Take the museum lamps to the printer', 'Check the weather'] });
    const about = async () => Object.fromEntries((await steps()).filter(({ kind }) => kind === 'suggested').map(({ title, about }) => [title, about?.id]));
    expect(await about()).toEqual({ 'Test the museum lamps': lamps!, 'Ask Halden Print for a price': printer!, 'Move the lamps': undefined, 'Sửa biểu mẫu đặt chỗ': form!, 'Take the museum lamps to the printer': undefined, 'Check the weather': undefined });
    app.store.deleteRecord(lamps!);
    expect((await about())['Test the museum lamps']).toBeUndefined();
  });
});
