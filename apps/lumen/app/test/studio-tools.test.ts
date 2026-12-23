import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { Studio } from '../src/studio/service';
import { STUDIO_LIMITS, type Tool } from '../src/studio/types';

const collectionId = 'default-notes';
let store: Store;
let studio: Studio;

beforeEach(() => {
  store = new Store(openDatabase(':memory:'));
  studio = new Studio(store);
});
afterEach(() => store.db.close());

function enable(tool: Tool, enabled = true) {
  const { revision } = studio.configure({ revision: studio.library().revision, tool, enabled });
  return { tool, collectionId, revision };
}

test('fixed capabilities are independently opt-in and accept only data', () => {
  const initial = studio.library();
  expect(initial.enabled).toEqual({ duplicates: false, completeness: false });
  for (const tool of ['duplicates', 'completeness']) {
    expect(() => studio.scan({ tool, collectionId, revision: initial.revision })).toThrow('studio_disabled');
  }
  const options = { tool: 'duplicates', enabled: true, revision: initial.revision };
  expect(() => studio.configure({ ...options, code: 'x' })).toThrow('invalid_request');
  expect(() => studio.configure({ ...options, tool: 'external' })).toThrow('invalid_request');
  expect(() => studio.configure({ ...options, enabled: 'true' })).toThrow('invalid_request');
  const request = enable('duplicates');
  expect(() => studio.scan({ ...request, url: 'https://example.invalid' })).toThrow('invalid_request');
  expect(() => studio.scan({ ...request, tool: 'dreaming' })).toThrow('invalid_request');
  expect(() => studio.scan({ ...request, tool: 'completeness' })).toThrow('studio_disabled');
  expect(studio.library().entries).toEqual([]);
});

test('reports use only the selected live collection, omit sample rows and return no record bodies', () => {
  const records = store.createRecords(collectionId, [
    { title: 'My note', body: 'private body' }, { title: 'MY   NOTE' }, { title: 'Removed' },
  ]);
  store.deleteRecord(records[2]!.id);
  store.createRecords('default-tasks', [{ title: 'My note' }]);
  store.createRecords(collectionId, [{ title: 'My note' }], 'user', undefined, { synthetic: true });
  const duplicates = studio.scan(enable('duplicates'));
  expect(duplicates).toMatchObject({ tool: 'duplicates', scanned: 2, groups: [{ count: 2 }] });
  const completeness = studio.scan(enable('completeness'));
  expect(completeness).toMatchObject({ tool: 'completeness', scanned: 2, gaps: [
    { field: 'Tags', missing: 2 }, { field: 'Body', missing: 1 },
  ] });
  expect(JSON.stringify([duplicates, completeness])).not.toContain('private body');
  expect(studio.library().entries).toHaveLength(0);
});

test('the most recent window is bounded and partial coverage is explicit', () => {
  store.createRecords(collectionId, Array.from({ length: STUDIO_LIMITS.records + 1 }, (_, n) => ({ title: 'Note ' + n })));
  const report = studio.scan(enable('duplicates'));
  expect(report).toMatchObject({ scanned: STUDIO_LIMITS.records, limited: true });
});
