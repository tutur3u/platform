import {
  change,
  localDay,
  totals,
  type Book,
  type Entry,
} from '../../shared/habits.ts';
import { minute } from '../../shared/pomodoro.ts';
import type {
  DayMinutes,
  HistoryItem,
  Session,
} from '../../shared/time-tracker.ts';

export type History = { sessions: Session[]; folded: DayMinutes[] };
export function byDay(starts: Iterable<number>): DayMinutes[] {
  const amounts = new Map<string, number>();
  for (const at of starts) {
    const day = localDay(new Date(at));
    amounts.set(day, (amounts.get(day) ?? 0) + 1);
  }
  return [...amounts].map(([day, minutes]) => ({ day, minutes }));
}
export function ordinary(id: string, start: number, end: number): Session {
  if (end - start < minute) throw new Error('Less than one minute');
  // Jump between local midnights, including on daylight saving days.
  const days: DayMinutes[] = [];
  let left = Math.floor((end - start) / minute);
  let cursor = start;
  while (left > 0) {
    const date = new Date(cursor);
    const day = localDay(date);
    const next = date.setHours(24, 0, 0, 0);
    const minutes = Math.min(
      left,
      Math.max(1, Math.ceil((next - cursor) / minute))
    );
    days.push({ day, minutes });
    cursor += minutes * minute;
    left -= minutes;
  }
  return { id, start, end, kind: 'timer', days };
}
export function append(history: History, session: Session): History {
  if (history.sessions.some((item) => item.id === session.id)) return history;
  const sessions = [...history.sessions, session];
  if (sessions.length <= 1000) return { sessions, folded: history.folded };
  const daily = new Map(
    history.folded.map(({ day, minutes }) => [day, minutes])
  );
  const first = sessions.reduce(
    (best, s, i) => (s.end < sessions[best]!.end ? i : best),
    0
  );
  const oldest = sessions.splice(first, 1)[0]!;
  for (const { day, minutes } of oldest.days)
    daily.set(day, (daily.get(day) ?? 0) + minutes);
  return {
    sessions,
    folded: [...daily].map(([day, minutes]) => ({ day, minutes })),
  };
}

const runId = (entry: Entry) =>
  entry.id.endsWith('-' + entry.day) ? entry.id.slice(0, -11) : entry.id;
const focusEntries = (book: Book) =>
  book.entries.filter((e) => e.habit === 'focus');
export function linkedIds(book: Book) {
  return new Set(focusEntries(book).map((entry) => entry.id));
}
export function credited(book: Book, id: string) {
  return book.entries.some((e) => e.habit === 'focus' && runId(e) === id);
}
/** Compute all days before the single Habits write. Null leaves the credit pending. */
export function credit(book: Book, session: Session, now: Date): Book | null {
  if (credited(book, session.id)) return book;
  const existing = totals(book, 'focus');
  if (
    session.days.some(
      ({ day, minutes }) =>
        day > localDay(now) || (existing.get(day) ?? 0) + minutes > 1440
    )
  )
    return null;
  let next = book;
  for (const { day, minutes } of session.days) {
    next = change(
      next,
      { type: 'add', habit: 'focus', day, value: minutes },
      now,
      session.id + '-' + day
    );
  }
  return next;
}
function grouped(book: Book) {
  const groups = new Map<string, Entry[]>();
  const last = new Map<string, Entry>();
  for (const entry of focusEntries(book)) {
    const key = runId(entry);
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
    last.set(entry.day, entry);
  }
  return { groups, last };
}
function lastDay(group: Entry[]) {
  return group.reduce((a, b) => (a.day > b.day ? a : b)).day;
}
export function undoLinked(book: Book, id: string, now: Date): Book {
  const { groups, last } = grouped(book);
  const group = groups.get(id);
  if (!group || group.some((e) => last.get(e.day) !== e))
    throw new Error('Changed');
  const next = change(
    book,
    { type: 'undo', habit: 'focus', day: lastDay(group) },
    now,
    id
  );
  const kept = new Set(next.entries.map((e) => e.id));
  if (
    book.entries.length - kept.size !== group.length ||
    group.some((e) => kept.has(e.id))
  )
    throw new Error('Unexpected undo');
  return next;
}
export function historyOf(book: Book, history: History): HistoryItem[] {
  const { groups, last } = grouped(book);
  const items: HistoryItem[] = [];
  for (const [id, group] of groups) {
    const first = group[0]!;
    items.push({
      id,
      day: lastDay(group),
      at: Date.parse(first.occurred_at),
      kind: first.operation === 'set' ? 'set' : 'habit',
      linked: true,
      minutes: group.reduce((sum, e) => sum + e.value, 0),
      undo: group.every((e) => last.get(e.day) === e),
    });
  }
  for (const s of history.sessions) {
    if (!groups.has(s.id))
      items.push({
        ...(s.kind === 'manual'
          ? { manual: { start: s.start, end: s.end, note: s.note ?? '' } }
          : {}),
        id: s.id,
        day: s.days.at(-1)!.day,
        at: s.end,
        kind: s.kind,
        minutes: s.days.reduce((sum, d) => sum + d.minutes, 0),
        linked: false,
        undo: true,
      });
  }
  for (const { day, minutes } of history.folded)
    items.push({
      id: day,
      day,
      minutes,
      at: 0,
      kind: 'daily',
      undo: false,
      linked: false,
    });
  return items.sort((a, b) => b.day.localeCompare(a.day) || b.at - a.at);
}
