import type { QueryClient } from '@tanstack/react-query';
import type { ListedEvent } from '../../../../../src/page/api';
import type { CalendarPeriod, CalendarReader } from '../../../../../src/page/calendar';
import { dayOf, daysBetween, monthOf, weekOf } from '../../../../../src/page/dates';
import type { Text } from '../../../../../src/page/text';
import type { Source } from '../../../../../src/shared/places/contract';
import { eventsIn, previousEvents } from './workspace-events';

type Range = Pick<CalendarPeriod, 'from' | 'to'>;
type Copy = { at: number; events: ListedEvent[]; missing?: Set<number> };
type First = Parameters<typeof weekOf>[1];

function month(day: Date, first: First): Range {
  const start = weekOf(monthOf(day), first);
  const weeks = Math.ceil(daysBetween(start, monthOf(day, 1)) / 7);
  return { from: +start, to: +dayOf(start, 7 * weeks) };
}

function week(day: Date): Range {
  return { from: +day, to: +dayOf(day, 7) };
}

function oneDay(day: Date): Range {
  return { from: +day, to: +dayOf(day, 1) };
}

export function neighbours({ from, to }: Range, first: First): Range[] {
  const start = new Date(from);
  if (+dayOf(start, 1) === to) return [oneDay(dayOf(start, -1)), oneDay(new Date(to))];
  if (+dayOf(start, 7) === to) return [week(dayOf(start, -7)), week(new Date(to))];
  // The second week always belongs to the month, even with leading days.
  const inside = dayOf(start, 7);
  return [-1, 1].map(step => month(monthOf(inside, step), first));
}

const overlaps = ({ from, to }: Range, event: ListedEvent) =>
  Number(event.start) < to && (Number(event.end) > from ||
    (event.start === event.end && Number(event.start) === from));

/** The longer ranges a day or a week may already be saved in. */
function enclosing({ from, to }: Range, first: First): Range[] | null {
  const start = new Date(from);
  if (+dayOf(start, 1) === to) return [week(weekOf(start, first)), month(start, first)];
  if (+dayOf(start, 7) !== to) return null;
  const last = dayOf(start, 6);
  const days = start.getMonth() === last.getMonth() ? [start] : [start, last];
  return days.map(day => month(day, first));
}

/** A week can straddle two months. A month may have just a few known weeks. */
export async function coveringCopy(source: Source, range: Range, first: First): Promise<Copy | null> {
  if (!source.before) return null;
  const { from, to } = range;
  const exact = await previousEvents(source, from, to);
  if (exact) return exact;
  const longer = enclosing(range, first);
  if (longer) {
    for (const part of longer) {
      const copy = await previousEvents(source, part.from, part.to);
      if (copy) return { at: copy.at, events: copy.events.filter(event => overlaps(range, event)) };
    }
    return null;
  }
  const weeks: Range[] = [];
  for (let day = new Date(from); +day < to; day = dayOf(day, 7)) weeks.push(week(day));
  const copies = await Promise.all(weeks.map(part =>
    previousEvents(source, part.from, part.to)));
  const missing = new Set<number>();
  const byId = new Map<string, ListedEvent>();
  let at = Infinity;
  for (const [index, part] of weeks.entries()) {
    const copy = copies[index];
    if (!copy) {
      for (let day = new Date(part.from); +day < part.to; day = dayOf(day, 1))
        missing.add(+day);
      continue;
    }
    at = Math.min(at, copy.at);
    for (const event of copy.events) byId.set(event.id, event);
  }
  return Number.isFinite(at) ? { at, events: [...byId.values()], missing } : null;
}

/** Only the foreground range determines the grid's loading and failure states. */
export function periodReader(
  source: Source,
  client: QueryClient,
  first: First,
  t: Text,
  status: CalendarReader['status'],
  mounted: () => boolean,
): CalendarReader['period'] {
  let opening = true;
  let warming = Promise.resolve();
  const keyOf = ({ from, to }: Range) => ['calendar-period', source.place.word, from, to];
  const fetchPeriod = (range: Range, redraw = false) => {
    const { from, to } = range;
    const queryKey = keyOf(range);
    return client.fetchQuery({
      queryKey,
      queryFn: () => eventsIn(source, from, to, t),
      staleTime: redraw && Array.isArray(client.getQueryData(queryKey)) ? Infinity : 0,
      gcTime: 60_000,
      retry: false,
    }).catch(() => t.eventsUnavailable);
  };
  return async request => {
    const { ahead, from, to, grid, side, background } = request;
    const current = () => mounted() && request.current();
    const included = from <= ahead.from && to >= ahead.to;
    // Start the visible read before the sidebar. A local lookup and the website
    // can race. A completed fresh answer always wins.
    const saved = coveringCopy(source, request, first);
    const read = async (range: Range, previous: Promise<Copy | null>) => {
      const redraw = opening && Array.isArray(client.getQueryData(keyOf(range)));
      const copy = redraw ? await previous : null;
      if (!current()) return t.eventsUnavailable;
      return fetchPeriod(range, !!copy && !copy.missing);
    };
    const visible = read(request, saved);
    const next = included ? null : read(ahead, previousEvents(source, ahead.from, ahead.to));
    opening = false;
    let denied = false;
    if (!background) side(null);
    if (next) void next.then(answer => {
      if (!current() || denied) return;
      if (typeof answer === 'string') side(null, answer);
      else side(answer);
    });

    let settled = false;
    if (!background) void saved.then(prior => {
      if (settled || !current() || !prior) return;
      grid(prior.events, prior.missing);
      status({ at: prior.at });
    });
    const result = await visible;
    settled = true;
    if (!current()) return;
    if (typeof result === 'string') {
      const transient = [t.calendarOffline, t.eventsUnavailable, t.calendarStopped].includes(result);
      denied = !transient;
      if (included || denied) side(null, result);
      const prior = transient ? await saved : null;
      if (!current()) return;
      if (prior) {
        grid(prior.events, prior.missing, true);
        status({ at: prior.at, error: result });
      } else {
        grid([]);
        status({ error: result });
      }
      return;
    }
    grid(result);
    status(result.length ? 'ready' : 'empty');
    if (included) side(result.filter(event => overlaps(ahead, event)));
    if (background) return;

    // Let the visible grid paint first. Navigation retires queued reads.
    warming = warming.then(async () => {
      await new Promise(resolve => setTimeout(resolve, 180));
      for (const part of neighbours(request, first)) {
        if (!current()) return;
        const saved = await previousEvents(source, part.from, part.to);
        if (!current()) return;
        if (saved) continue;
        const reply = await fetchPeriod(part);
        if (typeof reply === 'string') return;
      }
    });
  };
}
