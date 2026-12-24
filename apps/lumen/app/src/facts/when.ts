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

/** `whole`: both of its ends were named, as in "25 to 28 December". */
type Span = { from: string; until: string; assumed?: boolean; whole?: boolean };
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
const NUMBER = '1[0-2]|0?[1-9]';
const TH = '(?:st|nd|rd|th)?';
const SIDE_EN = '(?:(last|past|previous|next|coming)\\s+)?';
// "Tới" and "qua" also stand before what follows, so here they need the end of the sentence.
const SIDE_VI = '(?:\\s+(vừa rồi|vừa qua|sắp tới|tới(?=\\s*(?:$|[?!.,]))))?';
const YEAR_EN = `(?:,?\\s+(?:of\\s+)?(${YEAR}|(?:${LAST})\\s+year))`;

/** What a question asks about, worked out from its words and today's date. English and Vietnamese. `every`: all dates in a text, also those a question about what is due does without. */
export function periodsIn(question: string, now = Date.now(), every = false): Period[] {
  const text = question.normalize('NFC').toLocaleLowerCase('vi');
  const today = localDay(now);
  const [thisYear, thisMonth] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const ahead = has(text, "will|going to|plan(?:ned|s)?|upcoming|sẽ|sắp|dự kiến|kế hoạch|sắp tới");
  const past = has(text, "did|was|were|had|since|changed|updated|happened|added|edited|đã|hồi|kể từ") || (asksChanges(text) && has(text, 'from|after|từ|sau'));
  const due = asksDue(text);
  const plans = has(text, "happens?|happening|free|busy|calendar|schedule|appointments?|events?|meetings?|what(?:['’]s| is| do i have| do we have) on|có gì|lịch|rảnh|bận|diễn ra|sự kiện|cuộc họp");
  /** It asks for what is still to come, so "Friday" is the next one and "from today" has no end. */
  const coming = !past && (ahead || due || plans);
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
  const away = ({ from, until }: Span) => Math.max(0, time(from) - time(today), time(today) - time(until));
  /**
   * Without a year the last one that has come, or the next one when the question looks ahead. A day is the closest one,
   * and so is what something is due or planned in: "before 28 December", asked on the 23rd, is not about last year.
   * `side` is "last" or "next", when the question says so.
   */
  const nearest = (read: (y: number) => Span | null, close = false, side = ''): Span | null => {
    const options = [-1, 0, 1].map((add) => read(thisYear + add)).filter((span) => span !== null);
    const span = side ? /^(?:last|past|previous|vừa)/.test(side) ? options.findLast((item) => item.until < today) : options.find((item) => item.from > today)
      : ahead ? options.find((item) => item.until >= today)
      : !past && (close || due || plans) ? options.toSorted((a, b) => away(a) - away(b))[0] : options.findLast((item) => item.from <= today);
    return span ? { ...span, assumed: true } : null;
  };
  const inMonth = (m: number, y?: number) => y === undefined ? nearest((n) => month(n, m)) : month(y, m);
  const onDays = (first: number, last: number, m: number, y?: number, side?: string) => {
    const read = (n: number): Span | null => { const [from, until] = [real(n, m, first), real(n, m, last)]; return from && until && from <= until ? { from, until, whole: first !== last } : null; };
    return y === undefined ? nearest(read, true, side) : read(y);
  };
  const onDay = (d: number, m: number, y?: number, side?: string) => onDays(d, d, m, y, side);
  const thang = (word: string) => /^\d/.test(word) ? Number(word) : which(THANG, word) + 1;

  // Whole dates first, then what is left of the text.
  find(`(${YEAR})-(\\d{2})-(\\d{2})`, ([, y, m, d]) => onDay(Number(d), Number(m), Number(y)));
  find(`(${YEAR})-(0[1-9]|1[0-2])`, ([, y, m]) => month(Number(y), Number(m)));
  // Which number is the month differs between countries. When it could be either, it is only read in a Vietnamese question.
  find(`(\\d{1,2})[/.](\\d{1,2})[/.](${YEAR})`, ([, a, b, y]) => Number(a) > 12 || a === b || VIETNAMESE.test(text) ? onDay(Number(a), Number(b), Number(y))
    : Number(b) > 12 ? onDay(Number(b), Number(a), Number(y)) : null);
  // Two days of one month. "5 and 8 December" are two days, "between 5 and 8 December" is a stretch.
  find(`(?<!tháng\\s+)(?:ngày\\s+)?(\\d{1,2})(?:\\s*[-–]\\s*|\\s+(?:đến|tới|(?<=giữa\\s+(?:ngày\\s+)?\\d{1,2}\\s+)và)\\s+)(?:ngày\\s+)?(\\d{1,2})\\s+tháng\\s+(${NUMBER})(?:${YEAR_VI})?`,
    ([, a, b, m, y, near]) => onDays(Number(a), Number(b), Number(m), named(y ?? near)));
  const TO = `(?:\\s*[-–]\\s*|\\s+(?:to|until|till|through|(?<=between\\s[^.?!]{1,24}\\s)and)\\s+)`;
  find(`(?<!(?:${M})\\s+)(\\d{1,2})${TH}${TO}(\\d{1,2})${TH}\\s+(?:of\\s+)?(${M})${YEAR_EN}?`, ([, a, b, m, y]) => onDays(Number(a), Number(b), which(MONTHS, m!) + 1, named(y)));
  find(`(${M})\\s+(\\d{1,2})${TH}${TO}(\\d{1,2})${TH}(?!\\s+(?:of\\s+)?(?:${M}))${YEAR_EN}?`, ([, m, a, b, y]) => onDays(Number(a), Number(b), which(MONTHS, m!) + 1, named(y)));
  find(`(?:ngày|mùng|mồng)\\s+(\\d{1,2})(?:\\s+tháng\\s+|/)(${T})(?:${YEAR_VI})?${SIDE_VI}`, ([, d, m, y, near, side]) => onDay(Number(d), thang(m!), named(y ?? near), side));
  // Without "ngày", "3 tháng" may be three months and "1/2" a half.
  find(`(\\d{1,2})\\s+tháng\\s+(${NUMBER})(?!\\s+(?:tuần|ngày|lần))(?:${YEAR_VI})?${SIDE_VI}`, ([, d, m, y, near, side]) => onDay(Number(d), Number(m), named(y ?? near), side));
  if (VIETNAMESE.test(text)) find(`(?<=(?:trước|từ|đến|tới|sau|vào|hôm|hạn)\\s+)(\\d{1,2})/(${NUMBER})`, ([, d, m]) => due || Number(d) > 12 ? onDay(Number(d), Number(m)) : null);
  find(`${SIDE_EN}(\\d{1,2})${TH}\\s+(?:of\\s+)?(${M})${YEAR_EN}?`, ([, side, d, m, y]) => onDay(Number(d), which(MONTHS, m!) + 1, named(y), side));
  find(`${SIDE_EN}(${M})\\s+(\\d{1,2})${TH}${YEAR_EN}?`, ([, side, m, d, y]) => onDay(Number(d), which(MONTHS, m!) + 1, named(y), side));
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
  const inWeek = (weeks: number, index: number) => oneDay(shift(week(today, weeks).from, index));
  find(`(${any(THU)})\\s+tuần\\s+(trước|này|sau|tới)`, ([, day, side]) => inWeek(side === 'này' ? 0 : side === 'trước' ? -1 : 1, which(THU, day!)));
  find(`(?<!lần\\s+)(${any(THU)})\\s+này`, ([, day]) => inWeek(0, which(THU, day!)));
  const count = (word: string) => /^\d/.test(word) ? Number(word) : which(NUMBERS, word) + 1;
  const back = (n: number, unit: string): Span | null => n > 1_000 ? null
    : /^(day|ngày)/.test(unit) ? oneDay(shift(today, -n)) : /^(week|tuần)/.test(unit) ? oneDay(shift(today, -7 * n))
      : /^(month|tháng)/.test(unit) ? month(thisYear, thisMonth - n) : year(thisYear - n);
  const N = `(\\d{1,3}|${any(NUMBERS)})\\s+`;
  find(`${N}(days?|weeks?|months?|years?)\\s+ago`, ([, n, unit]) => back(count(n!), unit!));
  find(`${N}(ngày|tuần|tháng|năm)\\s+trước`, ([, n, unit]) => back(count(n!), unit!));
  find(`(?:last|past)\\s+${N}(days?|weeks?|months?|years?)`, ([, n, unit]) => { const from = back(count(n!), unit!); return from && { from: from.from, until: today }; });
  const WEEKS: Record<string, number> = { last: -1, this: 0, next: 1 };
  find(`(${any(DAYS)})\\s+(${LAST})\\s+week|(${LAST})\\s+week(?:'s)?\\s+(${any(DAYS)})`, ([, a, side, other, b]) => inWeek(WEEKS[(side ?? other)!]!, which(DAYS, (a ?? b)!)));
  find(`this\\s+(${any(DAYS)})`, ([, day]) => inWeek(0, which(DAYS, day!)));
  // The latest day of that name before today, or the next one from today on. "Before Friday" said on a Friday is a week ahead.
  const latest = (index: number, word?: string) => coming && word !== 'last'
    ? oneDay(shift(today, (index - weekday(today) + 7) % 7 || (word === 'before' || word === 'trước' ? 7 : 0))) : oneDay(shift(today, -(((weekday(today) - index + 6) % 7) + 1)));
  const leading = ({ index }: RegExpExecArray) => /(\p{L}+)\s+$/u.exec(text.slice(0, index))?.[1];
  find(`(?<=(?:on|since|last|before|after|until|till|by|from|due)\\s+)(${any(DAYS)})`, (match) => latest(which(DAYS, match[1]!), leading(match)));
  // "Thứ hai" also means "the second", so it needs a word that leads to a date.
  find(`(?<=(?:từ|kể từ|hôm|vào|trước|sau|đến|tới|hạn)\\s+)(${any(THU)})`, (match) => latest(which(THU, match[1]!), leading(match)));
  const near = (side: string) => side === 'last' || side === 'trước' || side === 'vừa rồi' || side === 'qua' ? -1 : side === 'this' || side === 'này' ? 0 : 1;
  find(`(${LAST})\\s+week`, ([, side]) => week(today, near(side!)));
  find('tuần\\s+(trước|vừa rồi|qua|này|sau|tới)', ([, side]) => week(today, near(side!)));
  find(`(${LAST})\\s+month`, ([, side]) => month(thisYear, thisMonth + near(side!)));
  find('tháng\\s+(trước|vừa rồi|qua|này|sau|tới)', ([, side]) => month(thisYear, thisMonth + near(side!)));
  find(Object.keys(YEARS).join('|'), ([words]) => year(thisYear + YEARS[words]!));
  // A number alone may be an amount, so a year needs a word that leads to a date.
  find(`(?<=(?:in|during|since|until|till|by|before|after|from|to|and|or|of|early|late|mid|between|than|năm|từ|trước|sau|đến|tới)\\s+)(${YEAR})`, ([, y]) => year(Number(y)));

  taken.sort((a, b) => a.at - b.at);
  // What is due by a day that was read wrong would be a wrong list. The model has today's date and the dates of the records.
  if (due && !every && taken.some((item) => moved(text, item))) return [];
  return join(text, taken, today, coming, !every).slice(0, MOST);
}

