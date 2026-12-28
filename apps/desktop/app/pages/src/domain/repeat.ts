import type { Birthday } from './birthday';
import type { Field } from './fields';

/**
 * A repeat as it is stored: lines of RFC 5545, the form calendars exchange. EXDATE holds skipped days and RDATE the
 * days they moved to. Days are the person's own days, so a clock change never moves them.
 */
export const REPEAT: Field = { key: 'repeat', label: 'Repeat', type: 'text' };
/** The built-in datasets whose records can repeat, and the field that holds their day. */
export const REPEATS: Record<string, string> = { 'default-tasks': 'due_date', 'default-events': 'start_date' };
/** The day a task or event has now. */
export function dayOfRecord(collectionId: string, data: Record<string, unknown>) {
  const key = REPEATS[collectionId];
  const day = key && data[key];
  return typeof day === 'string' && day ? day : undefined;
}
export const isRepeat = (collection: { id: string } | undefined, field: Field) => Boolean(collection && REPEATS[collection.id]) && field.key === REPEAT.key && field.type === 'text';

export const FREQS = ['MINUTELY', 'HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const;
export type Freq = (typeof FREQS)[number];
export const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
export const WORKDAYS = 'MO,TU,WE,TH,FR';

export interface Rule {
  freq: Freq; interval: number;
  /** MO, 1MO for the first Monday, -1FR for the last Friday. */
  days: string[]; monthDays: number[]; months: number[]; positions: number[];
  count?: number;
  /** The last day it may fall on. */
  until?: string;
  weekStart?: string;
}
export interface Repeat extends Rule {
  /** The day it counts from. */
  start: string;
  /** HHMM, only for repeats within a day. */
  time?: string;
  skipped: string[]; moved: string[];
  /** The day the last one was marked as done. */
  done?: string;
}

export const within = (rule: Pick<Rule, 'freq'>) => rule.freq === 'MINUTELY' || rule.freq === 'HOURLY';
const compact = (day: string) => day.replaceAll('-', '');
function dayFrom(text: string | undefined) {
  const parts = /^(\d{4})(\d{2})(\d{2})(?:T\d{6}Z?)?$/.exec(text ?? '');
  if (!parts) return null;
  const day = `${parts[1]}-${parts[2]}-${parts[3]}`;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(+date) && date.toISOString().startsWith(day) ? day : null;
}
const PARTS = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS', 'WKST']);

/** The parts of an RRULE Lumen can carry out and explain. Null for anything else, so nothing is half understood. */
export function parseRule(text: string): Rule | null {
  const parts = new Map<string, string>();
  for (const part of text.trim().toUpperCase().replace(/^RRULE:/, '').replace(/;$/, '').split(';')) {
    const [name, value, rest] = part.split('=');
    if (!name || !value || rest !== undefined || !PARTS.has(name) || parts.has(name)) return null;
    parts.set(name, value);
  }
  const whole = (value: string | undefined, low: number, high: number) => value !== undefined && /^[+-]?\d{1,4}$/.test(value) && Number(value) >= low && Number(value) <= high && Number(value) !== 0 ? Number(value) : null;
  const list = (name: string, low: number, high: number) => {
    const all = parts.get(name)?.split(',').map((value) => whole(value, low, high)) ?? [];
    return all.includes(null) ? null : [...new Set(all as number[])];
  };
  const freq = FREQS.find((item) => item === parts.get('FREQ'));
  const interval = parts.has('INTERVAL') ? whole(parts.get('INTERVAL'), 1, 1_000) : 1;
  const count = parts.has('COUNT') ? whole(parts.get('COUNT'), 1, 9_999) : undefined;
  const until = parts.has('UNTIL') ? dayFrom(parts.get('UNTIL')) : undefined;
  const days = [...new Set(parts.get('BYDAY')?.split(',') ?? [])];
  const [monthDays, months, positions] = [list('BYMONTHDAY', -31, 31), list('BYMONTH', 1, 12), list('BYSETPOS', -366, 366)];
  const weekStart = parts.get('WKST');
  if (!freq || !interval || count === null || until === null || !monthDays || !months || !positions) return null;
  if (count !== undefined && until !== undefined) return null;
  if (!days.every((day) => /^(?:[+-]?[1-5])?(?:MO|TU|WE|TH|FR|SA|SU)$/.test(day))) return null;
  if (days.some((day) => day.length > 2) && freq !== 'MONTHLY' && freq !== 'YEARLY') return null;
  if (monthDays.length && freq === 'WEEKLY') return null;
  if (positions.length && !days.length && !monthDays.length) return null;
  if (weekStart && !WEEKDAYS.some((day) => day === weekStart)) return null;
  return { freq, interval, days: days.map((day) => day.replace('+', '')), monthDays, months, positions, count, until, weekStart };
}

/** The rule alone, always written the same way, so two equal rules are equal text. */
export function ruleText(rule: Rule) {
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.months.length) parts.push(`BYMONTH=${rule.months.join(',')}`);
  if (rule.monthDays.length) parts.push(`BYMONTHDAY=${rule.monthDays.join(',')}`);
  if (rule.days.length) parts.push(`BYDAY=${rule.days.join(',')}`);
  if (rule.positions.length) parts.push(`BYSETPOS=${rule.positions.join(',')}`);
  if (rule.weekStart && rule.weekStart !== 'MO') parts.push(`WKST=${rule.weekStart}`);
  if (rule.count) parts.push(`COUNT=${rule.count}`);
  // A day without its time zone means the same whatever the clock does. Within a day the standard wants a time as well.
  if (rule.until) parts.push(`UNTIL=${compact(rule.until)}${within(rule) ? 'T235959' : ''}`);
  return parts.join(';');
}

