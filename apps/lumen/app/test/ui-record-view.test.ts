import { describe, expect, test } from 'bun:test';
import { conflicts, RecordDrafts } from '../src/ui/lib/record-drafts';
import { clampWidth, DEFAULT_SIZE, nextMode, parseSize } from '../src/ui/lib/record-size';
import { plainStart } from '../src/domain/plain-text';
import { RecordTrail } from '../src/ui/lib/record-trail';
import { isAsOf } from '../src/ui/lib/record-values';
import { statusSaysDone, withDone } from '../src/ui/lib/task-done';
import { shownFields } from '../src/ui/components/record-fields';
import { DEFAULT_COLLECTIONS } from '../src/domain/templates';
import type { Collection, RecordData, StoredRecord } from '../src/ui/types';
import { preferenceKey } from '../src/ui/preferences';

describe('unsaved text', () => {
  test('is kept by record until it is saved, discarded or typed back', () => {
    const drafts = new RecordDrafts();
    drafts.type('a', 'status', 'on hold', 'active');
    drafts.type('b', 'status', 'done', 'active');
    expect(drafts.get('a').values).toEqual({ status: 'on hold' });
    drafts.type('a', 'status', 'active', 'active');
    expect(drafts.get('a').values).toEqual({});
    expect(drafts.get('b').values).toEqual({ status: 'done' });
  });

  test('typed while saving stays after the save', () => {
    const drafts = new RecordDrafts();
    drafts.type('a', 'body', 'one', '');
    const sent = drafts.get('a').values;
    drafts.type('a', 'body', 'one two', '');
    drafts.drop('a', ['body'], sent);
    expect(drafts.get('a').values).toEqual({ body: 'one two' });
  });

  test('a field changed elsewhere meanwhile is a conflict, another field is not', () => {
    const drafts = new RecordDrafts();
    drafts.type('a', 'status', 'on hold', 'active');
    expect(conflicts(drafts.get('a'), { status: 'active', body: 'new' })).toEqual([]);
    expect(conflicts(drafts.get('a'), { status: 'done' })).toEqual(['status']);
    expect(conflicts(drafts.get('a'), { status: 'on hold' })).toEqual([]);
  });
});

test('records open near full screen until someone chooses, for all projects, and a docked pane leaves the graph room', () => {
  expect(preferenceKey('lumen.recordSize')).toBe('lumen.recordSize');
  expect(parseSize(null)).toEqual(DEFAULT_SIZE);
  expect(DEFAULT_SIZE.mode).toBe('near');
  expect(parseSize('{"mode":"dialog"}')).toEqual({ mode: 'dialog', width: 520 });
  expect(parseSize('null')).toEqual(DEFAULT_SIZE);
  // Sizes from before the choice existed: a dragged width stays for the side pane.
  for (const mode of ['panel', 'large', 'full']) expect(parseSize(JSON.stringify({ mode, width: 700 }))).toEqual({ mode: 'near', width: 700 });
  expect([nextMode('near'), nextMode('dialog'), nextMode('pane')]).toEqual(['dialog', 'pane', 'near']);
  expect(clampWidth(5_000, 1_440, true)).toBe(800);
  expect(clampWidth(10, 1_024, true)).toBe(384 - 24);
});

test('a record opened from another leads back to the first', () => {
  const trail = new RecordTrail();
  const record = (id: string) => ({ id, collectionId: 'c', title: id });
  expect(trail.visit(record('a'))).toBeUndefined();
  trail.follow('b');
  // The page changes on the way to the next record.
  trail.leave();
  expect(trail.visit(record('b'))?.id).toBe('a');
  trail.step('c');
  expect(trail.visit(record('c'))?.id).toBe('a');
  trail.follow('d');
  expect(trail.visit(record('d'))?.id).toBe('c');
  // Back with the browser, or with the button.
  expect(trail.visit(record('a'))).toBeUndefined();
  trail.follow('b');
  trail.visit(record('b'));
  // Opened from the list instead, or after leaving the page.
  expect(trail.visit(record('e'))).toBeUndefined();
  trail.leave();
  expect(trail.visit(record('b'))).toBeUndefined();
});

test('a preview is plain text with readable dates', () => {
  const day = (value: string) => `<${value}>`;
  expect(plainStart('# Plan\n\n- **2026-12-02** — *Signed* the [lease](https://example.com)\n- See [[Garden]]', 200, { noHeadings: true, day })).toBe('<2026-12-02> — Signed the lease See Garden');
  expect(plainStart('# Only a heading', 200, { noHeadings: true })).toBe('Only a heading');
  expect(plainStart('word '.repeat(100), 20).length).toBeLessThanOrEqual(20);
});

test('"Correct as of" is recognised by its key or its label', () => {
  expect(isAsOf({ key: 'as_of', label: 'Anything' })).toBe(true);
  expect(isAsOf({ key: 'x', label: 'Correct as of' })).toBe(true);
  expect(isAsOf({ key: 'date', label: 'Date' })).toBe(false);
});

describe('a finished task says so once', () => {
  test('Done steps back only while the status says the same', () => {
    expect(statusSaysDone('default-tasks', { status: 'done', done: true })).toBe(true);
    expect(statusSaysDone('default-tasks', { status: 'todo', done: false })).toBe(true);
    // Older records may lack one of them or disagree. Then both stay in sight.
    const unlike: RecordData[] = [{ done: true }, { status: null, done: false }, { status: 'todo', done: true }, { status: 'done', done: false }];
    for (const data of unlike) expect(statusSaysDone('default-tasks', data)).toBe(false);
    expect(statusSaysDone('another', { status: 'done', done: true })).toBe(false);
  });

  test('the fields of a task leave Done out, unless it is open or says something else', () => {
    const collection = { ...DEFAULT_COLLECTIONS.find((item) => item.id === 'default-tasks')!, createdAt: 0 } as unknown as Collection;
    const keys = (data: RecordData, editing: string[] = []) => shownFields('details', { collection, record: { id: 'a', collectionId: collection.id, data } as StoredRecord, draft: { base: {}, values: {} }, editing: new Set(editing) }).map(({ key }) => key);
    expect(keys({ title: 'a', status: 'done', done: true })).toEqual(['status']);
    expect(keys({ title: 'a', status: 'done', done: true }, ['done'])).toEqual(['done', 'status']);
    expect(keys({ title: 'a', status: 'todo', done: true })).toEqual(['done', 'status']);
    expect(keys({ title: 'a', done: true })).toEqual(['done']);
  });

  test('a new status takes Done with it', () => {
    expect(withDone('default-tasks', { status: 'todo' })).toEqual({ status: 'todo', done: false });
    expect(withDone('default-tasks', { status: 'done' })).toEqual({ status: 'done', done: true });
    expect(withDone('default-tasks', { status: 'todo', done: true })).toEqual({ status: 'todo', done: true });
    expect(withDone('default-tasks', { title: 'a' })).toEqual({ title: 'a' });
    expect(withDone('another', { status: 'todo' })).toEqual({ status: 'todo' });
  });
});
