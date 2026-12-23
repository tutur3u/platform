import { WORKDAYS } from './repeat';
import { dated, type Draft, type Language, lastOf, starts, type Unit, words } from './repeat-grammar';

const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, other: 2, second: 2, third: 3, fourth: 4, '2nd': 2, '3rd': 3, '4th': 4,
};
const COUNT = '\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty';
const UNIT = '(minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|fortnights?|months?|quarters?|years?|yrs?)';
const DAY = '(?:mon(?:day)?s?|tue(?:s(?:day)?)?s?|wed(?:nesday)?s?|thu(?:r(?:s(?:day)?)?)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?)';
const PLURAL = '(?:mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)';
const list = (item: string) => `${item}(?:(?: ?, ?(?:and )?| and | & |/)${item})*`;
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const ORDER = '(first|1st|second|2nd|third|3rd|fourth|4th|last)';
const NTH = '(\\d{1,2})(?:st|nd|rd|th)';
const WORKDAY = '(?:weekday|workday|working day|business day)';
const EVERY = '(?:every|each)';

const count = (text: string) => NUMBERS[text] ?? Number(text);
const order = (text: string) => ({ first: 1, '1st': 1, last: -1 })[text] ?? count(text);
export const monthOf = (text: string) => ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(text.slice(0, 3)) + 1;
const weekdays = (text: string) => [...new Set([...text.matchAll(/mon|tue|wed|thu|fri|sat|sun/g)].map(([day]) => day.slice(0, 2).toUpperCase()))];
const numbers = (text: string) => [...text.matchAll(/\d+/g)].map(([n]) => Number(n));
function unit(text: string): [Unit, number] {
  if (text.startsWith('fortnight')) return ['week', 2];
  const found = ([['mi', 'minute'], ['h', 'hour'], ['d', 'day'], ['w', 'week'], ['mo', 'month'], ['q', 'quarter'], ['y', 'year']] as const).find(([start]) => text.startsWith(start))!;
  return [found[1], 1];
}
const days = (all: number[]) => all.length > 0 && all.every((n) => n >= 1 && n <= 31);

/** "first Monday", "last day", "last weekday" of a month or quarter. */
function placed(at: number, what: string, period: string): Draft | null {
  const quarter = period.startsWith('q');
  const base: Draft = { unit: 'month', ...(quarter && { months: at < 0 ? [3, 6, 9, 12] : [1, 4, 7, 10] }) };
  if (quarter && Math.abs(at) !== 1) return null;
  if (what === 'day') return { ...base, monthDays: [at] };
  if (/^(?:week|work|business)/.test(what)) return { ...base, days: WORKDAYS.split(','), positions: [at] };
  return { ...base, days: [`${at}${weekdays(what)[0]}`] };
}

const ADVERBS: Record<string, Draft> = {
  hourly: { unit: 'hour' }, daily: { unit: 'day' }, nightly: { unit: 'day' }, weekly: { unit: 'week' }, fortnightly: { unit: 'week', n: 2 }, monthly: { unit: 'month' }, quarterly: { unit: 'quarter' },
  yearly: { unit: 'year' }, annually: { unit: 'year' }, 'semi-annually': { unit: 'month', n: 6 }, semiannually: { unit: 'month', n: 6 },
  biweekly: { unit: 'week', ask: 'meaning', options: [{ rule: 'FREQ=WEEKLY;INTERVAL=2' }, { times: 2, freq: 'WEEKLY' }] },
  bimonthly: { unit: 'month', ask: 'meaning', options: [{ rule: 'FREQ=MONTHLY;INTERVAL=2' }, { times: 2, freq: 'MONTHLY' }] },
  biannually: { unit: 'year', ask: 'meaning', options: [{ rule: 'FREQ=MONTHLY;INTERVAL=6' }, { rule: 'FREQ=YEARLY;INTERVAL=2' }] },
};
const ADVERB = '(hourly|daily|nightly|weekly|fortnightly|monthly|quarterly|yearly|annually|semi-?annually|bi-?weekly|bi-?monthly|bi-?annually)';

