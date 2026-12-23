import { localDay } from './dates';

/** A stretch of days a question names. An open side is null. Both days belong to it. */
export interface Period {
  /** The words of the question it was read from. */
  words: string;
  from: string | null;
  until: string | null;
  /** The question named no year, so the nearest fitting one was taken. */
  assumed: boolean;
}

type Span = { from: string; until: string; assumed?: boolean };
type Found = Span & { at: number; end: number };

const DAY = 86_400_000;
const MOST = 3;
const pad = (n: number) => String(n).padStart(2, '0');
const time = (day: string) => Date.parse(`${day}T00:00:00Z`);
const shift = (day: string, days: number) => new Date(time(day) + days * DAY).toISOString().slice(0, 10);
const weekday = (day: string) => (new Date(time(day)).getUTCDay() + 6) % 7;
const oneDay = (day: string): Span => ({ from: day, until: day });
const year = (n: number): Span => ({ from: `${n}-01-01`, until: `${n}-12-31` });
/** `n` counts on over the end of a year: month 13 is January of the next one. */
const month = (y: number, n: number): Span => {
  const first = new Date(Date.UTC(y, n - 1, 1)).toISOString().slice(0, 10);
  return { from: first, until: new Date(Date.UTC(y, n, 0)).toISOString().slice(0, 10) };
};
const week = (day: string, weeks: number): Span => { const from = shift(day, weeks * 7 - weekday(day)); return { from, until: shift(from, 6) }; };
const real = (y: number, m: number, d: number) => {
  const day = `${y}-${pad(m)}-${pad(d)}`;
  return Number.isFinite(time(day)) && new Date(time(day)).toISOString().slice(0, 10) === day ? day : null;
};

const MONTHS = ['jan(?:uary)?', 'feb(?:ruary)?', 'mar(?:ch)?', 'apr(?:il)?', 'may', 'june?', 'july?', 'aug(?:ust)?', 'sept?(?:ember)?', 'oct(?:ober)?', 'nov(?:ember)?', 'dec(?:ember)?'];
const THANG = ['một', 'hai', 'ba', 'tư|bốn', 'năm', 'sáu', 'bảy|bẩy', 'tám', 'chín', 'mười', 'mười một', 'mười hai'];
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const THU = ['thứ hai|thứ 2', 'thứ ba|thứ 3', 'thứ tư|thứ 4', 'thứ năm|thứ 5', 'thứ sáu|thứ 6', 'thứ bảy|thứ 7', 'chủ nhật'];
const NUMBERS = ['a|an|one|một', 'two|hai', 'three|ba', 'four|bốn', 'five|năm', 'six|sáu', 'seven|bảy', 'eight|tám', 'nine|chín', 'ten|mười'];
// The longest name first, so "mười một" is not read as "mười".
const any = (words: string[]) => words.flatMap((word) => word.split(/\|(?![^(]*\))/)).sort((a, b) => b.length - a.length).join('|');
const which = (words: string[], word: string) => words.findIndex((item) => new RegExp(`^(?:${item})$`, 'u').test(word));

const YEAR = '(?:19|20)\\d{2}';
const M = any(MONTHS);
const T = `1[0-2]|0?[1-9]|${any(THANG)}`;
const LAST = 'last|this|next';
const YEARS: Record<string, number> = { 'last year': -1, 'this year': 0, 'next year': 1, 'năm ngoái': -1, 'năm trước': -1, 'năm nay': 0, 'năm sau': 1, 'năm tới': 1 };
const YEAR_VI = `(?:\\s+năm|\\s*/)\\s*(${YEAR})|\\s+(năm (?:ngoái|trước|nay|sau|tới))`;
const YEAR_EN = `(?:,?\\s+(?:of\\s+)?(${YEAR}|(?:${LAST})\\s+year))`;