/** Reads the stored lines, or a rule that has no day yet. Null for anything Lumen would not carry out as written. */
export function parseRepeat(value: unknown): (Repeat & { start: string }) | (Omit<Repeat, 'start'> & { start?: undefined }) | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  let rule: Rule | null = null;
  let start: string | undefined;
  let time: string | undefined;
  let done: string | undefined;
  const skipped: string[] = [];
  const moved: string[] = [];
  for (const line of value.trim().split(/\s*\n\s*/)) {
    const at = line.indexOf(':');
    const name = (at < 0 ? 'RRULE' : line.slice(0, at)).toUpperCase().split(';')[0]!;
    const body = line.slice(at + 1).trim();
    const days = () => body.split(',').map(dayFrom);
    if (name === 'RRULE') {
      if (rule || !(rule = parseRule(body))) return null;
    } else if (name === 'DTSTART') {
      if (start || !(start = dayFrom(body) ?? undefined)) return null;
      time = /T(\d{4})/.exec(body)?.[1];
    } else if (name === 'EXDATE' || name === 'RDATE') {
      const all = days();
      if (all.includes(null)) return null;
      (name === 'EXDATE' ? skipped : moved).push(...all as string[]);
    } else if (name === 'X-LUMEN-DONE') {
      if (!(done = dayFrom(body) ?? undefined)) return null;
    } else return null;
  }
  if (!rule) return null;
  const rest = { ...rule, ...(time && within(rule) && { time }), skipped: [...new Set(skipped)].sort(), moved: [...new Set(moved)].sort(), done };
  return start ? { ...rest, start } : { ...rest, start: undefined };
}

export function repeatOf(value: unknown): Repeat | null {
  const repeat = parseRepeat(value);
  return repeat?.start ? repeat : null;
}

export function writeRepeat(repeat: Repeat) {
  const days = (list: string[]) => [...new Set(list)].sort().map(compact).join(',');
  return [
    within(repeat) ? `DTSTART:${compact(repeat.start)}T${repeat.time ?? '0000'}00` : `DTSTART;VALUE=DATE:${compact(repeat.start)}`,
    `RRULE:${ruleText(repeat)}`,
    ...(repeat.skipped.length ? [`EXDATE;VALUE=DATE:${days(repeat.skipped)}`] : []),
    ...(repeat.moved.length ? [`RDATE;VALUE=DATE:${days(repeat.moved)}`] : []),
    ...(repeat.done ? [`X-LUMEN-DONE:${compact(repeat.done)}`] : []),
  ].join('\n');
}

/** A birthday as the same kind of rule. Born on 29 February, it falls on the last day of February. */
export function birthdayRepeat({ year = 2000, month, day }: Birthday): Repeat {
  const leap = month === 2 && day === 29;
  return {
    freq: 'YEARLY', interval: 1, days: [], months: [month], monthDays: [leap ? -1 : day], positions: [], skipped: [], moved: [],
    start: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}