type Build = (match: RegExpExecArray, today: string) => Draft | null;
const BASES: [RegExp, Build][] = [
  [words(`(?:(?:on )?the |${EVERY} )?${ORDER} (day|${WORKDAY}|${DAY}) (?:of|in) (?:the|each|every) (month|quarter)`), (m) => placed(order(m[1]!), m[2]!, m[3]!)],
  [words(`(?:(?:on )?the |${EVERY} )?(${list(NTH)}) (?:day )?of (?:the|each|every) month`), (m) => (days(numbers(m[1]!)) ? { unit: 'month', monthDays: numbers(m[1]!) } : null)],
  [words(`${EVERY} (?:year (?:on|in) )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MONTH}`), (m, today) => (dated(today, Number(m[1]), monthOf(m[2]!)) ? { unit: 'year', months: [monthOf(m[2]!)], monthDays: [Number(m[1])] } : null)],
  [words(`${EVERY} (?:year (?:on|in) )?${MONTH} (?:the )?(\\d{1,2})(?:st|nd|rd|th)?`), (m, today) => (dated(today, Number(m[2]), monthOf(m[1]!)) ? { unit: 'year', months: [monthOf(m[1]!)], monthDays: [Number(m[2])] } : null)],
  [words(`${EVERY} (${COUNT}|other|second|third|fourth|2nd|3rd|4th) ${UNIT}`), (m) => { const [name, times] = unit(m[2]!); return { unit: name, n: count(m[1]!) * times }; }],
  [words(`${EVERY} (other|second|third|fourth|2nd|3rd|4th) (${DAY})`), (m) => {
    const day = weekdays(m[2]!)[0]!;
    const n = count(m[1]!);
    if (m[1] === 'other') return { unit: 'week', n, days: [day] };
    return { unit: 'week', ask: 'meaning', options: [{ rule: `FREQ=WEEKLY;INTERVAL=${n};BYDAY=${day}` }, { rule: `FREQ=MONTHLY;BYDAY=${n}${day}` }] };
  }],
  [words(`${EVERY} ${WORKDAY}s?|on (?:weekdays|workdays|working days|business days)`), () => ({ unit: 'week', days: WORKDAYS.split(',') })],
  [words(`${EVERY} weekend|(?:on|at) weekends`), () => ({ unit: 'week', days: ['SA', 'SU'] })],
  [words(`${EVERY} (${list(DAY)})`), (m) => ({ unit: 'week', days: weekdays(m[1]!) })],
  [words(`${EVERY} ${UNIT}`), (m) => { const [name, n] = unit(m[1]!); return { unit: name, n }; }],
  [words(`${EVERY} ${MONTH}`), (m) => ({ unit: 'year', months: [monthOf(m[1]!)] })],
  [words(`(once|twice|(?:${COUNT}) times|(?:${COUNT})x) (?:an?|per|every|each) (hour|day|week|month|quarter|year)`), (m) => {
    const times = m[1] === 'once' ? 1 : m[1] === 'twice' ? 2 : count(m[1]!.replace(/x$|\s+times$/, ''));
    const [name] = unit(m[2]!);
    if (times === 1) return { unit: name };
    if (name === 'hour' || !times) return null;
    // Several times a day is still one entry a day.
    return name === 'day' ? { unit: 'day' } : { unit: name, ask: 'days', options: [{ times, freq: name === 'week' ? 'WEEKLY' : name === 'year' ? 'YEARLY' : 'MONTHLY' }] };
  }],
  [words(ADVERB), (m) => { const found = ADVERBS[m[1]!] ?? ADVERBS[m[1]!.replace('-', '')]; return found ? { ...found } : null; }],
  [new RegExp(`(?:(?<![\\p{L}\\p{N}])on\\s+|^\\s*)(${list(PLURAL).replaceAll(' ', '\\s+')})(?![\\p{L}\\p{N}])`, 'u'), (m) => ({ unit: 'week', days: weekdays(m[1]!) })],
];