/** What a question asks about, worked out from its words and today's date. English and Vietnamese. */
export function periodsIn(question: string, now = Date.now()): Period[] {
  const text = question.normalize('NFC').toLocaleLowerCase('vi');
  const today = localDay(now);
  const [thisYear, thisMonth] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const ahead = has(text, "will|going to|plan(?:ned|s)?|upcoming|sẽ|sắp|dự kiến|kế hoạch|sắp tới");
  const taken: Found[] = [];
  /** Words that look like a date and are none, such as 31 February. No part of them is read as another date. */
  const passed: Pick<Found, 'at' | 'end'>[] = [];
  const find = (pattern: string, read: (match: RegExpExecArray) => Span | null) => {
    for (const match of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}/.-])(?:${pattern})(?![\\p{L}\\p{N}]|[/.-]\\d)`, 'gu'))) {
      const [at, end] = [match.index, match.index + match[0].length];
      if ([...taken, ...passed].some((item) => at < item.end && end > item.at)) continue;
      const span = read(match);
      if (span) taken.push({ ...span, at, end });
      else passed.push({ at, end });
    }
  };
  const named = (words: string | undefined) => words === undefined ? undefined : words in YEARS ? thisYear + YEARS[words]! : Number(words);
  /** Without a year the last one that has come, or the next one when the question looks ahead. */
  const nearest = (read: (y: number) => Span | null): Span | null => {
    const options = [-1, 0, 1].map((add) => read(thisYear + add)).filter((span) => span !== null);
    const span = ahead ? options.find((item) => item.until >= today) : options.findLast((item) => item.from <= today);
    return span ? { ...span, assumed: true } : null;
  };
  const inMonth = (m: number, y?: number) => y === undefined ? nearest((n) => month(n, m)) : month(y, m);
  const onDay = (d: number, m: number, y?: number) => {
    const read = (n: number) => { const day = real(n, m, d); return day ? oneDay(day) : null; };
    return y === undefined ? nearest(read) : read(y);
  };
  const thang = (word: string) => /^\d/.test(word) ? Number(word) : which(THANG, word) + 1;

  // Whole dates first, then what is left of the text.
  find(`(${YEAR})-(\\d{2})-(\\d{2})`, ([, y, m, d]) => onDay(Number(d), Number(m), Number(y)));
  find(`(${YEAR})-(0[1-9]|1[0-2])`, ([, y, m]) => month(Number(y), Number(m)));
  // Which number is the month differs between countries. When it could be either, it is only read in a Vietnamese question.
  find(`(\\d{1,2})[/.](\\d{1,2})[/.](${YEAR})`, ([, a, b, y]) => Number(a) > 12 || a === b || VIETNAMESE.test(text) ? onDay(Number(a), Number(b), Number(y))
    : Number(b) > 12 ? onDay(Number(b), Number(a), Number(y)) : null);
  find(`(?:ngày|mùng|mồng)\\s+(\\d{1,2})(?:\\s+tháng\\s+|/)(${T})(?:${YEAR_VI})?`, ([, d, m, y, near]) => onDay(Number(d), thang(m!), named(y ?? near)));
  find(`(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${M})${YEAR_EN}?`, ([, d, m, y]) => onDay(Number(d), which(MONTHS, m!) + 1, named(y)));
  find(`(${M})\\s+(\\d{1,2})(?:st|nd|rd|th)?${YEAR_EN}?`, ([, m, d, y]) => onDay(Number(d), which(MONTHS, m!) + 1, named(y)));
  find(`(?:q|quý\\s+|quarter\\s+)([1-4])(?:${YEAR_EN}|${YEAR_VI})?`, ([, q, y, vy, near]) => {
    const quarter = (n: number): Span => ({ from: month(n, Number(q) * 3 - 2).from, until: month(n, Number(q) * 3).until });
    const at = named(y ?? vy ?? near);
    return at === undefined ? nearest(quarter) : quarter(at);
  });
  find(`(${M})${YEAR_EN}`, ([, m, y]) => inMonth(which(MONTHS, m!) + 1, named(y)));
  find(`tháng\\s+(${T})(?:${YEAR_VI})?`, ([, m, y, near]) => inMonth(thang(m!), named(y ?? near)));
  // "May" and "march" are also other words, so a month alone needs a word that leads to a date.
  find(`(?<=(?:in|during|since|until|till|by|before|after|from|to|and|or|of|early|late|mid|between|than)\\s+)(${M})`, ([, m]) => inMonth(which(MONTHS, m!) + 1));
  find(`(last|next)\\s+(${M})`, ([, side, m]) => {
    const n = which(MONTHS, m!) + 1;
    return side === 'last' ? month(n < thisMonth ? thisYear : thisYear - 1, n) : month(n > thisMonth ? thisYear : thisYear + 1, n);
  });

  find('day before yesterday|hôm kia', () => oneDay(shift(today, -2)));
  find('yesterday|hôm qua', () => oneDay(shift(today, -1)));
  find('today|hôm nay', () => oneDay(today));
  find('tomorrow|ngày mai', () => oneDay(shift(today, 1)));
  find(`(${any(THU)})\\s+tuần\\s+(trước|này)`, ([, day, side]) => oneDay(shift(week(today, side === 'này' ? 0 : -1).from, which(THU, day!))));
  const count = (word: string) => /^\d/.test(word) ? Number(word) : which(NUMBERS, word) + 1;
  const back = (n: number, unit: string): Span | null => n > 1_000 ? null
    : /^(day|ngày)/.test(unit) ? oneDay(shift(today, -n)) : /^(week|tuần)/.test(unit) ? oneDay(shift(today, -7 * n))
      : /^(month|tháng)/.test(unit) ? month(thisYear, thisMonth - n) : year(thisYear - n);
  const N = `(\\d{1,3}|${any(NUMBERS)})\\s+`;
  find(`${N}(days?|weeks?|months?|years?)\\s+ago`, ([, n, unit]) => back(count(n!), unit!));
  find(`${N}(ngày|tuần|tháng|năm)\\s+trước`, ([, n, unit]) => back(count(n!), unit!));
  find(`(?:last|past)\\s+${N}(days?|weeks?|months?|years?)`, ([, n, unit]) => { const from = back(count(n!), unit!); return from && { from: from.from, until: today }; });
  find(`(${any(DAYS)})\\s+last\\s+week|last\\s+week(?:'s)?\\s+(${any(DAYS)})`, ([, a, b]) => oneDay(shift(week(today, -1).from, which(DAYS, (a ?? b)!))));
  // The latest day of that name before today.
  const latest = (index: number) => oneDay(shift(today, -(((weekday(today) - index + 6) % 7) + 1)));
  find(`(?<=(?:on|since|last|before|after|until|till|by|from)\\s+)(${any(DAYS)})`, ([, day]) => latest(which(DAYS, day!)));
  // "Thứ hai" also means "the second", so it needs a word that leads to a date.
  find(`(?<=(?:từ|kể từ|hôm|vào|trước|sau|đến|tới)\\s+)(${any(THU)})`, ([, day]) => latest(which(THU, day!)));
  const near = (side: string) => side === 'last' || side === 'trước' || side === 'vừa rồi' || side === 'qua' ? -1 : side === 'this' || side === 'này' ? 0 : 1;
  find(`(${LAST})\\s+week`, ([, side]) => week(today, near(side!)));
  find('tuần\\s+(trước|vừa rồi|qua|này|sau|tới)', ([, side]) => week(today, near(side!)));
  find(`(${LAST})\\s+month`, ([, side]) => month(thisYear, thisMonth + near(side!)));
  find('tháng\\s+(trước|vừa rồi|qua|này|sau|tới)', ([, side]) => month(thisYear, thisMonth + near(side!)));
  find(Object.keys(YEARS).join('|'), ([words]) => year(thisYear + YEARS[words]!));
  // A number alone may be an amount, so a year needs a word that leads to a date.
  find(`(?<=(?:in|during|since|until|till|by|before|after|from|to|and|or|of|early|late|mid|between|than|năm|từ|trước|sau|đến|tới)\\s+)(${YEAR})`, ([, y]) => year(Number(y)));

  return join(text, taken.sort((a, b) => a.at - b.at), today).slice(0, MOST);
}

