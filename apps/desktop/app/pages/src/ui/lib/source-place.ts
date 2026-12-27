import type { AskSource } from '../../generate/ask-context';
import type { Place } from '../../previews/passage';
import { documentOf, passageText } from '../../retrieval/document';
import type { Collection, StoredRecord } from '../types';

/** What the address of a record carries along when it was opened from an answer or from Search. */
export interface OpenedAt { record: string; passage?: AskSource['passage']; /** A line of it that fits the answer, for when the passage says nothing. */ line?: string; typed?: string }

declare module '@tanstack/react-router' {
  interface HistoryState { place?: OpenedAt }
}

/** Where a record opens: at what was looked for, at the passage that was cited, or at the line of it that fits the answer. */
export function placeIn(record: StoredRecord, collection: Collection, opened: OpenedAt | undefined): Place | undefined {
  if (opened?.record !== record.id) return undefined;
  if (opened.typed) return { text: opened.typed, typed: true };
  return passageIn(record, collection, opened) ?? (opened.line ? { text: opened.line, typed: false } : undefined);
}

/** The part of a file's text that was cited. Undefined when the record is another one by now, or when all of it was cited. */
function passageIn(record: StoredRecord, collection: Collection, opened: OpenedAt): Place | undefined {
  const [passage, text] = [opened.passage, String(record.data.text ?? '')];
  if (!passage || !text || !passageText(record, collection, passage)) return undefined;
  // The passage was counted in all fields of the record, one after the other.
  const all = documentOf(record, collection).text;
  const before = all.indexOf(text.slice(0, 2_000));
  if (before < 0) return undefined;
  const [start, end] = [Math.max(0, passage.start - before), Math.min(text.length, passage.end - before)];
  return end <= start || end - start > text.length * 0.8 ? undefined : { text: text.slice(start, end), typed: false };
}
