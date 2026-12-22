import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openDatabase } from '../src/db/database';
import { RelationshipStore } from '../src/db/relationships';
import { Store } from '../src/db/store';
import { Studio } from '../src/studio/service';
import { STUDIO_LIMITS, type Tool } from '../src/studio/types';

const collectionId = 'default-notes';
let now: number;
let store: Store;
let studio: Studio;

beforeEach(() => {
  now = 1_000_000;
  store = new Store(openDatabase(':memory:'));
  studio = new Studio(store, () => now);
});
afterEach(() => store.db.close());

function enable(tool: Tool, enabled = true) {
  const { revision } = studio.configure({ revision: studio.library().revision, tool, enabled });
  return { tool, collectionId, revision };
}

function suggest() {
  const records = store.createRecords(collectionId, [
    { title: 'Hướng dẫn nhập liệu', body: 'one' },
    { title: 'Hướng dẫn xuất báo cáo', body: 'two' },
  ]);
  const request = enable('dreaming');
  const report = studio.scan(request);
  if (report.tool !== 'dreaming') throw new Error('Expected link review');
  expect(report.proposals).toHaveLength(1);
  expect(report.proposals[0]!.common).toEqual(['hướng', 'dẫn']);
  return { records, request, review: { ...request, expires: report.expires, id: report.proposals[0]!.id } };
}

test('fixed capabilities are independently opt-in and accept only data', () => {
  const initial = studio.library();
  expect(initial.enabled).toEqual({ duplicates: false, completeness: false, dreaming: false });
  for (const tool of ['duplicates', 'completeness', 'dreaming']) {
    expect(() => studio.scan({ tool, collectionId, revision: initial.revision })).toThrow('studio_disabled');
  }
  const options = { tool: 'duplicates', enabled: true, revision: initial.revision };
  expect(() => studio.configure({ ...options, code: 'x' })).toThrow('invalid_request');
  expect(() => studio.configure({ ...options, tool: 'external' })).toThrow('invalid_request');
  expect(() => studio.configure({ ...options, enabled: 'true' })).toThrow('invalid_request');
  const request = enable('duplicates');
  expect(() => studio.scan({ ...request, url: 'https://example.invalid' })).toThrow('invalid_request');
  expect(() => studio.scan({ ...request, tool: 'dreaming' })).toThrow('studio_disabled');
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

test('scanning performs no writes, and approval creates one reviewed link that cannot be restored by replay', () => {
  const { request, review } = suggest();
  const changes = () => store.db.query('SELECT total_changes() AS n').get();
  const before = changes();
  studio.scan(request);
  expect(changes()).toEqual(before);
  expect(store.db.query('SELECT * FROM record_relationships').all()).toHaveLength(0);
  expect(() => studio.approve({ ...review, id: '0'.repeat(64) })).toThrow('studio_stale');
  expect(() => studio.approve({ ...review, expires: review.expires - 1 })).toThrow('studio_stale');
  expect(() => studio.approve({ ...review, collectionId: 'default-tasks' })).toThrow('studio_stale');
  expect(() => studio.approve({ ...review, targetId: 'other' })).toThrow('invalid_request');
  const { relationshipId } = studio.approve(review);
  const relationships = new RelationshipStore(store.db, store.links);
  expect(relationships.get(relationshipId)).toMatchObject({ status: 'active', origin: 'suggestion', originRef: 'studio.dreaming' });
  expect(() => studio.approve(review)).toThrow('studio_stale');
  relationships.remove(relationshipId);
  expect(studio.scan(request)).toMatchObject({ proposals: [] });
  expect(() => studio.approve(review)).toThrow('studio_stale');
  expect(relationships.get(relationshipId).status).toBe('removed');
});

test('editing even a non-title field, deleting or restoring the source invalidates the proposal', () => {
  const { records, request, review } = suggest();
  const record = records[0]!;
  store.updateRecord(record.id, { ...record.data, body: 'changed' });
  expect(() => studio.approve(review)).toThrow('studio_stale');
  const next = studio.scan(request);
  if (next.tool !== 'dreaming') throw new Error('Expected link review');
  const updated = { ...review, id: next.proposals[0]!.id };
  store.deleteRecord(record.id);
  expect(() => studio.approve(updated)).toThrow('studio_stale');
  expect(studio.scan(request)).toMatchObject({ proposals: [] });
  store.restoreRecord(record.id, record.data);
  expect(() => studio.approve(updated)).toThrow('studio_stale');
  expect(store.db.query('SELECT * FROM record_relationships').all()).toHaveLength(0);
});

test('revoke and re-enable cannot resurrect a pending review, including with a fresh revision', () => {
  const { review } = suggest();
  const disabled = enable('dreaming', false);
  expect(() => studio.approve(review)).toThrow('studio_stale');
  expect(() => studio.approve({ ...review, ...disabled })).toThrow('studio_disabled');
  const enabled = enable('dreaming');
  expect(() => studio.approve({ ...review, ...enabled })).toThrow('studio_stale');
  expect(store.db.query('SELECT * FROM record_relationships').all()).toHaveLength(0);
});

test('an expired review or one superseded by a direct link cannot write', () => {
  const { review, records } = suggest();
  now = review.expires;
  expect(() => studio.approve(review)).toThrow('studio_stale');
  const current = studio.scan({ collectionId, tool: 'dreaming', revision: review.revision });
  if (current.tool !== 'dreaming') throw new Error('Expected link review');
  new RelationshipStore(store.db, store.links).create({ sourceId: records[0]!.id, targetId: records[1]!.id, label: 'user' });
  expect(() => studio.approve({ ...review, id: current.proposals[0]!.id, expires: current.expires })).toThrow('studio_stale');
  expect(store.db.query('SELECT * FROM record_relationships').all()).toHaveLength(1);
});