const VIETNAMESE = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/u;
function has(text: string, words: string) { return new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'u').test(text); }

/** The word before a date says which side of it is meant, and two dates can be the ends of one period. */
function join(text: string, found: Found[], today: string): Period[] {
  const lead = (at: number) => /(?<![\p{L}\p{N}])(since|after|before|until|till|up to|by|between|from|earlier than|later than|kể từ|từ|sau|trước|cho đến|cho tới|đến|tới|giữa)(?:\s+(?:the|start of|end of|early|late|mid|khi|hồi|năm|đầu|cuối|giữa))*\s+$/u.exec(text.slice(0, at));
  const periods: Period[] = [];
  for (let i = 0; i < found.length; i += 1) {
    const item = found[i]!;
    const before = lead(item.at);
    const word = before?.[1];
    const start = before ? before.index : item.at;
    const next = found[i + 1];
    const between = next && text.slice(item.end, next.at);
    if (next && ['between', 'from', 'từ', 'giữa', 'since', 'kể từ'].includes(word ?? '') && /^\s+(?:and|to|until|till|through|và|đến|tới|cho đến|cho tới)\s+(?:năm\s+)?$/u.test(between!) && item.from <= next.until) {
      periods.push({ words: text.slice(start, next.end), from: item.from, until: next.until, assumed: Boolean(item.assumed || next.assumed) });
      i += 1;
      continue;
    }
    const [from, until] = !word || word === 'between' || word === 'giữa' ? [item.from, item.until]
      : ['since', 'from', 'từ', 'kể từ'].includes(word) ? [item.from, item.from <= today ? today : null]
        : ['after', 'later than', 'sau'].includes(word) ? [shift(item.until, 1), item.until < today ? today : null]
          : ['before', 'earlier than', 'trước'].includes(word) ? [null, shift(item.from, -1)] : [null, item.until];
    periods.push({ words: text.slice(start, item.end), from, until, assumed: Boolean(item.assumed) });
  }
  return periods;
}

