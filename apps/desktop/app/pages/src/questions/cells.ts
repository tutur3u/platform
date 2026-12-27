import { normalized } from '../domain/unicode';

/** Which number of "03/04/2026" is the day. Null where nothing in the files says it: then such a day is not read at all. */
export type DayOrder = 'day' | 'month' | null;
export interface Moment { day: string; /** Minutes after midnight, when a time stands beside it. */ minute?: number }

const two = (value: number) => String(value).padStart(2, '0');
function dayFrom(year: number, month: number, day: number) {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const text = `${year}-${two(month)}-${two(day)}`;
  return new Date(Date.UTC(year, month - 1, day)).toISOString().startsWith(text) ? text : undefined;
}

const LANGUAGES = ['en', 'vi', 'de', 'fr', 'es', 'pt', 'it', 'nl', 'id'];
/** The names of the months as the system knows them. They are the calendar of a language, and say nothing about what a text means. */
const MONTHS = new Map(LANGUAGES.flatMap((language) => (['long', 'short'] as const).flatMap((month) =>
  Array.from({ length: 12 }, (_, at) => [new Intl.DateTimeFormat(language, { month, timeZone: 'UTC' }).format(Date.UTC(2026, at, 15)).toLowerCase().replace(/\.$/, ''), at + 1] as const))));
const NAMED = [...MONTHS.keys()].filter((name) => /\p{L}/u.test(name)).sort((a, b) => b.length - a.length).join('|');
const CLOCK = String.raw`(?:[T ,;–-]{1,3}(\d{1,2})[:h](\d{2})(?::\d{2}(?:[.,]\d+)?)?(?!\d))?`;
const YEAR_FIRST = new RegExp(String.raw`(?<![\d.])(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)${CLOCK}`, 'gu');
const YEAR_LAST = new RegExp(String.raw`(?<![\d./-])(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})(?![\d])${CLOCK}`, 'gu');
const DAY_NAMED = new RegExp(String.raw`(?<![\d])(\d{1,2})(?:st|nd|rd|th|\.)?(?: de| of)? (${NAMED})\.?(?!\p{L}|\d)(?:,? (?:de |năm )?(\d{4}))?${CLOCK}`, 'giu');
const NAMED_DAY = new RegExp(String.raw`(?<!\p{L})(${NAMED})\.? (\d{1,2})(?:st|nd|rd|th)?(?![\d:])(?:,? (\d{4}))?${CLOCK}`, 'giu');
const NO_YEAR = /(?<![\d./-])(\d{1,2})[/.](\d{1,2})(?![\d./-]|\s?%)/gu;

/** Whether a file writes the day or the month first, from dates that can only be read one way. */
export function dayOrder(text: string): DayOrder { return orderOf(text.split('\n').map(dayVotes)); }
/** How many dates of a line can only be read with the day first: below zero when more have the month first. */
export function dayVotes(line: string) {
  let votes = 0;
  if (/\d/.test(line)) for (const [, a, , b] of line.matchAll(YEAR_LAST)) votes += Number(Number(a) > 12 && Number(b) <= 12) - Number(Number(b) > 12 && Number(a) <= 12);
  return votes;
}
export function orderOf(votes: readonly number[]): DayOrder {
  const all = votes.reduce((sum, vote) => sum + vote, 0);
  return all === 0 ? null : all > 0 ? 'day' : 'month';
}

const minuteOf = (hour?: string, minute?: string) => hour !== undefined && Number(hour) < 24 && Number(minute) < 60 ? Number(hour) * 60 + Number(minute) : undefined;

/** Every day a text names, in the order it names them. `year` completes "13/10" when the whole file is about one year. */
export function momentsIn(text: string, order: DayOrder, year?: number): Moment[] {
  const found: (Moment & { at: number })[] = [];
  if (!/\d/.test(text)) return found;
  const known = new Set<number>();
  const add = (match: RegExpMatchArray, day: string | undefined, hour?: string, minute?: string) => {
    if (!day || known.has(match.index!)) return;
    known.add(match.index!);
    const time = minuteOf(hour, minute);
    found.push({ day, at: match.index!, ...(time !== undefined && { minute: time }) });
  };
  const numeric = (a: number, b: number, full: number) => order === 'day' || (order === null && (a > 12 || a === b)) ? dayFrom(full, b, a)
    : order === 'month' || b > 12 ? dayFrom(full, a, b) : undefined;
  for (const match of text.matchAll(YEAR_FIRST)) add(match, dayFrom(Number(match[1]), Number(match[2]), Number(match[3])), match[4], match[5]);
  for (const match of text.matchAll(YEAR_LAST)) add(match, numeric(Number(match[1]), Number(match[3]), Number(match[4]!.length === 2 ? `20${match[4]}` : match[4])), match[5], match[6]);
  const named = (full: string | undefined) => full ? Number(full) : year;
  for (const match of text.matchAll(DAY_NAMED)) { const own = named(match[3]); if (own) add(match, dayFrom(own, MONTHS.get(match[2]!.toLowerCase())!, Number(match[1])), match[4], match[5]); }
  for (const match of text.matchAll(NAMED_DAY)) { const own = named(match[3]); if (own) add(match, dayFrom(own, MONTHS.get(match[1]!.toLowerCase())!, Number(match[2])), match[4], match[5]); }
  if (year && order) for (const match of text.matchAll(NO_YEAR)) add(match, numeric(Number(match[1]), Number(match[2]), year));
  return found.sort((a, b) => a.at - b.at).map(({ at: _, ...moment }) => moment);
}

/** The day of a cell that holds a date and little else. */
export function cellMoment(cell: string, order: DayOrder, year?: number): Moment | undefined {
  if (cell.length > 32 || !/\d/.test(cell)) return undefined;
  const [first, ...more] = momentsIn(cell, order, year);
  return more.length ? undefined : first;
}

