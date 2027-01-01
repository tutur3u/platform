import type { Note } from '../../data/notes-api';
import type { TipTapNode } from '../../features/documents/editTypes';
import { childrenOf, wordsOf } from '../../features/notes/noteText';
import type { NoteReading } from '../../features/notes/NoteReadScreen';
import type { NoteAgeBucket, NoteSummary } from '../../features/notes/types';
import { getMessages, type Locale } from '../../l10n';
import { getZonedParts, parseTimestamp } from '../../logic/shared/zonedTime';

export interface NoteClock {
  readonly now: Date;
  readonly timeZone: string;
}

const PREVIEW_LENGTH = 200;
const MS_PER_DAY = 86_400_000;

export function toNoteSummary(
  note: Note,
  clock: NoteClock,
  locale: Locale
): NoteSummary {
  const { id, title, archived, locked } = note;
  const text = textOf(note, locale);
  return {
    id,
    title,
    archived,
    locked,
    preview: text.slice(0, PREVIEW_LENGTH),
    searchText: text,
    updatedLabel: changedLabel(note, clock, locale),
    ageBucket: ageBucket(note, clock),
  };
}

export function changedLabel(
  { updatedAt }: Note,
  { timeZone }: NoteClock,
  locale: Locale
): string {
  const at = parseTimestamp(updatedAt);
  return at
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone }).format(
        at
      )
    : '';
}

export function toNoteReading({ content, locked }: Note): NoteReading {
  if (locked) return { kind: 'locked' };
  if (!content) return { kind: 'unreadable' };
  const blocks = childrenOf(content as unknown as TipTapNode);
  // Someone opened it and left again: one empty line, or a few.
  const blank = blocks.every(
    (block) => block.type === 'paragraph' && childrenOf(block).length === 0
  );
  return { kind: 'blocks', blocks: blank ? [] : blocks };
}

const textOf = ({ content }: Note, locale: Locale): string =>
  content
    ? wordsOf(content as unknown as TipTapNode, getMessages(locale), false)
        .replace(/\s+/g, ' ')
        .trim()
    : '';

/** By the person's calendar days, as in `apps/mobile`. */
function ageBucket(
  { updatedAt }: Note,
  { now, timeZone }: NoteClock
): NoteAgeBucket {
  const at = parseTimestamp(updatedAt);
  if (!at) return 'older';
  const dayOf = (date: Date) => {
    const { year, month, day } = getZonedParts(date, timeZone);
    return Date.UTC(year, month - 1, day) / MS_PER_DAY;
  };
  const age = dayOf(now) - dayOf(at);
  if (age <= 0) return 'today';
  if (age === 1) return 'yesterday';
  if (age < 7) return 'previous7Days';
  return age < 30 ? 'previous30Days' : 'older';
}
