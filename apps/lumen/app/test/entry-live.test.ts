import { describe, expect, test } from 'bun:test';
import { plainText } from '../src/domain/plain-text';
import { DEFAULT_COLLECTIONS } from '../src/domain/templates';
import { asText } from '../src/ui/lib/entry/as-text';
import { type Block, readBlock, writeBlock } from '../src/ui/lib/entry/block';
import { type LiveSource, namedColumns, newSource } from '../src/ui/lib/entry/live';
import { upcoming } from '../src/ui/lib/entry/upcoming';
import { fieldColumns, filterRows } from '../src/ui/lib/explorer-query';
import type { Collection, RecordData, StoredRecord } from '../src/ui/types';

const fence = (info: string, ...lines: string[]) => `\`\`\`${info}\n${lines.join('\n')}\n\`\`\``;
const TABLE = fence('records Open tasks', 'From: Tasks (default-tasks)', 'Only status: todo, in_progress', 'Only due_date: from 2026-12-24 to 2026-12-31', 'Only title: contains "thuyền"', 'Show: title, due_date', 'Sort: due_date, last first', 'Rows: 10');
const NUMBER = fence('number', 'From: Giao dịch (default-transactions)', 'Count: net');
const AHEAD = fence('upcoming This week', 'From: Events (default-events)', 'Date: start_date', 'Days: 7', 'Rows: 5');
const words = { field: (field: { label: string }) => field.label, option: (option: string) => option, record: (id: string) => id, yes: 'Yes', no: 'No', changed: 'Changed', created: 'Added' };
const collection = (id: string) => ({ ...DEFAULT_COLLECTIONS.find((item) => item.id === id)!, count: 0 }) as unknown as Collection;
const record = (id: string, collectionId: string, data: RecordData) => ({ id, collectionId, data, createdAt: 0, updatedAt: 0 }) as unknown as StoredRecord;

describe('a live block', () => {
  test('is written as lines a person can read, and read back the same', () => {
    for (const text of [TABLE, NUMBER, AHEAD]) expect(writeBlock(readBlock(text)!)).toBe(text);
    const block = readBlock(TABLE) as Extract<Block, { source: unknown }>;
    expect(block.source).toMatchObject({ id: 'default-tasks', sort: '-due_date', filters: { status: { in: ['todo', 'in_progress'] }, due_date: { from: '2026-12-24', to: '2026-12-31' }, title: { text: 'thuyền' } } });
    expect(namedColumns(block.source).sort()).toEqual(['due_date', 'status', 'title']);
    expect(readBlock(fence('records', 'From:'))).toMatchObject({ kind: 'records', source: { id: '' } });
  });
  test('keeps any value and any name', () => {
    const odd = ['', 'a, b', '"quoted"', 'from here', 'contains x', ' spaced ', 'line\nbreak', '```', 'x: y', 'đỏ', '\\'];
    const source: LiveSource = { ...newSource(), id: 'abc-1', name: 'Odd (name)\n(x)', filters: { tag: { in: odd }, note: { text: 'a "b"\n```' }, amount: { from: '-3.5' } } };
    const text = writeBlock({ kind: 'records', title: '', options: {}, source });
    expect(readBlock(text)).toMatchObject({ source: { id: 'abc-1', name: 'Odd (name) (x)', filters: source.filters } });
    expect(writeBlock(readBlock(text)!)).toBe(text);
  });
  test('with anything unknown stays as its text, so no condition is dropped', () => {
    const from = 'From: Tasks (default-tasks)';
    for (const lines of [
      ['Rows: 10'], [from, from], [from, 'Rows: 100000'], [from, 'Only status:'], [from, 'Only status: "open'], [from, 'Only status: a,'], [from, 'Only Status: a'], [from, 'Only a: b', 'Only a: c'],
      [from, 'Where: 1=1'], [from, 'Show: title; drop'], [from, 'Sort: title, sideways'], ['From: https://example.com/x'], ['From: (../../etc)'], [from, 'Count: net'], [from, `Show: ${'a,'.repeat(9)}a`],
    ]) expect([lines, readBlock(fence('records', ...lines))]).toEqual([lines, null]);
    expect(readBlock(fence('number', from, 'Count: all'))).toBeNull();
    expect(readBlock(fence('upcoming', from, 'Days: 4000'))).toBeNull();
  });
  test('has only its title in a summary, and readable lines in an older version', () => {
    expect(plainText(`Before\n\n${TABLE}\n\nAfter`)).toBe('Before Open tasks After');
    expect(asText(TABLE)).toStartWith('**Open tasks**\n\n- From: Tasks\n- Only status: todo, in_progress');
  });
});