/** Whether a question asks what happened, so records that changed belong in the answer. */
export const asksChanges = (question: string) =>
  has(question.normalize('NFC').toLocaleLowerCase('vi'), "chang(?:e|es|ed|ing)|updat(?:e|es|ed)|new|happen(?:s|ed)?|added|edited|differ(?:ent|s)|thay đổi|đổi|cập nhật|mới|xảy ra|diễn ra|thêm|sửa|khác");

const firstDay = (date: string) => `${date}-01-01`.slice(0, 10);
const lastDay = (date: string) => date.length === 4 ? `${date}-12-31` : date.length === 7 ? month(Number(date.slice(0, 4)), Number(date.slice(5))).until : date;
const NEVER = '9999-12-31';
const EVER = '0000-01-01';

export type Held = 'held' | 'held for part of it' | 'held for at least part of it' | 'did not hold' | 'unknown';

/**
 * Whether a fact held in a period, as far as its dates tell. A date nobody knows is only bounded: the fact held
 * on the day it was learned, and an ended one had ended by its last change.
 */
export function heldIn(period: Pick<Period, 'from' | 'until'>, fact: { from: string | null; until: string | null; past: boolean; learned: string; changed: string }, today: string): Held {
  const start = period.from ?? EVER;
  // What comes after today is not known yet, so "still true" reaches until today.
  const end = period.until === null || (period.until > today && start <= today) ? today : period.until;
  if (start > today && !fact.past) {
    if (fact.from && firstDay(fact.from) > end) return 'did not hold';
    return fact.from && firstDay(fact.from) > today && lastDay(fact.from) <= start ? 'held' : 'unknown';
  }
  const begins = fact.from ? [firstDay(fact.from), lastDay(fact.from)] as const : [EVER, fact.learned] as const;
  const ends = !fact.past ? [NEVER, NEVER] as const : fact.until ? [firstDay(fact.until), lastDay(fact.until)] as const
    : [fact.from ? firstDay(fact.from) : EVER, fact.changed] as const;
  if (begins[0] > end || ends[1] < start) return 'did not hold';
  if (begins[1] <= start && ends[0] >= end) return 'held';
  if (begins[1] <= end && ends[0] >= start) return begins[0] > start || ends[1] < end ? 'held for part of it' : 'held for at least part of it';
  return 'unknown';
}
