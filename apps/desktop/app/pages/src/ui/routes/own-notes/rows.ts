import type { Row } from './calls';

export type Tab = 'inbox' | 'archive';
export interface Shown extends Row {
  /** Where it was found, if it isn't the list that is open. */ elsewhere: boolean;
}

/** The rows of one list, or what was found in both. */
export function rowsOf(
  all: Row[],
  tab: Tab,
  found?: Pick<Row, 'id' | 'name' | 'line'>[]
): Shown[] {
  const isIn = ({ archived }: Pick<Row, 'archived'>) =>
    (archived === 1) === (tab === 'archive');
  if (!found)
    return all.filter(isIn).map((row) => ({ ...row, elsewhere: false }));
  const known = new Map(all.map((row) => [row.id, row]));
  return found.map((row) => {
    const whole = known.get(row.id);
    return {
      ...row,
      line: row.line || whole?.line || '',
      archived: whole?.archived ?? 0,
      changed_at: whole?.changed_at ?? 0,
      elsewhere: whole ? !isIn(whole) : false,
    };
  });
}

/** Writes when a note was changed: today a time, this year a day, before that with the year. */
export function whenIn(language: string, now = Date.now()) {
  const today = new Date(now);
  const write = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(language, options);
  const time = write({ hour: '2-digit', minute: '2-digit' });
  const day = write({ day: 'numeric', month: 'short' });
  const long = write({ day: 'numeric', month: 'short', year: 'numeric' });
  return (at: number): string => {
    if (!at) return '';
    const then = new Date(at);
    if (then.toDateString() === today.toDateString()) return time.format(then);
    const isYear = then.getFullYear() === today.getFullYear();
    return (isYear ? day : long).format(then);
  };
}
export const whenOf = (at: number, language: string, now = Date.now()) =>
  whenIn(language, now)(at);

/**
 * Whether closing or discarding a note should move the keyboard.
 * Moves when the focus was inside that note, or when the person closed it
 * themselves and nothing else took focus; stays put when it vanished on its
 * own while the keyboard was outside.
 */
export function shouldFocusAfterClose({
  wasInNote,
  byPerson,
  onBody,
}: {
  wasInNote: boolean;
  byPerson: boolean;
  onBody: boolean;
}): boolean {
  return wasInNote || (byPerson && onBody);
}

/** Which status text matches a finished search count. */
export function foundKey(count: number, limit: number) {
  if (count === 0) return 'ownNotes.noMatch' as const;
  if (count >= limit) return 'ownNotes.mostFound' as const;
  return count === 1
    ? ('ownNotes.foundOne' as const)
    : ('ownNotes.found' as const);
}