const EDGED = /(?<![\p{L}\p{N}])(since|after|before|until|till|up to|by|between|from|earlier than|later than|and|to|through|kể từ|từ|sau|trước|cho đến|cho tới|đến|tới|giữa|và)((?:\s+(?:the|(?:start|beginning|middle|end) of|early|late|mid|khi|hồi|năm|đầu|cuối|giữa))*)\s+$/u;

/**
 * Whether a word for the start, the middle or the end of a stretch of days moves the day that counts: "before the end of this
 * week" is not before this week. "By the end of" and "from the start of" mean the end and the start that are read anyway.
 */
function moved(text: string, { at, end, whole }: Found) {
  const [, word = '', edge = ''] = EDGED.exec(text.slice(0, at)) ?? [];
  // "Giữa tháng 1" is the middle of it. "Giữa tháng 1 và tháng 3" is a stretch.
  if (word === 'giữa' && !edge.trim()) return !whole && !/^\s+(?:và|đến|tới)\s/u.test(text.slice(end));
  if (/early|late|mid|beginning|giữa/.test(edge)) return true;
  return (['since', 'from', 'between', 'before', 'earlier than', 'từ', 'kể từ', 'giữa', 'trước'].includes(word) ? /end of|cuối/ : /start of|đầu/).test(edge);
}

