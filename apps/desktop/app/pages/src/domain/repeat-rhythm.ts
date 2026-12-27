import { type Rule, ruleText, WEEKDAYS, writeRepeat } from './repeat';
import { addDays, onOrAfter } from './repeat-dates';
import { normalized } from './unicode';

/** How far apart the days may be to count as a rhythm, in days. */
const RHYTHMS = [
  { freq: 'WEEKLY', interval: 1, days: 7, off: 1, least: 4 }, { freq: 'WEEKLY', interval: 2, days: 14, off: 2, least: 4 },
  { freq: 'MONTHLY', interval: 1, days: 30.4, off: 5, least: 4 }, { freq: 'MONTHLY', interval: 2, days: 61, off: 5, least: 4 },
  { freq: 'MONTHLY', interval: 3, days: 91.3, off: 8, least: 4 }, { freq: 'MONTHLY', interval: 6, days: 182.6, off: 12, least: 4 },
  { freq: 'YEARLY', interval: 1, days: 365.25, off: 16, least: 3 },
] as const;
const LAST = 12;
const DAY = 86_400_000;
const between = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

export interface Rhythm {
  /** To store: the rule, starting on the next day it should fall on. */
  value: string; rule: string; next: string; last: string;
  /** The day after the last one has passed without a record. */
  missed: boolean;
}

/** The most common value, when most of them agree. */
function usual<T>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const [best] = [...counts].sort((a, b) => b[1] - a[1]);
  return best && best[1] >= values.length * 0.6 ? best[0] : undefined;
}

/** A steady rhythm in the days of similar records. Uneven days, too few of them, or one that ended long ago give nothing. */
export function rhythmOf(all: string[], today: string): Rhythm | null {
  const days = [...new Set(all)].sort().slice(-LAST);
  const last = days.at(-1);
  if (!last) return null;
  const gaps = days.slice(1).map((day, index) => between(days[index]!, day));
  const found = RHYTHMS.find(({ days: typical, off, least }) => {
    if (days.length < least) return false;
    const odd = gaps.filter((gap) => Math.abs(gap - typical) > off);
    // One that was left out does not end a rhythm that is otherwise clear.
    return !odd.length || (odd.length === 1 && days.length > least && Math.abs(odd[0]! - typical * 2) <= off);
  });
  if (!found || between(last, today) > found.days * 3) return null;
  const { freq, interval } = found;
  const rule: Rule = { freq, interval, days: [], monthDays: [], months: [], positions: [] };
  const weekday = (day: string) => WEEKDAYS[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]!;
  const date = (day: string) => Number(day.slice(8));
  if (freq === 'WEEKLY') {
    const day = usual(days.map(weekday));
    if (!day) return null;
    rule.days = [day];
  } else {
    const places = new Set(days.map((day) => `${Math.ceil(date(day) / 7)}${weekday(day)}`));
    const end = days.every((day) => date(addDays(day, 1)) === 1);
    const same = usual(days.map(date));
    if (freq === 'YEARLY') Object.assign(rule, { months: [Number(last.slice(5, 7))], monthDays: [same ?? date(last)] });
    else if (end) rule.monthDays = [-1];
    else if (same === undefined && places.size === 1 && !/^5/.test([...places][0]!)) rule.days = [...places];
    else rule.monthDays = [same ?? days.map(date).sort((a, b) => a - b)[Math.floor(days.length / 2)]!];
  }
  const series = { ...rule, start: last, skipped: [], moved: [] };
  const early = addDays(last, Math.floor(found.days / 2));
  const expected = onOrAfter(series, early);
  const next = expected && (expected >= today ? expected : onOrAfter(series, today));
  if (!next) return null;
  return { rule: ruleText(rule), value: writeRepeat({ ...series, start: next }), next, last, missed: addDays(expected, found.off) < today };
}

const MONTHS = /(?<!\p{L})(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|(?:tháng|thg|quý|tuần|ngày|năm)(?=\s*\d)|q(?=\d)|week(?=\s*\d))(?!\p{L})/giu;
/** A title without its dates and numbers, so "Rent March" and "Rent April" are the same thing. Empty when nothing is left. */
export function plainTitle(title: string) {
  const plain = normalized(title).replace(MONTHS, ' ').replace(/[\p{N}#/.:–—-]*\p{N}[\p{N}#/.:–—-]*/gu, ' ').replace(/\s+/g, ' ').replace(/^[\s,;:#()–—-]+|[\s,;:#(–—-]+$/g, '').trim();
  return (plain.match(/\p{L}/gu)?.length ?? 0) >= 3 ? plain : '';
}