const TIME = /^(\d{1,2})[:h](\d{2})(?::\d{2})?$/;
export function cellMinute(cell: string) {
  const match = TIME.exec(cell.trim());
  return match ? minuteOf(match[1], match[2]) : undefined;
}
/** Every time of day in a text, as it is written. */
export const timesIn = (text: string) => [...text.matchAll(/(?<![\d:])(\d{1,2})[:h](\d{2})(?![\d])/gu)].filter(([, hour, minute]) => minuteOf(hour, minute) !== undefined).map(([, hour, minute]) => `${two(Number(hour))}:${minute}`);

const NUMBER = /^(?:\p{Sc}|[~≈<>])?\s?([-+−]?\d[\d.,'\u00a0\u202f ]*)(?:\s?(?:%|\p{Sc})|\s\p{L}[\p{L}\d²³/%]{0,7})?$/u;
/** The digits of a cell that holds a number and perhaps its unit. */
export const numberText = (cell: string) => cell.length > 32 ? undefined : NUMBER.exec(cell.trim())?.[1]?.replace(/['\u00a0\u202f ]/g, '').replace('−', '-').replace(/[.,]$/, '');

/**
 * Reads the numbers of one column together: "1.234" can be a thousand or a little more than one, and only its neighbours tell.
 * Without a neighbour that tells, three digits after the sign are thousands when the number would otherwise begin with more than a zero.
 */
export function readNumbers(texts: readonly (string | undefined)[]): (number | undefined)[] {
  const single = texts.filter((text): text is string => text !== undefined && /^[-+]?\d+[.,]\d+$/.test(text));
  const decimal = single.some((text) => !/[.,]\d{3}$/.test(text) || /^[-+]?0[.,]/.test(text));
  return texts.map((text) => {
    if (text === undefined) return undefined;
    const signs = text.replace(/[^.,]/g, '');
    let plain = text;
    if (signs.length > 1 && new Set(signs).size === 1) plain = text.replace(/[.,]/g, '');
    else if (signs.length > 1) { const last = Math.max(text.lastIndexOf('.'), text.lastIndexOf(',')); plain = `${text.slice(0, last).replace(/[.,]/g, '')}.${text.slice(last + 1)}`; }
    else if (signs) plain = decimal ? text.replace(',', '.') : text.replace(/[.,]/, '');
    const value = Number(plain);
    return Number.isFinite(value) ? value : undefined;
  });
}

const WEEKDAYS = new Set(LANGUAGES.flatMap((language) => (['long', 'short', 'narrow'] as const).flatMap((weekday) => Array.from({ length: 7 }, (_, at) =>
  new Intl.DateTimeFormat(language, { weekday, timeZone: 'UTC' }).format(Date.UTC(2026, 1, 1 + at)).toLowerCase().replace(/\.$/, '')))).filter((name) => name.length > 1));
const CALENDAR = new Set([...WEEKDAYS, ...MONTHS.keys()].flatMap((name) => name.split(/[^\p{L}\p{M}]+/u)).filter((word) => word.length > 1));
/** Whether a text is only a part of the calendar, such as "Fri" or "Thursday 8 October". Then it names nobody and nothing. */
export function calendarOnly(text: string) {
  const plain = normalized(text).toLowerCase().trim();
  if (WEEKDAYS.has(plain)) return true;
  const words = plain.split(/[^\p{L}\p{M}]+/u).filter(Boolean);
  return words.length > 0 && words.every((word) => CALENDAR.has(word));
}

/** Letters and digits, also joined by a dash. It never reads the same signs twice, however long the line is. */
const JOINED = /[\p{L}\d]+(?:[-_][\p{L}\d]+)*/gu;
const LONG_NUMBER = /(?<![\d.,+])\+?\d[\d ]{5,14}\d(?! ?\d|[.,]\d)/g;
/** Codes as people give them to things: letters with at least two digits, or a long number such as a telephone number. */
export function codesIn(text: string): string[] {
  const codes = [...text.matchAll(JOINED)].map(([code]) => code).filter((code) => code.length >= 4 && code.length <= 32 && /\d.*\d/.test(code) && /\p{L}/u.test(code) && (/\p{Lu}/u.test(code) || /[-_]/.test(code)) && !/^\d+(?:st|nd|rd|th)$/i.test(code));
  return [...codes, ...[...text.matchAll(LONG_NUMBER)].map(([number]) => number.replace(/ /g, '')).filter((number) => number.replace(/\D/g, '').length > 6 && !/^(?:19|20)\d{6}$/.test(number) && number.replace(/0+$/, '').length > 4)];
}

const NAME = /(?<![\p{L}\d])\p{Lu}[\p{L}\p{M}'’]*(?: \p{Lu}[\p{L}\p{M}'’]*){1,4}(?![\p{L}\d])/gu;
/** Two to five words side by side that each begin with a capital, as names do where a script has capitals. */
export function namesIn(text: string): string[] {
  const plain = normalized(text);
  return [...plain.matchAll(NAME)].map(({ 0: name, index }) => {
    // In "On Mon 19 Oct" the day only looks like a second name.
    const last = name.slice(name.lastIndexOf(' ') + 1);
    return /^\.? \d/.test(plain.slice(index + name.length)) && calendarOnly(last) ? name.slice(0, -last.length).trim() : name;
  }).filter((name) => name.includes(' ') && name.length <= 60 && name !== name.toUpperCase() && !calendarOnly(name));
}

/** What two ways of writing the same thing have in common. */
export const keyOf = (text: string) => normalized(text).toLocaleLowerCase().replace(/[\s_]+/g, ' ').trim();
