import { dayOf } from '../dates';

/** A date or a period as it was written at the start of a text. */
export interface When {
  /** The first day, as YYYY-MM-DD. */
  start: string;
  /** The last day of a period such as "18–20 Nov 2026". */
  end?: string;
  exact: 'day' | 'month' | 'year';
  /** The characters it was read from. */
  text: string;
}
export type DayOrder = 'day-first' | 'month-first';

const MONTHS = [
  'jan(?:uary)?', 'feb(?:ruary)?', 'mar(?:ch)?', 'apr(?:il)?', 'may', 'june?', 'july?', 'aug(?:ust)?', 'sept?(?:ember)?', 'oct(?:ober)?', 'nov(?:ember)?', 'dec(?:ember)?',
];
const MONTH = `(${MONTHS.join('|')})\\.?`;
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?';
const VI_MONTH = '(?:tháng|thg\\.?|th\\.?)\\s?(\\d{1,2})';
const at = (source: string) => new RegExp(`^${source}`, 'iu');

const ISO = at('(\\d{4})([-/.])(\\d{1,2})\\2(\\d{1,2})(?![\\w-])(?:[T ]\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d{1,6})?)?(?:Z|[+-]\\d{2}:?\\d{2})?)?');
const ISO_MOMENT = at('(\\d{4})(-)(\\d{2})-(\\d{2})T\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d{1,6})?)?(?:Z|[+-]\\d{2}:?\\d{2})?(?!\\w)');
const ISO_MONTH = at('(\\d{4})-(\\d{2})(?![\\w-])');
const DAY_MONTH = at(`${DAY}(?: |-)(?:of )?${MONTH},?(?: |-)(\\d{4})(?!\\w)`);
const MONTH_DAY = at(`${MONTH} ${DAY},? (\\d{4})(?!\\w)`);
const NAMED_MONTH = at(`${MONTH},? (\\d{4})(?!\\w)`);
const VI_DAY = at(`(?:ngày )?(\\d{1,2}) ${VI_MONTH}(?:,| năm|,? năm)? ?(\\d{4})(?!\\w)`);
const VI_ONLY_MONTH = at(`${VI_MONTH}(?:,| năm|/)? ?(\\d{4})(?!\\w)`);
const NUMBERS = at('(?:ngày )?(\\d{1,2})([/.-])(\\d{1,2})\\2(\\d{4})(?![\\w/])');
const NUMBER_MONTH = at('(\\d{1,2})/(\\d{4})(?![\\w/])');
const YEAR = at('((?:1[5-9]|20|21)\\d{2})(?=\\s*(?:$|[*_:–—]|- ))');
const WEEKDAY = at('(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|thứ (?:hai|ba|tư|năm|sáu|bảy)|chủ nhật|cn|t[2-7]),? ');
const JOIN = at('\\s*(?:–|—|-|→|to|until|đến)\\s*');
/** "18–20 Nov 2026" and "28 Nov – 3 Dec 2026": the first part borrows what it leaves out. */
const SHORT_DAYS = at(`${DAY} ?[–—-] ?(?=${DAY} (?:${MONTH}|${VI_MONTH}))`);
const SHORT_MONTH = at(`${DAY} ${MONTH} ?[–—-] ?(?=\\d)`);

const pad = (value: number) => String(value).padStart(2, '0');
const monthOf = (name: string) => MONTHS.findIndex((month) => at(`(?:${month})$`).test(name)) + 1;

function make(year: string, month: number, day: number | null, text: string): When | null {
  const start = `${year}-${pad(month)}-${pad(day ?? 1)}`;
  return dayOf(start) === null ? null : { start, exact: day === null ? 'month' : 'day', text };
}

function point(text: string, order?: DayOrder): When | null {
  let found: RegExpExecArray | null;
  if ((found = ISO_MOMENT.exec(text) ?? ISO.exec(text))) return make(found[1]!, Number(found[3]), Number(found[4]), found[0]);
  if ((found = ISO_MONTH.exec(text))) return make(found[1]!, Number(found[2]), null, found[0]);
  if ((found = DAY_MONTH.exec(text))) return make(found[3]!, monthOf(found[2]!), Number(found[1]), found[0]);
  if ((found = MONTH_DAY.exec(text))) return make(found[3]!, monthOf(found[1]!), Number(found[2]), found[0]);
  if ((found = VI_DAY.exec(text))) return make(found[3]!, Number(found[2]), Number(found[1]), found[0]);
  if ((found = NAMED_MONTH.exec(text))) return make(found[2]!, monthOf(found[1]!), null, found[0]);
  if ((found = VI_ONLY_MONTH.exec(text))) return make(found[2]!, Number(found[1]), null, found[0]);
  if ((found = NUMBERS.exec(text))) {
    const [a, b] = [Number(found[1]), Number(found[3])];
    // 03/05/2026 is only a date once the text around it tells which number is the day.
    const way = a > 12 ? 'day-first' : b > 12 ? 'month-first' : a === b ? 'day-first' : order;
    return way ? make(found[4]!, way === 'day-first' ? b : a, way === 'day-first' ? a : b, found[0]) : null;
  }
  if ((found = NUMBER_MONTH.exec(text))) return make(found[2]!, Number(found[1]), null, found[0]);
  return null;
}

/** Whether the numbers in dates such as 13/05/2026 start with the day, told by a date that can only be read one way or by Vietnamese text. */
export function dayOrder(texts: string[]): DayOrder | undefined {
  for (const text of texts) {
    const found = /(?<!\d)(\d{1,2})([/.-])(\d{1,2})\2\d{4}(?!\d)/.exec(text.slice(0, 80));
    if (!found) continue;
    if (Number(found[1]) > 12) return 'day-first';
    if (Number(found[3]) > 12) return 'month-first';
  }
  return texts.some((text) => /[ăđơư]|[\u1EA0-\u1EF9]/i.test(text)) ? 'day-first' : undefined;
}

/** The date a text starts with, in English or Vietnamese, or null. A day that does not exist, such as 31 Feb 2026, is no date. */
export function readWhen(source: string, order?: DayOrder): When | null {
  const text = source.slice(0, 90).replace(/[\u00A0\u202F]/g, ' ');
  const lead = WEEKDAY.exec(text)?.[0].length ?? 0;
  const from = text.slice(lead);
  const done = (when: When | null, length: number): When | null => when && { ...when, text: source.slice(0, lead + length) };

  const days = SHORT_DAYS.exec(from);
  const month = days ? null : SHORT_MONTH.exec(from);
  const short = days ?? month;
  if (short) {
    const last = point(from.slice(short[0].length), order);
    if (last?.exact === 'day') {
      const first = make(last.start.slice(0, 4), month ? monthOf(month[2]!) : Number(last.start.slice(5, 7)), Number(short[1]), '');
      if (first && first.start < last.start) return done({ ...first, end: last.start }, short[0].length + last.text.length);
    }
  }
  const first = point(from, order);
  if (!first) {
    const year = lead ? null : YEAR.exec(from);
    return year ? { start: `${year[1]}-01-01`, exact: 'year', text: year[0] } : null;
  }
  const join = JOIN.exec(from.slice(first.text.length));
  const last = join && first.exact === 'day' ? point(from.slice(first.text.length + join[0].length), order) : null;
  return last?.exact === 'day' && last.start > first.start
    ? done({ ...first, end: last.start }, first.text.length + join![0].length + last.text.length)
    : done(first, first.text.length);
}
