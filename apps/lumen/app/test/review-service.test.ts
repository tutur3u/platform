import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { openDatabase } from '../src/db/database';
import { RelationshipStore } from '../src/db/relationships';
import { Store } from '../src/db/store';
import { OldDismissals } from '../src/review/dismissed';
import { Ideas } from '../src/review/ideas';
import { readRecords } from '../src/review/records';
import { ReviewService } from '../src/review/service';
import type { Kind } from '../src/review/types';

let store: Store;
let links: RelationshipStore;
let review: ReviewService;
beforeEach(() => {
  store = new Store(openDatabase(':memory:'));
  links = new RelationshipStore(store.db, store.links);
  review = new ReviewService(store, links);
});
afterEach(() => store.db.close());

function suggest(source: string, target: string, label = 'meets', kind: Kind = 'connect') {
  const { records } = readRecords(store);
  new Ideas(store).add({ kind, confidence: 'clear', source, target, label, reason: 'It says so.', hashes: [records.get(source)!.hash, records.get(target)!.hash] });
}
function seed() {
  const rows = store.createRecords('default-notes', [
    { title: 'Orion Observatory', body: 'Measure the night sky' }, { title: 'Proposal', body: 'Meet with Orion Observatory tomorrow.' },
    { title: 'Stonehaven Library', body: 'A rare collection of books' }, { title: 'Fundraiser', body: 'Invite Stonehaven Library to participate.' },
  ]);
  suggest(rows[1]!.id, rows[0]!.id);
  suggest(rows[3]!.id, rows[2]!.id, 'invites');
  return { rows, items: review.report().items };
}
const labels = () => links.edges().map((edge) => edge.label).sort();

test('accepting is all or nothing, uses the given or suggested label and never brings an undone link back', () => {
  const { items } = seed();
  const keys = items.map((item) => item.key);
  expect(items[0]).toMatchObject({ kind: 'connect', confidence: 'clear', strong: true, reason: 'It says so.' });
  expect(() => review.change({ action: 'apply', keys: [keys[0]!, 'connect.clear.0000000000000000.0000000000000000.00000000'] })).toThrow('learning_stale');
  expect(() => review.change({ action: 'apply', keys, labels: ['one'] })).toThrow('invalid_request');
  expect(() => review.change({ action: 'dismiss', keys, labels: ['a', 'b'] })).toThrow('invalid_request');
  expect(labels()).toEqual([]);
  const first = review.change({ action: 'apply', keys: [items.find((item) => item.label === 'meets')!.key], labels: ['plans a visit to'] });
  review.change({ action: 'apply', keys: [items.find((item) => item.label === 'invites')!.key] });
  expect(labels()).toEqual(['invites', 'plans a visit to']);
  expect(() => review.change({ action: 'apply', keys })).toThrow('learning_stale');
  expect(review.change(first.undo).changed).toBe(1);
  expect(labels()).toEqual(['invites']);
  expect(review.report().items).toEqual([]);
});

test('an edit makes only the suggestions of that record stale, and undo keeps a later rename', () => {
  const { rows, items } = seed();
  store.updateRecord(rows[3]!.id, { title: 'Changed', body: 'Unrelated' });
  expect(review.report().items.map((item) => item.label)).toEqual(['meets']);
  expect(() => review.change({ action: 'apply', keys: items.map((item) => item.key) })).toThrow('learning_stale');
  // Fields that say nothing about the subject, such as tags left as they are, change nothing.
  store.updateRecord(rows[1]!.id, { ...rows[1]!.data });
  const receipt = review.change({ action: 'apply', keys: [review.report().items[0]!.key] });
  links.relabel(links.edges()[0]!.id, 'Carefully reviewed');
  expect(() => review.change(receipt.undo)).toThrow('learning_stale');
  expect(labels()).toEqual(['Carefully reviewed']);
});

test('duplicates copy only chosen fields, keep the other record and reject stale comparisons', () => {
  const [a, b] = store.createRecords('default-notes', [{ title: 'Northwind Atlas', body: 'A' }, { title: 'Northwind Atlas', body: 'B' }]);
  suggest(a!.id, b!.id, 'same as', 'duplicate');
  const [pair] = review.report().items;
  expect(review.compare(pair!.key).fields.map((field) => field.key)).toEqual(['body']);
  expect(() => review.change({ action: 'apply', keys: [pair!.key] })).toThrow('learning_stale');
  const edit = { action: 'consolidate', keys: [pair!.key], keep: 'left', copy: ['body'] };
  review.change(edit);
  expect(store.getRecord(a!.id).data).toEqual(b!.data);
  expect(store.getRecord(b!.id)).toEqual(b!);
  expect(() => review.change(edit)).toThrow('learning_stale');
});

test('a dismissal persists and can be reversed, and records without links are only counted', () => {
  const { items: [item] } = seed();
  expect(review.report()).toMatchObject({ unlinked: 4, unread: 4, scanned: 0 });
  const receipt = review.change({ action: 'dismiss', keys: [item!.key] });
  const other = new ReviewService(store, links);
  expect(other.report().items).toHaveLength(1);
  review.change(receipt.undo);
  expect(other.report().items).toHaveLength(2);
  expect(() => review.change({ action: 'apply', keys: Array(51).fill(item!.key) })).toThrow('invalid_request');
  store.deleteRecord(item!.left.id);
  expect(review.report()).toMatchObject({ unlinked: 3, items: [{ kind: 'connect' }] });
});

test('ideas an earlier version stored stay on offer until a record is edited', () => {
  const [a, b] = store.createRecords('default-notes', [{ title: 'Green tea' }, { title: 'Black tea' }]);
  store.db.query('INSERT INTO mind_ideas (id, source_id, target_id, label, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(crypto.randomUUID(), a!.id, b!.id, 'compares with', 'Both teas', Date.now() + 1_000);
  expect(review.report().items[0]).toMatchObject({ label: 'compares with', confidence: 'possible', strong: false });
});

test('a pair dismissed under the old rules is recognised from its hash, in either direction', () => {
  const [a, b, c] = store.createRecords('default-notes', [{ title: 'Orion Observatory' }, { title: 'Proposal', body: 'Orion Observatory' }, { title: 'Other' }]);
  const schema = store.getCollection('default-notes').updatedAt;
  const item = (record: typeof a) => ({ id: record!.id, title: String(record!.data.title), collectionId: 'default-notes', revision: record!.updatedAt, synthetic: false });
  // The exact value the previous version stored for this finding.
  const key = createHash('sha256').update(JSON.stringify([{ kind: 'connect', left: item(b), right: item(a), strong: true,
    evidence: [{ kind: 'mention', value: 'left-names-right' }, { kind: 'title', value: 'unique-multiword' }, { kind: 'shared', value: 'phrases:1' }] }, schema, schema])).digest('hex');
  store.setSetting('graph.review.dismissed', JSON.stringify([key, 'f'.repeat(64)]));
  const old = new OldDismissals(store);
  expect(old.find(a!.id, b!.id, old.keys())).toEqual({ key, kind: 'connect' });
  expect(old.find(b!.id, a!.id, old.keys())?.key).toBe(key);
  expect(old.find(a!.id, c!.id, old.keys())).toBeNull();
  review.change({ action: 'restore', keys: [key] });
  expect(old.find(a!.id, b!.id, old.keys())).toBeNull();
});
