import { RRuleTemporal } from 'rrule-temporal';
import { type Repeat, type Rule, ruleText, WEEKDAYS, within } from './repeat';

/** Server only: the library is large, and the interface asks for the days it shows. */
const systemZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const KEPT = 500;
/** Repeats of records, already read. Erasing a record empties it. */
export const rules = new Map<string, RRuleTemporal | null>();

function library(repeat: Repeat, zone: string) {
  const start = repeat.start.replaceAll('-', '');
  // Days are counted without a time zone. Hours and minutes pass in the person's own, so a clock change is counted.
  const text = within(repeat)
    ? `DTSTART;TZID=${zone}:${start}T${repeat.time ?? '0000'}00\nRRULE:${ruleText({ ...repeat, until: undefined })}`
    : `DTSTART;VALUE=DATE:${start}\nRRULE:${ruleText(repeat)}`;
  let rule = rules.get(text);
  if (rule === undefined) {
    try { rule = new RRuleTemporal({ rruleString: text }); } catch { rule = null; }
    if (rules.size >= KEPT) rules.clear();
    rules.set(text, rule);
  }
  return rule;
}

/** The moment a day begins in a time zone. */
function midnight(day: string, zone: string) {
  const wall = Date.parse(`${day}T00:00:00Z`);
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const offset = (time: number) => {
    const part = Object.fromEntries(format.formatToParts(time).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(part.year!, part.month! - 1, part.day, part.hour, part.minute, part.second) - time;
  };
  return wall - offset(wall - offset(wall));
}
export function addDays(day: string, n: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}

/** The first day of the rule itself on or after `day`, before anything was skipped or moved. */
function ruleDay(repeat: Repeat, day: string, zone: string) {
  try {
    const rule = library(repeat, zone);
    const next = rule?.next(new Date(within(repeat) ? midnight(day, zone) : Date.parse(`${day}T00:00:00Z`)), true)?.toString().slice(0, 10);
    // A rule that never comes true, such as 30 February, makes the library give up.
    return next && !(repeat.until && next > repeat.until) ? next : null;
  } catch { return null; }
}

/** The first day it falls on, `day` included. Null when there is none left. */
export function onOrAfter(repeat: Repeat, day: string, zone = systemZone()): string | null {
  const skipped = new Set(repeat.skipped);
  let next = ruleDay(repeat, day, zone);
  while (next && skipped.has(next)) next = ruleDay(repeat, addDays(next, 1), zone);
  const moved = repeat.moved.find((item) => item >= day);
  return moved && (!next || moved < next) ? moved : next;
}
export const after = (repeat: Repeat, day: string, zone?: string) => onOrAfter(repeat, addDays(day, 1), zone);
export const fallsOn = (repeat: Repeat, day: string, zone?: string) => onOrAfter(repeat, day, zone) === day;

/** Every day it falls on between two days, both included. One entry a day, however often it repeats within it. */
export function daysBetween(repeat: Repeat, from: string, to: string, limit = 400, zone?: string) {
  const days: string[] = [];
  for (let day = onOrAfter(repeat, from, zone); day && day <= to && days.length < limit; day = after(repeat, day, zone)) days.push(day);
  return days;
}

/** For repeats within a day: the next one after now, as a day and a time where the person is. */
export function nextTime(repeat: Repeat, now: number, zone = systemZone()) {
  if (!within(repeat)) return null;
  try {
    const next = library(repeat, zone)?.next(new Date(now))?.toString();
    return next && !(repeat.until && next.slice(0, 10) > repeat.until) ? { day: next.slice(0, 10), time: next.slice(11, 16) } : null;
  } catch { return null; }
}

/**
 * A rule and the day it starts on. The first day is always one it falls on, as the standard asks, so a rule for
 * Fridays given a Wednesday starts that Friday. Null when no such day exists.
 */
export function startOn(rule: Rule, day: string, time?: string, zone?: string): Repeat | null {
  const [, month, date] = day.split('-').map(Number) as [number, number, number];
  // 29 February every year is the last day of February, not every fourth year.
  const leap = rule.freq === 'YEARLY' && month === 2 && date === 29 && !rule.days.length && !rule.monthDays.length && !rule.months.length;
  const repeat: Repeat = { ...rule, ...(leap && { months: [2], monthDays: [-1] }), start: day, ...(time && within(rule) && { time }), skipped: [], moved: [] };
  const first = onOrAfter(repeat, day, zone);
  return first ? { ...repeat, start: first } : null;
}

/** The same rule when its first day is moved: "every Tuesday" moved to a Wednesday becomes every Wednesday. */
export function restart(repeat: Repeat, day: string, time?: string): Repeat | null {
  const weekday = (at: string) => WEEKDAYS[(new Date(`${at}T00:00:00Z`).getUTCDay() + 6) % 7]!;
  const own = repeat.days.length === 1 && repeat.days[0] === weekday(repeat.start);
  const date = repeat.monthDays.length === 1 && repeat.monthDays[0] === Number(repeat.start.slice(8));
  const month = repeat.months.length === 1 && repeat.months[0] === Number(repeat.start.slice(5, 7));
  return startOn({
    ...repeat, days: own ? [weekday(day)] : repeat.days, monthDays: date ? [Number(day.slice(8))] : repeat.monthDays, months: month ? [Number(day.slice(5, 7))] : repeat.months,
  }, day, time);
}
