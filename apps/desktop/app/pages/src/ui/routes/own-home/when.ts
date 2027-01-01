import type { HomeEvent, HomeTask } from '../../../../../src/shared/home';
import type { MessageKey } from '../../i18n/en';
import { dateLocale } from '../../lib/dates';

/** The greeting for this hour of the day. */
export function greetingAt(now: Date): MessageKey {
  const hour = now.getHours();
  if (hour >= 4 && hour < 12) return 'ownHome.morning';
  return hour >= 12 && hour < 18 ? 'ownHome.afternoon' : 'ownHome.evening';
}

type When = { all: true } | { until: string } | { from: string; to: string };

/** Calendar supplies start order. Keep the next timed event in view even
 * on days with several all-day events or overlapping meetings. */
export function agendaFor(rows: HomeEvent[], now: Date) {
  const earlier: HomeEvent[] = [];
  const allDay: HomeEvent[] = [];
  const current: HomeEvent[] = [];
  const upcoming: HomeEvent[] = [];
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const tomorrow = new Date(day);
  tomorrow.setDate(day.getDate() + 1);
  for (const event of rows) {
    const from = new Date(event.start);
    const to = new Date(event.end);
    if (to <= now) earlier.push(event);
    else if (from <= day && to >= tomorrow) allDay.push(event);
    else if (from <= now) current.push(event);
    else upcoming.push(event);
  }
  const next = upcoming[0];
  const rest = [...upcoming.slice(1), ...allDay];
  const first = next ? [...current, next] : current;
  const space = Math.max(0, 4 - first.length);
  return {
    first: [...first, ...rest.slice(0, space)],
    more: rest.slice(space),
    earlier,
    current,
    next,
  };
}

/** These counts describe only the rows Home received. */
export function tasksFor(rows: HomeTask[], now: Date) {
  const open: HomeTask[] = [];
  const overdue: HomeTask[] = [];
  for (const task of rows) {
    if (task.due && new Date(task.due) < now) overdue.push(task);
    else open.push(task);
  }
  return { open, overdue };
}

/** When an event is, as seen from this day. Many last longer than a day. */
export function whenOf(
  { start, end }: Pick<HomeEvent, 'start' | 'end'>,
  now: Date,
  language: string,
  /** How this Mac writes a time, if somebody has chosen that. */
  write?: (at: Date) => string
): When {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const next = new Date(day);
  next.setDate(next.getDate() + 1);
  const [from, to] = [new Date(start), new Date(end)];
  const isEarlier = from <= day;
  if (isEarlier && to >= next) return { all: true };
  const time = new Intl.DateTimeFormat(dateLocale(language), {
    hour: '2-digit',
    minute: '2-digit',
  });
  const show = write ?? ((at: Date) => time.format(at));
  return from < day
    ? { until: show(to) }
    : { from: show(from), to: show(to) };
}

/** When a task is due, as seen from this day. */
export function dueOf(
  due: string,
  now: Date,
  language: string
): { isLate: boolean; day: string | null } {
  const at = new Date(due);
  const isToday = at.toDateString() === now.toDateString();
  const day = new Intl.DateTimeFormat(dateLocale(language), {
    day: 'numeric',
    month: 'short',
  });
  return { isLate: at < now, day: isToday ? null : day.format(at) };
}
