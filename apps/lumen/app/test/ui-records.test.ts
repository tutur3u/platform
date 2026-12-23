import { describe, expect, test } from 'bun:test';
import { outlives } from '../src/ui/mind-api';
import { parseCsv, parseImport, parseJsonRows } from '../src/ui/lib/import-parse';
import { planImport, withoutAdded } from '../src/ui/lib/import-plan';
import { convertRecord, formatRecords, guessMapping, taskFields, taskStatus, withTags } from '../src/ui/lib/records';
import type { Field } from '../src/ui/types';

const notes: Field[] = [
  { key: 'title', label: 'Title', type: 'text' },
  { key: 'body', label: 'Body', type: 'longtext' },
  { key: 'tags', label: 'Tags', type: 'text' },
];
const tasks: Field[] = [
  { key: 'title', label: 'Task', type: 'text' },
  { key: 'done', label: 'Done', type: 'boolean' },
  { key: 'due_date', label: 'Due', type: 'date' },
  { key: 'priority', label: 'Priority', type: 'choice', options: ['Low', 'High'] },
];

describe('copying records', () => {
  const record = { title: 'Kickoff', body: 'Agenda and owners', tags: 'work, q1' };

  test('as Markdown, plain text and JSON', () => {
    expect(formatRecords({ fields: notes }, [record], 'markdown')).toBe('## Kickoff\n\nAgenda and owners\n\n- **Tags:** work, q1');
    expect(formatRecords({ fields: notes }, [record], 'text')).toBe('Kickoff\nBody: Agenda and owners\nTags: work, q1');
    expect(JSON.parse(formatRecords({ fields: notes }, [record, record], 'json'))).toHaveLength(2);
    expect(JSON.parse(formatRecords({ fields: notes }, [record], 'json'))).toEqual({ Title: 'Kickoff', Body: 'Agenda and owners', Tags: 'work, q1' });
  });

  test('empty values are left out, but yes/no always shows', () => {
    const text = formatRecords({ fields: tasks }, [{ title: 'Ship', done: false, due_date: null, priority: null }], 'text');
    expect(text).toBe('Ship\nDone: No');
  });
});

describe('tags and task status', () => {
  test('adding tags keeps existing ones and ignores case repeats', () => {
    const tagsField = notes[2]!;
    expect(withTags({ title: 'a', tags: 'Work' }, tagsField, ['work', 'urgent'])).toEqual({ title: 'a', tags: 'Work, urgent' });
    expect(withTags({ title: 'a', tags: null }, tagsField, [])).toEqual({ title: 'a', tags: null });
  });

  test('a task is done, overdue or open', () => {
    const fields = taskFields(tasks)!;
    expect(taskFields(notes)).toBeNull();
    expect(taskStatus({ done: true, due_date: '2020-01-01' }, fields, '2026-12-11')).toBe('done');
    expect(taskStatus({ done: false, due_date: '2026-12-10' }, fields, '2026-12-11')).toBe('overdue');
    expect(taskStatus({ done: false, due_date: '2026-12-11' }, fields, '2026-12-11')).toBe('open');
    expect(taskStatus({ done: false, due_date: null }, fields, '2026-12-11')).toBe('open');
  });
});

describe('converting between collections', () => {
  test('the guessed mapping matches keys, then labels, then the title', () => {
    expect(guessMapping(notes, tasks)).toEqual({ title: 'title', done: null, due_date: null, priority: null });
    const people: Field[] = [{ key: 'name', label: 'Name', type: 'text' }, { key: 'about', label: 'Body', type: 'longtext' }];
    expect(guessMapping(notes, people)).toEqual({ name: 'title', about: 'body' });
  });

  test('values convert between types, and what does not fit stays empty', () => {
    const from: Field[] = [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'status', label: 'Status', type: 'text' },
      { key: 'when', label: 'When', type: 'text' },
      { key: 'level', label: 'Level', type: 'text' },
    ];
    const mapping = { title: 'title', done: 'status', due_date: 'when', priority: 'level' };
    expect(convertRecord({ title: 'Call', status: 'Done', when: '2026-12-24', level: 'high' }, from, tasks, mapping)).toEqual({
      title: 'Call',
      done: true,
      due_date: '2026-12-24',
      priority: 'High',
    });
    expect(convertRecord({ title: 'Call', status: 'later', when: 'next week', level: 'urgent' }, from, tasks, mapping)).toEqual({
      title: 'Call',
      done: false,
      due_date: null,
      priority: null,
    });
    expect(convertRecord({ done: true, title: 'x' }, tasks, notes, { title: 'title', body: 'done', tags: null })).toEqual({ title: 'x', body: 'yes', tags: null });
  });
});

