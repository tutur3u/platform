import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import type { FindResult } from '../src/find/find';
import { around, rank, readQuery } from '../src/find/match';
import { plainText } from '../src/domain/plain-text';
import { dispatch } from '../src/server/router';
import { matchGroups } from '../src/ui/lib/search-groups';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); });

const get = <T>(path: string, q: string) => dispatch(app.routes, new Request(`http://localhost${path}?${new URLSearchParams({ q })}`)) as Promise<T>;
const find = (q: string) => get<FindResult>('/api/find', q);
const titles = async (q: string) => (await find(q)).records.map(({ title }) => title);
const add = (collection: string, ...items: Record<string, string>[]) => app.store.createRecords(collection, items);

test('a contact comes before records that only mention the name, and unfinished words find it', async () => {
  add('default-contacts', { name: 'Lena Ortiz', notes: 'Runs the library.' });
  add('default-notes', { title: 'Budget', body: 'Lena Ortiz agreed.' }, { title: 'Ortiz family tree' });
  expect(await titles('lena ortiz')).toEqual(['Lena Ortiz', 'Budget']);
  expect((await titles('Lena Or'))[0]).toBe('Lena Ortiz');
  expect((await titles('ortiz lena'))[0]).toBe('Lena Ortiz');
  // Letters inside a word are not a match.
  expect(await titles('ena')).toEqual([]);
  expect((await find('ortiz')).records[0]!.title).toBe('Ortiz family tree');
});

test('Vietnamese is found with and without accents, the accents typed first', async () => {
  add('default-notes', { title: 'Chi phí tháng này' }, { title: 'Chỉnh phím tắt' }, { title: 'Đặng Thị Ngọc' });
  add('default-notes', { title: 'Ma' }, { title: 'Má' });
  expect(await titles('chi phi')).toEqual(['Chi phí tháng này']);
  expect(await titles('chi phí')).toEqual(['Chi phí tháng này']);
  expect(await titles('dang thi')).toEqual(['Đặng Thị Ngọc']);
  expect(await titles('má')).toEqual(['Má', 'Ma']);
  expect(await titles('ma')).toEqual(['Ma', 'Má']);
});

test('the text shown holds the match and no Markdown', async () => {
  add('default-notes', { title: 'Plan', body: `${'Early words. '.repeat(20)}\n\n## Costs\n\n- **Oak** shelves from [the mill](https://example.com/x) for [[Harbour]]\n\n| Month | Cost |\n|---|---|\n| Oct | 1200 |` });
  const { text } = (await find('shelves')).records[0]!;
  expect(text).toContain('Oak shelves from the mill for Harbour');
  expect(text).not.toMatch(/[*#|[\]]|https/);
  expect(text!.length).toBeLessThan(150);
  expect(plainText('> - [x] Done\n1. __One__ and `two`\n\n---\n\n![A picture](a.png) snake_case_name')).toBe('Done One and two A picture snake_case_name');
  expect(around('One two three', readQuery('four'))).toBeUndefined();
});

test('deleted records, links and datasets that are gone stay out', async () => {
  const [note] = add('default-notes', { title: 'Harbour' });
  expect(await titles('harbour')).toEqual(['Harbour']);
  app.store.deleteRecord(note!.id);
  expect(await titles('harbour')).toEqual([]);
  expect(await find('  ')).toEqual({ records: [], more: false, chats: [] });
  expect(await find('%_')).toEqual({ records: [], more: false, chats: [] });
});

test('a long list says there is more, and Explorer then shows the same records', async () => {
  add('default-notes', ...Array.from({ length: 15 }, (_, index) => ({ title: `Cài đặt ${index}` })));
  const result = await find('cai dat');
  expect(result.records).toHaveLength(12);
  expect(result.more).toBe(true);
  expect((await get<{ ids: string[] }>('/api/explorer/matches', 'cai dat')).ids).toHaveLength(15);
});

test('chats are found by title and by what was asked', async () => {
  const insert = (id: string, title: string, question: string) => {
    app.store.db.query('INSERT INTO chat_threads (id, title, pinned, scope, created_at, updated_at) VALUES (?, ?, 0, ?, 1, 1)').run(id, title, '{}');
    app.store.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, ?, '', '[]', 'sample', 'sample', 1)").run(`${id}-1`, id, question);
  };
  insert('a', 'Opening day', 'Who prints the **invitations**?');
  insert('b', 'Garden', 'Which seeds?');
  expect((await find('opening')).chats).toMatchObject([{ id: 'a', title: 'Opening day' }]);
  expect((await find('invitations')).chats).toMatchObject([{ id: 'a', text: 'Who prints the invitations?' }]);
  // Search is the only place that finds a chat by its words, so it does not stop at a few.
  for (let n = 0; n < 15; n += 1) insert(`s${n}`, `Sowing ${n}`, 'When?');
  expect((await find('sowing')).chats).toHaveLength(12);
});

test('records lead equal matches, and a better match elsewhere leads them', () => {
  const group = (id: string, label: string, words?: string, at?: number) => ({ id, items: [{ label, words, rank: at }] });
  const order = (typed: string, ...groups: ReturnType<typeof group>[]) => matchGroups(groups, readQuery(typed)).map(({ id }) => id);
  const contact = (typed: string) => group('records', 'Lena Ortiz', '', rank(readQuery(typed), 'Lena Ortiz'));
  expect(order('lena ortiz', contact('lena ortiz'), group('settings', 'Appearance', 'look theme'))).toEqual(['records']);
  expect(order('tasks', group('records', 'Monday', 'tasks', 4), group('pages', 'Tasks'))).toEqual(['pages', 'records']);
  expect(order('tasks', group('records', 'Tasks', '', 0), group('pages', 'Tasks'))).toEqual(['records', 'pages']);
});