/** "31 March 2027", "March", "2027-03-31", "the end of the year". A month alone runs to its end. */
export function endDate(text: string, today: string): { day: string; length: number } | null {
  const year = Number(today.slice(0, 4));
  const forms: [string, (m: RegExpExecArray) => string | null][] = [
    ['(\\d{4})-(\\d{2})-(\\d{2})', (m) => dated(today, Number(m[3]), Number(m[2]), Number(m[1]))],
    [`(?:the )?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MONTH}(?:,? (\\d{4}))?`, (m) => dated(today, Number(m[1]), monthOf(m[2]!), m[3] ? Number(m[3]) : undefined)],
    [`${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?`, (m) => dated(today, Number(m[2]), monthOf(m[1]!), m[3] ? Number(m[3]) : undefined)],
    [`(?:the end of )?${MONTH}(?: (\\d{4}))?`, (m) => {
      const month = monthOf(m[1]!);
      return lastOf(m[2] ? Number(m[2]) : month >= Number(today.slice(5, 7)) ? year : year + 1, month);
    }],
    ['(?:the )?end of (?:the |this )?(year|month)', (m) => (m[1] === 'year' ? `${year}-12-31` : lastOf(year, Number(today.slice(5, 7))))],
    ['(?:the end of )?(20\\d{2})', (m) => `${m[1]}-12-31`],
  ];
  for (const [form, build] of forms) {
    const match = starts(form).exec(text);
    if (match) { const day = build(match); return day ? { day, length: match[0].length } : null; }
  }
  return null;
}

function tail(rest: string, draft: Draft, today: string) {
  const at = (source: string) => starts(`,? ?${source}`).exec(rest);
  const asking = draft.ask === 'meaning' || draft.ask === 'days';
  let m = at('(?:at|@|from|between) \\d{1,2}(?:[:.]\\d{2})?(?: ?(?:am|pm|a\\.m|p\\.m))?(?: ?(?:to|-|–|and) ?\\d{1,2}(?:[:.]\\d{2})?(?: ?(?:am|pm))?)?(?: o[’\']clock)?')
    ?? at('(?:at (?:noon|midnight)|in the (?:morning|afternoon|evening))');
  if (m) return m[0].length;
  if ((m = at('(?:for )?(\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty) times')) && draft.count === undefined) { draft.count = count(m[1]!); return m[0].length; }
  if ((m = at(`for (?:the next )?(${COUNT}) ${UNIT}`))) { const [name, n] = unit(m[2]!); draft.length = { n: count(m[1]!) * n, unit: name }; return m[0].length; }
  if ((m = at('(?:until|till|til|through|ending|ends)(?: on)?'))) {
    const end = endDate(rest.slice(m[0].length), today);
    if (end) { draft.until = end.day; return m[0].length + end.length; }
    draft.ask ??= 'limit';
    return m[0].length;
  }
  if ((m = at('(?:starting|beginning|from)(?: on| from)?'))) {
    const start = endDate(rest.slice(m[0].length), today);
    if (!start) return 0;
    // A month alone starts on its first day.
    draft.start = new RegExp('\\d(?:st|nd|rd|th)?\\s+\\p{L}|\\p{L}\\s+\\d{1,2}(?!\\d)|\\d-', 'u').test(rest.slice(m[0].length, m[0].length + start.length)) ? start.day : `${start.day.slice(0, 8)}01`;
    return m[0].length + start.length;
  }
  if (asking || draft.days || draft.monthDays) return 0;
  if ((m = at(`on (?:the )?${ORDER} (day|${WORKDAY}|${DAY})(?: of the month)?`)) && (draft.unit === 'month' || draft.unit === 'quarter')) {
    const found = placed(order(m[1]!), m[2]!, draft.unit);
    // "Every 2 quarters" has no months of its own.
    if (!found || (found.months && (draft.n ?? 1) > 1)) return 0;
    Object.assign(draft, found);
    return m[0].length;
  }
  if ((m = at(`on (?:the )?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MONTH}`)) && draft.unit === 'year') { Object.assign(draft, { months: [monthOf(m[2]!)], monthDays: [Number(m[1])] }); return m[0].length; }
  if ((m = at(`on ${MONTH} (?:the )?(\\d{1,2})(?:st|nd|rd|th)?`)) && draft.unit === 'year') { Object.assign(draft, { months: [monthOf(m[1]!)], monthDays: [Number(m[2])] }); return m[0].length; }
  if ((m = at(`on (?:the )?(${list(NTH)})(?: day)?(?: of the month)?`) ?? at('on day (\\d{1,2}(?:(?: ?, ?(?:and )?| and )(?:day )?\\d{1,2})*)')) && (draft.unit === 'month' || draft.unit === 'quarter') && days(numbers(m[1]!))) { draft.monthDays = numbers(m[1]!); return m[0].length; }
  if ((m = at(`(?:on )?(${list(DAY)})`)) && draft.unit === 'week') { draft.days = weekdays(m[1]!); return m[0].length; }
  return 0;
}