describe('importing', () => {
  test('CSV with quotes, commas, line breaks, CRLF and a byte-order mark', () => {
    const csv = '﻿Name,Notes\r\n"Lee, Jordan","said ""hi""\nthen left"\r\nSam,\r\n\r\n';
    expect(parseCsv(csv)).toEqual({
      columns: ['Name', 'Notes'],
      rows: [
        { Name: 'Lee, Jordan', Notes: 'said "hi"\nthen left' },
        { Name: 'Sam', Notes: '' },
      ],
    });
  });

  test('the formula guard from an export is removed, and blank or repeated headers get names', () => {
    expect(parseCsv("a,,a\n'=SUM(1),x,y\n").rows).toEqual([{ a: '=SUM(1)', 'Column 2': 'x', 'a (2)': 'y' }]);
  });

  test('JSON as an array or as a Lumen export, with nested values as text', () => {
    expect(parseJsonRows('[{"a":1,"b":null},{"c":{"d":true}}]')).toEqual({
      columns: ['a', 'b', 'c'],
      rows: [{ a: '1', b: '' }, { c: '{"d":true}' }],
    });
    expect(parseJsonRows('{"records":[{"name":"x"}]}').rows).toEqual([{ name: 'x' }]);
    expect(() => parseJsonRows('{"nope":1}')).toThrow();
  });

  test('a prototype key in JSON stays plain data', () => {
    const { rows } = parseJsonRows('[{"__proto__":{"polluted":"yes"},"name":"x"}]');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(rows[0])).toBe(Object.prototype);
  });

  test('the format is chosen by file name or content', () => {
    expect(parseImport('name\nx').columns).toEqual(['name']);
    expect(parseImport('  [{"name":"x"}]').columns).toEqual(['name']);
    expect(parseImport('[]', 'people.json').rows).toEqual([]);
  });
});

describe('what an import does not take', () => {
  const fields: Field[] = [
    { key: 'name', label: 'Name', type: 'text' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'price', label: 'Price', type: 'number' },
    { key: 'level', label: 'Level', type: 'choice', options: ['Low', 'High'] }, { key: 'done', label: 'Done', type: 'boolean' }, { key: 'body', label: 'Body', type: 'longtext' },
  ];
  const mapping = Object.fromEntries(fields.map((field) => [field.key, field.key]));

  test('is counted for each field before anything is added', () => {
    const table = parseCsv([
      'name,due,price,level,done,body,note',
      'A,23/12/2026,"1,250,000",urgent,maybe,short,kept nowhere',
      'B,24/12/2026,007,high,yes,,',
      `C,2026-12-25,1.50,LOW,no,${'x'.repeat(20_001)},`,
      'D,,,,,,',
      ',26/12/2026,,,,,',
    ].join('\n'));
    const plan = planImport(table, fields, mapping);
    expect(plan.items.map(({ data }) => data.name)).toEqual(['A', 'B', 'C', 'D']);
    expect(plan.skipped).toBe(1);
    expect(plan.unused).toEqual(['note']);
    expect(plan.losses.map(({ field, kind, count, value }) => [field.key, kind, count, value.slice(0, 12)])).toEqual([
      ['due', 'empty', 2, '23/12/2026'], ['price', 'empty', 1, '1,250,000'], ['price', 'changed', 1, '007'],
      ['level', 'empty', 1, 'urgent'], ['done', 'empty', 1, 'maybe'], ['body', 'cut', 1, 'xxxxxxxxxxxx'],
    ]);
    // An empty cell is no zero.
    expect(plan.items[3]!.data).toEqual({ name: 'D', due: null, price: null, level: null, done: false, body: '' });
  });

  test('is empty when every value fits', () => {
    const plan = planImport(parseCsv('name,due,price,level,done,body\nA,2026-12-25,-3.5,High,true,text\n'), fields, mapping);
    expect([plan.losses, plan.unused, plan.skipped]).toEqual([[], [], 0]);
  });

  test('includes values beyond the column names and rows beyond the limit', () => {
    expect(parseCsv('name\nA,lost\nB,\n')).toEqual({ columns: ['name', 'Column 2'], rows: [{ name: 'A', 'Column 2': 'lost' }, { name: 'B', 'Column 2': '' }] });
    const long = parseCsv(`name\n${'x\n'.repeat(20_003)}`);
    expect([long.rows.length, long.over]).toEqual([20_000, 3]);
    expect(parseJsonRows(JSON.stringify(Array.from({ length: 20_002 }, () => ({ name: 'x' })))).over).toBe(2);
  });

  test('a choice and a column name match in either form of their accents', () => {
    const to: Field[] = [{ key: 'title', label: 'Tên', type: 'text' }, { key: 'state', label: 'Trạng thái', type: 'choice', options: ['Đã xong'] }];
    const table = parseCsv('Tên,Trạng thái\nA,ĐÃ XONG\n'.normalize('NFD'));
    const from: Field[] = table.columns.map((column) => ({ key: column, label: column, type: 'text' }));
    const plan = planImport(table, to, guessMapping(from, to));
    expect([plan.items[0]!.data, plan.losses]).toEqual([{ title: 'A', state: 'Đã xong' }, []]);
  });

  test('trying again after a stop adds only the rest', () => {
    const table = parseCsv('name\nA\n""\nB\nC\n,\n');
    const first = planImport(table, fields, mapping).items.slice(0, 2);
    const rest = withoutAdded(table, new Set(first.map(({ row }) => row)));
    expect(planImport(rest, fields, mapping).items.map(({ data }) => data.name)).toEqual(['C']);
  });
});

test('a save on leaving uses the kind of request that outlives the page, up to the browser limit', () => {
  expect(outlives({ about: 'x'.repeat(50_000) })).toBe(true);
  expect(outlives({ about: 'ế'.repeat(25_000) })).toBe(false);
});