describe('what is coming up', () => {
  const find = (id: string, key: string, rows: StoredRecord[], repeats: Parameters<typeof upcoming>[3] = [], from = '2026-12-24', to = '2026-12-31') => {
    const place = collection(id);
    return upcoming(place, rows, fieldColumns(place, words).find((column) => column.key === key)!, repeats, from, to).map(({ record: { id: found }, day }) => `${found} ${day}`);
  };
  test('events in order, with those that still go on', () => {
    const event = (id: string, start: string, end: string, more: RecordData = {}) => record(id, 'default-events', { title: id, start_date: start, end_date: end, ...more });
    const rows = [event('late', '2026-12-24', '2026-12-24', { start_time: '18:00', end_time: '19:00' }), event('early', '2026-12-24', '2026-12-24', { start_time: '09:00', end_time: '10:00' }), event('on', '2026-12-20', '2026-12-26'), event('past', '2026-12-01', '2026-12-23'), event('far', '2027-01-01', '2027-01-01'),
      event('weekly', '2026-11-05', '2026-11-05', { repeat: 'DTSTART:20261105\nRRULE:FREQ=WEEKLY' })];
    const repeats = [{ id: 'weekly', collectionId: 'default-events', day: '2026-12-31', end: '2026-12-31' }, { id: 'other', collectionId: 'default-events', day: '2026-12-25', end: '2026-12-25' }];
    expect(find('default-events', 'start_date', rows, repeats)).toEqual(['on 2026-12-20', 'early 2026-12-24', 'late 2026-12-24', 'weekly 2026-12-31']);
  });
  test('open tasks only, each day once', () => {
    const task = (id: string, due: string | null, done = false) => record(id, 'default-tasks', { title: id, due_date: due, done });
    expect(find('default-tasks', 'due_date', [task('a', '2026-12-25'), task('b', '2026-12-25', true), task('c', null), task('d', '2026-12-23')], [{ id: 'a', collectionId: 'default-tasks', day: '2026-12-25', end: '2026-12-25' }, { id: 'b', collectionId: 'default-tasks', day: '2026-12-26', end: '2026-12-26' }])).toEqual(['a 2026-12-25']);
  });
  test('birthdays, also over the new year', () => {
    const person = (id: string, birthday: string) => record(id, 'default-contacts', { name: id, birthday });
    expect(find('default-contacts', 'birthday', [person('jan', '1990-01-02'), person('dec', '--12-27'), person('may', '1980-05-01')], [], '2026-12-24', '2027-01-07')).toEqual(['dec 2026-12-27', 'jan 2027-01-02']);
  });
  test('filters are the ones Explorer uses', () => {
    const place = collection('default-tasks');
    const rows = [record('a', place.id, { title: 'A', status: 'todo' }), record('b', place.id, { title: 'B', status: 'done' }), record('c', place.id, { title: 'C', status: null })];
    const { source } = readBlock(fence('records', 'From: Tasks (default-tasks)', 'Only status: todo, ""')) as Extract<Block, { source: unknown }>;
    expect(filterRows(rows, fieldColumns(place, words), source.filters).map(({ id }) => id)).toEqual(['a', 'c']);
  });
});
