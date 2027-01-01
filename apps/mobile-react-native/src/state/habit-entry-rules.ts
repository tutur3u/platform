import { type HabitEntryContent, sameContent } from '../data/habits-api';
import type { WaitingEntry } from '../data/kept-entries';
import type { HabitDetailResponse, HabitEntry } from '../logic/habits';
import { isCopyOf } from './undone-entries';

/** The server lists this many entries of a habit at most. */
export const LISTED_ENTRIES = 50;

/** An entry that left the phone, and everything that was sent of it. */
export type SentEntry = Pick<
  WaitingEntry,
  'key' | 'content' | 'loggedAt' | 'sent'
>;

/** A new entry that the form is logging. */
export interface PendingEntry {
  readonly key: string;
  readonly content: HabitEntryContent;
  readonly loggedAt: string;
  /** The server may have it, so its content and its time are fixed. */
  readonly sent: boolean;
  /** So far no attempt got as far as logging it. */
  readonly turnedAway?: boolean;
}

/**
 * The key of `before` when only the server can say what became of it. An entry
 * with the same values can be another device's, and the one that was sent can
 * still arrive.
 */
export function keyToSettle(
  content: HabitEntryContent,
  theirs: HabitEntry | undefined,
  before: SentEntry | null
): string | null {
  if (!before) return null;
  const isDone =
    theirs !== undefined &&
    sameContent(theirs, content) &&
    isCopyOf(theirs, { loggedAt: before.loggedAt, content });
  const isReplaced = before.sent.some((known) => !sameContent(known, content));
  return !isDone && (theirs || isReplaced) ? before.key : null;
}

export const oneADay = ({ tracker }: HabitDetailResponse) =>
  tracker.trackingMode === 'daily_summary';

export const onDay = (entry: HabitEntry, day: string) =>
  entry.entryDate.slice(0, 10) === day;

/** The entry already has everything that `content` would log. */
export function says(
  entry: HabitEntry,
  { values, note, tags }: HabitEntryContent
) {
  return (
    !note &&
    tags.length === 0 &&
    Object.entries(values).every(
      ([key, value]) =>
        value === null ||
        JSON.stringify(entry.values[key]) === JSON.stringify(value)
    )
  );
}

/** One from further back than the list, which the person decided about. */
export const shownBefore = (
  { entryDate }: HabitEntryContent,
  { entries }: HabitDetailResponse,
  shown: HabitEntry | null | undefined
): HabitEntry | undefined =>
  shown && entries.length >= LISTED_ENTRIES && onDay(shown, entryDate)
    ? shown
    : undefined;
