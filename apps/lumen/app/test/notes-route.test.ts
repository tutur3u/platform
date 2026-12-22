import { expect, test } from 'bun:test';
import { changed, fields, mergeNote, notesId, ready } from '../src/ui/routes/notes/draft';

const note = { id: 'workshop', collectionId: notesId, createdAt: 1, updatedAt: 2,
  data: { title: 'Workshop', body: '## Agenda', tags: 'draft', extra: 'old' } };
const initial = fields(note.data);
const draft = { ...initial, body: '**Read** [[Agenda]]', tags: 'workshop, planning' };

test('Markdown and wikilinks round-trip and unrelated updates survive autosave', () => {
  const latest = { ...note, data: { ...note.data, extra: 'new' } };
  const result = mergeNote(note, latest, draft);
  expect(result).toEqual({ ...draft, extra: 'new' });
  expect(fields(result!)).toEqual(draft);
});

test('stale edits and mismatched identities never overwrite another note', () => {
  for (const delta of [{ title: 'Changed' }, { body: 'New' }, { tags: 'new' }]) {
    expect(mergeNote(note, { ...note, data: { ...note.data, ...delta } }, draft)).toBeNull();
  }
  expect(mergeNote(note, { ...note, id: 'other' }, draft)).toBeNull();
  expect(mergeNote(note, { ...note, collectionId: 'other' }, draft)).toBeNull();
  expect(mergeNote({ ...note, collectionId: 'other' }, note, draft)).toBeNull();
});

test('later typing stays dirty and failed writes are not replayed', () => {
  expect(changed(draft, initial)).toBe(true);
  expect(changed(draft, draft)).toBe(false);
  expect(ready(true, 'Workshop', false, false)).toBe(true);
  expect(ready(false, 'Workshop', false, false)).toBe(false);
  expect(ready(true, ' ', false, false)).toBe(false);
  expect(ready(true, 'Workshop', true, false)).toBe(false);
  expect(ready(true, 'Workshop', false, true)).toBe(false);
});