const VIETNAMESE = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/u;
function has(text: string, words: string) { return new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'u').test(text); }

/**
 * The word before a date says which side of it is meant, and two dates can be the ends of one period. With `reach`, "before the
 * end of" and "after the start of" a stretch of days go into it. An answer read again names no more days than before.
 */
function join(text: string, found: Found[], today: string, coming: boolean, reach: boolean): Period[] {
  const lead = (at: number) => /(?<![\p{L}\p{N}])(since|after|before|until|till|up to|by|between|from|earlier than|later than|kể từ|từ|sau|trước|cho đến|cho tới|đến|tới|giữa)(?:\s+(?:the|start of|end of|early|late|mid|khi|hồi|năm|đầu|cuối|giữa))*\s+$/u.exec(text.slice(0, at));
  const periods: Period[] = [];
  // What is known reaches until today. What is due or planned does not end there.
  const open = (begins: string) => begins <= today && !coming ? today : null;
  for (let i = 0; i < found.length; i += 1) {
    const item = found[i]!;
    const before = lead(item.at);
    const word = before?.[1];
    const start = before ? before.index : item.at;
    const edge = reach && before ? before[0] : '';
    const next = found[i + 1];
    const between = next && text.slice(item.end, next.at);
    if (next && ['between', 'from', 'từ', 'giữa', 'since', 'kể từ'].includes(word ?? '') && /^\s+(?:and|to|until|till|through|và|đến|tới|cho đến|cho tới)\s+(?:năm\s+)?$/u.test(between!) && item.from <= next.until) {
      periods.push({ words: text.slice(start, next.end), from: item.from, until: next.until, assumed: Boolean(item.assumed || next.assumed) });
      i += 1;
      continue;
    }
    const starts = ['since', 'from', 'từ', 'kể từ'].includes(word ?? '');
    const [from, until] = !word || word === 'between' || word === 'giữa' || (item.whole && starts) ? [item.from, item.until]
      : starts ? [item.from, open(item.from)]
        : ['after', 'later than', 'sau'].includes(word) ? [/start of|đầu/.test(edge) ? item.from : shift(item.until, 1), open(shift(item.until, 1))]
          : ['before', 'earlier than', 'trước'].includes(word) ? [null, /end of|cuối/.test(edge) ? item.until : shift(item.from, -1)] : [null, item.until];
    periods.push({ words: text.slice(start, item.end), from, until, assumed: Boolean(item.assumed) });
  }
  return periods;
}

