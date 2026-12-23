import { describe, expect, test } from 'bun:test';
import { CHANGED, type Column, filterRows, groupColumns, groupRows, parseFilters, parseList, picksValues, sortRows, valueCounts } from '../src/ui/lib/explorer-query';
import { parseViews, sameView } from '../src/ui/lib/saved-views';

interface Row { id: string; status: string | null; n: number | null; tags: string | null; day: string | null; title: string }
const row = (id: string, part: Partial<Row> = {}): Row => ({ id, status: null, n: null, tags: null, day: null, title: id, ...part });
const columns: Column<Row>[] = [
  { key: 'title', label: 'Title', kind: 'text', read: (item) => item.title },
  { key: 'status', label: 'Status', kind: 'choice', read: (item) => item.status, options: [{ value: 'todo', label: 'To do' }, { value: 'done', label: 'Done' }] },
  { key: 'n', label: 'Number', kind: 'number', read: (item) => item.n },
  { key: 'tags', label: 'Tags', kind: 'tags', read: (item) => item.tags },
  { key: 'day', label: 'Day', kind: 'date', read: (item) => item.day },
];
const ids = (rows: Row[]) => rows.map((item) => item.id).join('');
const rows = [
  row('a', { status: 'done', n: 10, tags: 'Garden, wall', day: '2026-12-01', title: 'Bến cảng' }),
  row('b', { status: 'todo', n: 9, tags: 'garden', day: '2026-11-30', title: 'Record 10' }),
  row('c', { day: '2026-12-24', title: 'Record 9' }),
];

describe('filters', () => {
  test('values match without case, and an empty value stands for none', () => {
    expect(ids(filterRows(rows, columns, { tags: { in: ['GARDEN'] } }))).toBe('ab');
    expect(ids(filterRows(rows, columns, { status: { in: ['', 'todo'] } }))).toBe('bc');
  });
  test('ranges include both ends and leave out records without a value', () => {
    expect(ids(filterRows(rows, columns, { n: { from: '9', to: '9' } }))).toBe('b');
    expect(ids(filterRows(rows, columns, { day: { from: '2026-12-01', to: '2026-12-24' } }))).toBe('ac');
  });
  test('words match without accents, and several filters all count', () => {
    expect(ids(filterRows(rows, columns, { title: { text: 'ben cang' } }))).toBe('a');
    expect(ids(filterRows(rows, columns, { tags: { in: ['garden'] }, status: { in: ['done'] } }))).toBe('a');
  });
  test('a filter on a column that is gone changes nothing', () => {
    expect(ids(filterRows(rows, columns, { gone: { in: ['x'] } }))).toBe('abc');
  });
});

describe('order and groups', () => {
  test('choices keep their own order and missing values stay last both ways', () => {
    expect(ids(sortRows(rows, columns, 'status', 'en'))).toBe('bac');
    expect(ids(sortRows(rows, columns, '-status', 'en'))).toBe('abc');
    expect(ids(sortRows(rows, columns, '-n', 'en'))).toBe('abc');
  });
  test('numbers inside text count as numbers', () => {
    expect(ids(sortRows(rows, columns, 'title', 'vi'))).toBe('acb');
  });
  test('dates group by month, the latest first', () => {
    expect(groupRows(rows, columns[4]!, 'en').map(({ key, rows: part }) => `${key}:${ids(part)}`)).toEqual(['2026-12:ac', '2026-11:b']);
  });
  test('records without a value form the last group', () => {
    expect(groupRows(rows, columns[1]!, 'en').map(({ key }) => key)).toEqual(['todo', 'done', '']);
  });
  test('free text groups only when its values repeat, and never by title', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ title: 'same', place: i % 2 ? 'x' : 'y', free: String(i) }));
    const text = (key: 'title' | 'place' | 'free'): Column<(typeof many)[number]> => ({ key, label: key, kind: 'text', read: (item) => item[key] });
    expect(groupColumns(many, [text('title'), text('place'), text('free')]).map(({ key }) => key)).toEqual(['place']);
    expect(picksValues(text('place'), valueCounts(many, text('place')), many.length)).toBe(true);
    expect(picksValues(text('free'), valueCounts(many, text('free')), many.length)).toBe(false);
  });
});

describe('the address', () => {
  test('keeps what it knows and drops the rest', () => {
    expect(parseList({ q: 'x', sort: `-${CHANGED}`, group: 'a b', as: 'tiles', f: { status: { in: ['todo', 4], other: 1 }, 'BAD KEY': { in: ['x'] }, empty: {} } }))
      .toEqual({ q: 'x', sort: `-${CHANGED}`, group: undefined, as: undefined, f: { status: { in: ['todo'] } } });
    expect(parseFilters('text')).toBeUndefined();
    expect(parseFilters([])).toBeUndefined();
  });
});

describe('saved views', () => {
  test('damaged or foreign entries are left out', () => {
    expect(parseViews('not json')).toEqual([]);
    expect(parseViews(JSON.stringify([null, { id: 'a' }, { id: 'b', name: ' ', search: {} }, { id: 'c', name: 'Open', collection: 'default-tasks', search: { status: 'open', sort: 'title', junk: 1 } }])))
      .toMatchObject([{ id: 'c', name: 'Open', collection: 'default-tasks', search: { status: 'open', sort: 'title' } }]);
  });
  test('a view is the one shown whatever the order of its parts', () => {
    const view = parseViews(JSON.stringify([{ id: 'c', name: 'Open', search: { sort: 'title', f: { a: { in: ['x'] }, b: { text: 'y' } } } }]))[0]!;
    expect(sameView(view, undefined, { f: { b: { text: 'y' }, a: { in: ['x'] } }, sort: 'title', q: undefined })).toBe(true);
    expect(sameView(view, 'default-tasks', { f: view.search.f, sort: 'title' })).toBe(false);
  });
});
