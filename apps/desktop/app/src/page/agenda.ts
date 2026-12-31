import { DAY_MS, dayOf, isoDate } from './dates.ts';

/** What the calendar needs to know of an event. */
export type Timed = {
  id: string;
  first: string | null;
  last: string | null;
  start: number | null;
  end: number | null;
};
export type Block<E> = {
  event: E;
  /** 1 is midnight; one step is a quarter of an hour, 96 make a day. */
  from: number;
  span: number;
  /** "2/3": the second of three events side by side. */
  lane: string;
};
export type DayPlan<E> = { whole: E[]; blocks: Block<E>[] };

const QUARTERS = 96;
/** One line of writing needs half an hour of height. */
const SHORTEST = 2;
/** The numbers of lanes that twelve columns can hold. */
const LANES = [1, 2, 3, 4, 6, 12];

const quarter = (at: Date) => at.getHours() * 4 + at.getMinutes() / 15;

/** An event of a day or longer stands on top, like the ones all day. */
export const isWhole = ({ first, start, end }: Timed): boolean =>
  first !== null || Number(end) - Number(start) >= DAY_MS;

function touches(event: Timed, day: Date): boolean {
  const date = isoDate(day);
  if (event.first !== null)
    return event.first <= date && date <= String(event.last);
  return (
    Number(event.start) < dayOf(day, 1).getTime() &&
    (Number(event.end) > day.getTime() ||
      (event.start === event.end && event.start === day.getTime()))
  );
}

function blockOf<E extends Timed>(event: E, day: Date) {
  const [start, end] = [new Date(event.start ?? 0), new Date(event.end ?? 0)];
  const begins = start < day ? 0 : Math.floor(quarter(start));
  const ends = end >= dayOf(day, 1) ? QUARTERS : Math.ceil(quarter(end));
  // Also in the night when the clocks go back, an end is after its start.
  const span = Math.max(SHORTEST, ends - begins);
  const from = Math.min(begins, QUARTERS - span);
  return { event, from: from + 1, span };
}

/** Events that overlap stand side by side, each group with its own lanes. */
function inLanes<E>(blocks: Omit<Block<E>, 'lane'>[]): Block<E>[] {
  const done: Block<E>[] = [];
  let group: { block: Omit<Block<E>, 'lane'>; lane: number }[] = [];
  /** The first free quarter of each lane. */
  let free: number[] = [];
  const close = () => {
    const of = LANES.find((lanes) => lanes >= free.length) ?? 12;
    for (const { block, lane } of group)
      done.push({ ...block, lane: `${Math.min(lane + 1, of)}/${of}` });
    group = [];
    free = [];
  };
  for (const block of blocks) {
    if (free.every((end) => end <= block.from)) close();
    const found = free.findIndex((end) => end <= block.from);
    const lane = found < 0 ? free.length : found;
    free[lane] = block.from + block.span;
    group.push({ block, lane });
  }
  close();
  return done;
}

/** What stands on one day, from its midnight on. */
export function planOf<E extends Timed>(events: E[], day: Date): DayPlan<E> {
  const here = events.filter((event) => touches(event, day));
  const blocks = here
    .filter((event) => !isWhole(event))
    .map((event) => blockOf(event, day))
    .sort((a, b) => a.from - b.from || b.span - a.span);
  return { whole: here.filter(isWhole), blocks: inLanes(blocks) };
}