/** Whether a question asks for what has to be done by some day. */
export const asksDue = (question: string) =>
  has(question.normalize('NFC').toLocaleLowerCase('vi'), "due|deadlines?|(?:có|đến|tới|hết) hạn|hạn (?:chót|cuối|trước|sau|vào|trong|là)");

/** All that a question may say besides one stretch of days, for Lumen to be sure that it asks what is due then and nothing else. */
const DUE_WORDS = new Set(`a all any are at be coming date dates deadline deadlines do due every everything for give got has have i in is item items job jobs left list me my need
  of on open our please re record records s show still task tasks tell that the there thing things to up upcoming us was we were what which will with work
  anh bản biết các cả cần cho chúng chị có công của ghi gì hãy hạn kê làm liệt là mình mọi mục nào này nhiệm nhé những phải sắp ta thời tôi tất tới trong vào việc vụ xem đang đến em ạ`.split(/\s+/));

/**
 * The days a question asks for work to be due in, or none when one word of it is not understood. In "due today or tomorrow",
 * "added since 1 December, due before the 28th", "on 26 and 30 December" or "sent on 24 December" the days that were read are
 * not the whole answer, or say when something else was.
 */
export function dueIn(question: string, periods: readonly Period[]): Period | undefined {
  const text = question.normalize('NFC').toLocaleLowerCase('vi');
  const [period] = periods;
  const at = period ? text.indexOf(period.words) : -1;
  if (!period || at < 0 || periods.length > 1 || !asksDue(text)) return undefined;
  // "Cuối tháng này" is not all of the month, also behind "hạn".
  if (/cuối\s+$/.test(text.slice(0, at)) && /^(?:tuần|tháng|quý|năm)/.test(period.words)) return undefined;
  // "Xem trước tuần sau" shows next week ahead, it does not mean before it.
  if (/(?<!\p{L})(?:xem|biết|kê)\s+$/u.test(text.slice(0, at)) && period.words.startsWith('trước')) return undefined;
  // "Before this week is up" is not before it, and "up" is also a word of "coming up".
  if (/^(?:['’]s|\s+(?:is|was|has|had|will|gets?|goes))\s(?:[^.?!,;]*\s)?up(?!\p{L})/u.test(text.slice(at + period.words.length))) return undefined;
  // "Không" asks at the end. Before the date, as in "không sau ngày 28", it turns the question around.
  const rest = `${text.slice(0, at).replace(/(?:last|this|next|coming)\s+$/, '')} ${text.slice(at + period.words.length).replace(/(?:\s+có)?\s+không\P{L}*$/u, '')}`
    .replace(/hạn (?:chót|cuối)/g, 'hạn');
  return (rest.match(/[\p{L}\p{N}]+/gu) ?? []).every((word) => DUE_WORDS.has(word)) ? period : undefined;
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
