import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { findAll } from '../src/questions/find';
import type { DataQuestion } from '../src/questions/types';
import { dispatch } from '../src/server/router';
import { enQuestions } from '../src/ui/i18n/en-questions';
import { viQuestions } from '../src/ui/i18n/vi-questions';
import { club, DAYS, familyOf, iso, pass, readFolder } from './data-questions-world';
import { fakeStudio } from './fake-lm-studio';
import { memoryKeychain, temporaryHome } from './helpers';

let homes: ReturnType<typeof temporaryHome>[];
let app: ReturnType<typeof openApp>;
beforeEach(() => {
  homes = [temporaryHome(), temporaryHome()];
  app = openApp(homes[0]!.home, { keychain: memoryKeychain(), logsPath: ':memory:', localFetch: fakeStudio({ loaded: 32_768 }).fetcher });
  app.mind.configure({ ai: false });
});
afterEach(() => { app.close(); for (const { cleanup } of homes) cleanup(); });
const shown = () => dispatch(app.routes, new Request('http://localhost/api/mind/questions?locale=en')) as Promise<DataQuestion[]>;
const marked = (head: string[], rows: string[][]) => familyOf('Table', head, rows).columns.filter(({ mark }) => mark).map(({ label }) => label);

test('a column that names its rows is told from one that only marks them by how its values stand there', () => {
  const people = ['Mara Quill', 'Ivo Brandt', 'Lena Osei', 'Tam Ruiz'];
  const register = DAYS.slice(0, 12).flatMap((at) => people.map((name, index) => [iso(at), name, index % 2 ? 'Grey seal' : 'Blue seal']));
  expect(marked(['Day', 'Who', 'Seal'], register)).toEqual(['Seal']);
  const papers = Array.from({ length: 12 }, (_, at) => [`Paper ${'abcdefghijkl'[at]}`, at % 3 ? 'Inner circle' : 'Everyone else']);
  expect(marked(['Paper', 'Readers'], papers)).toEqual(['Readers']);
});

test('a label or a note on who may read a file is never what a question is about', async () => {
  const note = 'Grey Seal: Inner Circle';
  const files = club();
  for (const path of ['house/Repairs.txt', 'letters/Offer from Halden.txt', 'chat/Kitchen.md']) files[path] = `${note}\n${files[path]}`;
  files['papers/List.csv'] = ['Paper,Readers,Pages', ...Array.from({ length: 16 }, (_, at) => `Paper ${'abcdefghijklmnop'[at]},${at % 4 ? 'Inner Circle' : 'Outer Circle'},${at === 5 ? 900 : 10 + at % 5}`)].join('\n');
  await readFolder(app, homes[1]!.home, files);
  await pass(app);
  const { found } = await findAll(app.store, '2026-12-23');
  expect(found.length).toBeGreaterThan(3);
  for (const { who, what = '' } of found) expect([...who, what].join()).not.toMatch(/seal|circle/i);
  const texts = (await shown()).map(({ text }) => text);
  expect(texts.length).toBeGreaterThan(0);
  expect(texts.join('\n')).not.toMatch(/seal|circle|have to do with (?:both )?“|stands out/i);
});

test('weak questions an earlier build kept are not shown any more, and one a model worded stays', async () => {
  await readFolder(app, homes[1]!.home, club());
  await pass(app);
  type Stored = { items: { role: string; text: string; id: string; about: { kind: string }[]; worded?: true }[] };
  const kept = JSON.parse(app.store.getSetting('mind.questions')!) as Stored;
  const [first] = kept.items;
  const old = (text: string, more: object) => ({ ...first!, id: text, text, ...more });
  app.store.setSetting('mind.questions', JSON.stringify({ ...kept, items: [old('What stands out in these 9 files?', { role: 'overview', about: [] }), old('What does A have to do with B?', { about: [{ kind: 'shared', records: [] }] }), old('Who keeps A?', { about: [{ kind: 'shared', records: [] }], worded: true }), first] }));
  expect((await shown()).map(({ text }) => text)).toEqual(['Who keeps A?', first!.text]);
});

test('a question asks and states nothing, also one that an earlier build kept', async () => {
  for (const words of [enQuestions, viQuestions]) {
    const asks = Object.values(words).filter((text) => text.includes('?'));
    expect(asks.length).toBeGreaterThan(15);
    for (const text of asks) expect(text).toMatch(/^[^.!?;]+\?$/);
  }
  await readFolder(app, homes[1]!.home, club());
  await pass(app);
  const kept = JSON.parse(app.store.getSetting('mind.questions')!) as { items: { about: { kind: string }[] }[] };
  const rhythm = kept.items.find(({ about }) => about.some(({ kind }) => kind === 'rhythm'))!;
  const said = [
    'On Tuesdays and Thursdays the same names come up again: Mara Quill, Ivo Brandt and 2 others. Does it have to do with North ferry?',
    'Vào thứ Ba và thứ Năm, vẫn là những tên này: Mara Quill, Ivo Brandt và 2 tên khác. Có liên quan đến North ferry không?',
    'What is behind J. Quill coming up so often on Tuesdays?',
  ];
  app.store.setSetting('mind.questions', JSON.stringify({ ...kept, items: said.map((text) => ({ ...rhythm, id: text, text })) }));
  expect((await shown()).map(({ text }) => text)).toEqual(said.slice(2));
});
