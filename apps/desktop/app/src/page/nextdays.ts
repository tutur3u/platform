import type { SideEnd, SideList, SideRow } from '../shared/side/list.ts';
import { isWhole } from './agenda.ts';
import type { ListedEvent } from './api.ts';
import {
  clock,
  dayOf,
  daysBetween,
  fromIso,
  isoDate,
  type Language,
  shortDate,
} from './dates.ts';
import { hueOf } from './panel.ts';
import type { Text } from './text.ts';

/** Today and the six days after it. */
const DAYS = 7;

type InSide = {
  /** What `aheadOf` asked for. Null until it was read. */
  events: ListedEvent[] | null;
  /** The event that is open on the page. */
  open: string | null;
};
type Words = { t: Text; language: Language; now: Date };

/** The days of the list, as the store wants them. They begin today. */
export function aheadOf(now: Date) {
  const [from, to] = [dayOf(now), dayOf(now, DAYS)];
  return {
    from: from.getTime(),
    to: to.getTime(),
    first: isoDate(from),
    last: isoDate(dayOf(now, DAYS - 1)),
  };
}

const beginOf = ({ first, start }: ListedEvent): Date =>
  first === null ? new Date(Number(start)) : fromIso(first);
/** The last moment that belongs to it. An event until midnight ends that day. */
const lastOf = ({ last, start, end }: ListedEvent): Date =>
  last === null
    ? new Date(Math.max(Number(start), Number(end) - 1))
    : fromIso(last);

/** The next days of the calendar, as the sidebar of the window shows them. */
export function calendarSide(
  { events, open }: InSide,
  { t, language, now }: Words
): SideList {
  const dayName = (at: Date) => {
    const ahead = daysBetween(now, at);
    if (ahead === 0) return t.today;
    return ahead === 1 ? t.tomorrow : shortDate(at, language, now);
  };
  /** Whole words also name the day: the keyboard goes past the headings. */
  const endOf = (event: ListedEvent): SideEnd => {
    const [begin, last] = [beginOf(event), lastOf(event)];
    const isOneDay = daysBetween(begin, last) === 0;
    const days = isOneDay
      ? dayName(begin)
      : `${dayName(begin)} – ${dayName(last)}`;
    if (event.first !== null)
      return { shown: t.allDay, said: `${days}, ${t.allDay}` };
    const [from, to] = [clock(begin), clock(new Date(Number(event.end)))];
    const said = isOneDay
      ? `${days}, ${from}–${to}`
      : `${dayName(begin)} ${from} – ${dayName(new Date(Number(event.end)))} ${to}`;
    if (isWhole(event)) return { shown: t.allDay, said };
    // It began last night, so only its end is a time of today.
    return { shown: daysBetween(begin, now) > 0 ? `–${to}` : from, said };
  };

  const days = Array.from({ length: DAYS }, (): ListedEvent[] => []);
  for (const event of events ?? []) {
    // What was read before midnight may be over by now.
    if (daysBetween(now, lastOf(event)) < 0) continue;
    // Each stands there once: an event that is under way belongs to today.
    days[Math.max(0, daysBetween(now, beginOf(event)))]?.push(event);
  }
  const groups = days.flatMap((some, ahead) => {
    if (some.length === 0) return [];
    const rows = some
      .sort(
        (a, b) =>
          Number(isWhole(b)) - Number(isWhole(a)) ||
          beginOf(a).getTime() - beginOf(b).getTime()
      )
      // No menu: its dots would hide the time under the mouse.
      .map((event): SideRow => ({
        id: event.id,
        text: event.title.trim() || t.noTitle,
        colour: hueOf(event.colour),
        end: endOf(event),
      }));
    return [{ id: `day-${ahead}`, text: dayName(dayOf(now, ahead)), rows }];
  });
  return {
    app: 'calendar',
    name: t.calendar,
    create: { id: 'add', text: t.addNewEvent },
    isLoading: events === null,
    message:
      events !== null && groups.length === 0
        ? { text: t.nothingAhead }
        : undefined,
    groups,
    selected:
      open && groups.some(({ rows }) => rows.some(({ id }) => id === open))
        ? open
        : undefined,
  };
}