const NEVER = words([
  'used to', 'no longer', '(?:not|n[’\']t) any ?more', 'stop(?:s|ped)?', 'quit', 'cancel(?:s|led|ed)?', 'previously', 'formerly', 'in the past', 'back then', 'ago', 'since', 'once upon', 'last (?:year|month|week|summer|winter|spring|autumn)',
  'was', 'were', 'met', 'had', 'did', 'went', 'came', 'never', 'not', 'cannot', '\\p{L}+n[’\']t', 'instead of', 'rather than', 'if', 'maybe', 'might', 'could', 'should we', 'shall we', 'would', 'perhaps', 'whether', 'probably',
  '(?:i|we|they|he|she|it|you) \\p{L}+ed', `every ${UNIT} (?:counts?|matters?|is|of (?:the|my|our|your|his|her|their|\\d))`, `(?:within|in|after|under) (?:${COUNT}) ${UNIT}`,
].join('|'));
const NOT_FORGET = words('(?:do not|don[’\']t|never) forget', 'g');
/** What may follow "weekly" when it says how often. Any other word makes it the name of something. */
const FREE = /^\s*(?:$|[.,;:!)–—-]|(?:on|at|until|till|for|by|in|from|starting|with|to|and|or|before|after|via|as|because|so|then|between|through|during|unless|when|while|here|there|please|together)(?![\p{L}]))/u;
const ALSO = new RegExp(`^\\s*(?:,|and|or|&|/)\\s*(?:and\\s+|or\\s+)?${ADVERB}`, 'u');

export const english: Language = {
  base(text, _loose, today) {
    for (const [pattern, build] of BASES) {
      const match = pattern.exec(text);
      const draft = match && build(match, today);
      if (match && draft) return { at: match.index, end: match.index + match[0].length, draft };
    }
    return null;
  },
  tail,
  never: (text) => /\?\s*$/.test(text) || NEVER.test(text.replace(NOT_FORGET, ' ')),
  named(before, phrase, rest) {
    if (!words(ADVERB).test(phrase.split(/\s/)[0]!)) return false;
    let next = rest;
    // "monthly and quarterly reports" names reports as well.
    for (let also = ALSO.exec(next); also; also = ALSO.exec(next)) next = next.slice(also[0].length);
    return /(?<!\p{L})(?:an?|the|our|my|your|their|his|her|its|this|that|last|next|first|latest|new|old|another|no)\s+$/u.test(before) || !FREE.test(next);
  },
  lunar: (text, repeating) => (repeating ? words('lunar(?: calendar| month| year)?').exec(text) : words('lunar (?:birthday|anniversary)').exec(text)),
};
