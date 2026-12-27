import { plainLines, shorten } from '../../../domain/plain-text';
import { listInLine } from '../../../domain/value-lists';
import type { RecordData, StoredRecord } from '../../types';

export const notesId = 'default-notes';
export type NoteFields = { title: string; body: string; tags: string };

export function fields(data?: RecordData): NoteFields {
  return { title: String(data?.title ?? ''), body: String(data?.body ?? ''), tags: String(data?.tags ?? '') };
}

export function changed(a: NoteFields, b: NoteFields) {
  return a.title !== b.title || a.body !== b.body || a.tags !== b.tags;
}

/** Merge onto a fresh record so a notes edit cannot erase unrelated fields. */
export function mergeNote(original: StoredRecord, current: StoredRecord, draft: NoteFields): RecordData | null {
  if (original.collectionId !== notesId || current.collectionId !== notesId || original.id !== current.id ||
      changed(fields(original.data), fields(current.data))) return null;
  return { ...current.data, ...draft };
}

export function ready(dirty: boolean, title: string, saving: boolean, failed: boolean) {
  return dirty && !!title.trim() && !saving && !failed;
}

/** An untitled note is named after its first line, as on paper. */
export const titleOf = (note: NoteFields) => note.title.trim() || shorten(plainLines(note.body.slice(0, 2_000))[0] ?? '', 80);

/** The words shown under a title in the list. */
export function snippet(note: NoteFields) {
  const start = note.body.slice(0, 1_000);
  const list = listInLine(undefined, 'body', start);
  if (list) return shorten(list, 120);
  const lines = plainLines(start);
  return shorten((lines[0] === note.title.trim() ? lines.slice(1) : lines).join(' '), 120);
}
