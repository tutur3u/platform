import { afterEach, beforeEach, expect, test } from 'bun:test';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { Studio } from '../src/studio/service';
import { draftWrite, reviewDraft, startDraft } from '../src/ui/components/studio/draft';

let store: Store;
let studio: Studio;
const note = { title: 'Initial', body: 'Saved text', kind: 'memory' as const };

beforeEach(() => {
  store = new Store(openDatabase(':memory:'));
  studio = new Studio(store);
});
afterEach(() => store.db.close());

test('the draft keeps its opening revision through refresh, a rejected save and a second external edit', () => {
  const initial = studio.save({ ...note, revision: studio.library().revision });
  const item = initial.entries[0]!;
  const draft = { ...startDraft(initial.revision, item), title: 'My title', body: '  My text\n' };
  const pending = draftWrite(draft, note.kind, studio.library())!;
  expect(pending.body.revision).toBe(initial.revision);
  expect(reviewDraft(draft, studio.library())).toBeNull();

  const other = new Studio(store);
  const changed = other.save({ ...note, body: 'External', revision: initial.revision }, item.id, 'mcp');
  expect(() => studio.save(pending.body, item.id)).toThrow('studio_stale');
  expect(draftWrite(draft, note.kind, changed)).toBeNull();
  const review = reviewDraft(draft, studio.library())!;
  expect(draft).toEqual({ revision: initial.revision, item, title: 'My title', body: '  My text\n' });
  expect(review.reload).toMatchObject({ revision: changed.revision, title: note.title, body: 'External' });
  expect(draftWrite(review.reload!, note.kind, changed)).toBeNull();
  expect(review.keep).toMatchObject({ revision: changed.revision, title: draft.title, body: draft.body });
  const overwrite = draftWrite(review.keep, note.kind, changed)!;
  expect(overwrite).toMatchObject({ method: 'PUT', path: 'entries/' + item.id, body: { revision: changed.revision } });

  const newest = other.save({ ...note, body: 'External again', revision: changed.revision }, item.id, 'mcp');
  expect(draftWrite(review.keep, note.kind, newest)).toBeNull();
  expect(() => studio.save(overwrite.body, item.id)).toThrow('studio_stale');
  expect(studio.library()).toEqual(newest);
});

test('an external deletion never silently turns an edit into a create', () => {
  const initial = studio.save({ ...note, revision: studio.library().revision });
  const item = initial.entries[0]!;
  const draft = { ...startDraft(initial.revision, item), body: 'Unsaved' };
  const removed = studio.remove(item.id, initial.revision);
  expect(draftWrite(draft, note.kind, removed)).toBeNull();
  const review = reviewDraft(draft, removed)!;
  expect(review.deleted).toBe(true);
  expect(review.reload).toBeUndefined();
  const request = draftWrite(review.keep, note.kind, removed)!;
  expect(request).toEqual({ method: 'POST', path: 'entries', body: { ...note, body: 'Unsaved', revision: removed.revision } });
  expect(studio.save(request.body).entries[0]!.id).not.toBe(item.id);
});

test('a new skill keeps both fields across an unrelated library change', () => {
  const draft = { ...startDraft(studio.library().revision), title: 'Summary', body: 'Use bullet points' };
  const changed = studio.save({ ...note, revision: draft.revision });
  expect(draftWrite(draft, 'skill', changed)).toBeNull();
  const review = reviewDraft(draft, changed)!;
  expect(review.deleted).toBe(false);
  expect(review.keep).toEqual({ ...draft, revision: changed.revision });
  expect(draftWrite(review.keep, 'skill', changed)?.body).toEqual({
    revision: changed.revision, title: draft.title, body: draft.body, kind: 'skill',
  });
});

test('a deleted entry comes back as it was, once', () => {
  const { entries: [item], revision } = studio.save({ ...note, revision: studio.library().revision }, undefined, 'mcp');
  studio.remove(item!.id, revision);
  expect(studio.library().entries).toEqual([]);
  expect(studio.restore(item!.id).entries).toEqual([item!]);
  expect(() => studio.restore(item!.id)).toThrow('not_found');
  expect(() => studio.restore(crypto.randomUUID())).toThrow('not_found');
});

test('putting an entry back respects the limit', () => {
  let library = studio.save({ ...note, revision: studio.library().revision });
  const { id } = library.entries[0]!;
  library = studio.remove(id, library.revision);
  for (let n = 0; n < 64; n++) library = studio.save({ ...note, title: `Note ${n}`, revision: library.revision });
  expect(() => studio.restore(id)).toThrow('studio_full');
  studio.remove(library.entries[0]!.id, library.revision);
  expect(studio.restore(id).entries).toHaveLength(64);
});
