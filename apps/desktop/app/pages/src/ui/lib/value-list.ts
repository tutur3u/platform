import { type ListKind, listKind, listLines, listWords } from '../../domain/value-lists';
import type { RecordValue } from '../types';
import { cutNames, nameOf } from './linked-names';

/** One value of a list. With a `title` it names a record, and `note` is what is said about it there. */
export interface ListedValue { name: string; title?: string; note?: string; /** A sentence that names records, as it is written. */ text?: string }
export interface ValueList { kind: ListKind; values: ListedValue[] }

/** How many of the names fit on one line of about so many letters. The last of them can be cut, and one is always shown. */
export function fitting(names: readonly string[], room: number) {
  /** What the frame of a badge takes, in letters, and the least that a name needs to say something. */
  const [frame, least] = [3, 10];
  let used = 0;
  let count = 0;
  while (count < names.length && (!count || used + frame + Math.min(least, names[count]!.length) <= room)) used += names[count++]!.length + frame;
  return count;
}

/** The values of a field that holds several, or nothing when it is a text like any other. */
export function valueList(collection: string | undefined, field: string, value: RecordValue | undefined): ValueList | null {
  if (typeof value !== 'string') return null;
  const kind = listKind(collection, field, value);
  if (!kind) return null;
  const words = (line: string): ListedValue[] => { const name = listWords(line); return name ? [{ name, ...(line.includes('[[') ? { text: line.trim() } : {}) }] : []; };
  if (kind === 'names') return { kind, values: listLines(kind, value).flatMap(words) };
  return { kind, values: cutNames(value).flatMap((piece): ListedValue[] => {
    const name = piece.kind === 'name' ? nameOf(piece.raw) : null;
    return name ? [{ name: name.shown, title: name.title, ...(name.note ? { note: name.note } : {}) }] : listLines(kind, piece.raw).flatMap(words);
  }) };
}
