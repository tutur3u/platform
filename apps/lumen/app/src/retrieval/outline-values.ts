/** A date, an amount or a phone number, which people write in many ways. */
export interface Value {
  start: number;
  end: number;
  /** What a question that names it looks for. 5/10 is looked for as October and as May. */
  exact: string[];
  /** What says a little less, such as the same day without a year. */
  wider: string[];
  /** Everything a text that names it can be found by. */
  holds: string[];
}

type Keys = Omit<Value, 'start' | 'end'>;

const monthName = (style: 'long' | 'short', at: number) =>
  new Intl.DateTimeFormat('en-US', { month: style, timeZone: 'UTC' }).format(Date.UTC(2026, at, 1));
const LONG = Array.from({ length: 12 }, (_, at) => monthName('long', at));
const monthOf = (name: string) => LONG.findIndex((long) => long.slice(0, 3).toLowerCase() === name.slice(0, 3).toLowerCase()) + 1;

const Y = '((?:19|20)\\d\\d)';
const M = '(1[0-2]|0?[1-9])';
const D = '(3[01]|[12]\\d|0?[1-9])';
const NAME = `(${LONG.join('|')}|Sept|${LONG.map((_, at) => monthName('short', at)).join('|')})\\.?`;
const TH = '(?:st|nd|rd|th)?';
const NGAY = '(?:ng[àa]y\\s)?';
const THANG = 'th[áa]ng\\s';
const NAM = '(?:\\sn[ăa]m\\s|/|,\\s)';
const END = '(?![\\p{L}\\p{N}]|[/.-]\\d)';

const two = (value: string | number) => String(value).padStart(2, '0');

function day(year: string | undefined, month: string | number, date: string): Keys | null {
  if (Number(month) > 12 || Number(month) < 1 || Number(date) > 31 || Number(date) < 1) return null;
  const [m, d] = [two(month), two(date)];
  const any = `#-${m}-${d}`;
  return year ? { exact: [`#${year}-${m}-${d}`], wider: [any], holds: [`#${year}-${m}-${d}`, any, `#${year}-${m}`, `#-${m}`] }
    : { exact: [any], wider: [], holds: [any, `#-${m}`] };
}

const wholeMonth = (year: string | undefined, month: string | number): Keys => {
  const any = `#-${two(month)}`;
  return year ? { exact: [`#${year}-${two(month)}`], wider: [any], holds: [`#${year}-${two(month)}`, any] } : { exact: [any], wider: [], holds: [any] };
};

/** Which number is the month differs between countries, so both ways are kept where both are dates. */
function either(year: string | undefined, a: string, b: string): Keys | null {
  const found = [day(year, b, a), a === b ? null : day(year, a, b)].filter((keys) => keys !== null);
  const all = (part: keyof Keys) => [...new Set(found.flatMap((keys) => keys[part]))];
  return found.length ? { exact: all('exact'), wider: all('wider'), holds: all('holds') } : null;
}

function amount(whole: string, part = ''): Keys {
  const digits = whole.replace(/\D/g, '');
  const short = part.replace(/0+$/, '');
  const written = part ? `#${digits}.${part}` : digits;
  const plain = short ? `#${digits}.${short}` : digits;
  return { exact: [written], wider: plain === written ? [] : [plain], holds: [...new Set([written, plain])] };
}

function phone(text: string): Keys | null {
  const digits = text.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 13) return null;
  // The end is the same with a country code and with a zero in its place.
  const key = `#p${digits.slice(-9)}`;
  return { exact: [key], wider: [], holds: [key] };
}

const rule = (pattern: string, read: (match: string[]) => Keys | null, flags = 'giu') =>
  ({ pattern: new RegExp(`(?<![\\p{L}\\p{N}])${pattern}`, flags), read });

/** The most telling first. What one rule reads, no later one reads again. */
const RULES = [
  rule(`${Y}([-/.])${M}\\2${D}(?!\\d)`, ([, y, , m, d]) => day(y, m!, d!)),
  rule(`${NGAY}(\\d\\d?)([-/.])(\\d\\d?)\\2${Y}(?!\\d)`, ([, a, , b, y]) => either(y, a!, b!)),
  rule(`${Y}-${M}${END}`, ([, y, m]) => wholeMonth(y, m!)),
  rule(`(?:${THANG})?${M}[/-]${Y}${END}`, ([, m, y]) => wholeMonth(y, m!)),
  rule(`${D}${TH}\\s(?:of\\s)?${NAME}(?:,?\\s${Y})?${END}`, ([, d, name, y]) => day(y, monthOf(name!), d!)),
  rule(`${NAME}\\s${D}${TH}(?:,?\\s${Y})?${END}`, ([, name, d, y]) => day(y, monthOf(name!), d!)),
  rule(`${NAME},?\\s${Y}${END}`, ([, name, y]) => wholeMonth(y, monthOf(name!))),
  rule(`${NGAY}${D}\\s${THANG}${M}(?:${NAM}${Y})?${END}`, ([, d, m, y]) => day(y, m!, d!)),
  rule(`${NGAY}(\\d\\d?)/(\\d\\d?)(?:\\sn[ăa]m\\s${Y})?${END}`, ([, a, b, y]) => either(y, a!, b!)),
  rule(`${THANG}${M}(?:${NAM}${Y})?${END}`, ([, m, y]) => wholeMonth(y, m!)),
  // In small letters some names of months are other words too.
  rule(`(${LONG.filter((name) => name.length > 3).join('|')})${END}`, ([, name]) => wholeMonth(undefined, monthOf(name!)), 'gu'),
  rule('(?:\\+\\d|\\(0|0)[\\d .()-]{7,20}\\d(?![\\p{L}\\p{N}])', ([text]) => phone(text!)),
  rule('(?<!\\d[.,])(\\d{1,3}([.,\\u00a0\\u202f])\\d{3}(?:\\2\\d{3})*)(?:[.,](\\d\\d?))?(?!\\d|[.,]\\d)', ([, whole, , part]) => amount(whole!, part)),
  rule('(?<!\\d[.,])(\\d+)[.,](\\d\\d?)(?!\\d|[.,]\\d)', ([, whole, part]) => amount(whole!, part)),
  rule('(\\d{3,})(?=\\p{L})', ([, whole]) => amount(whole!)),
];
const MAY_HOLD = new RegExp(`\\d|${LONG.join('|')}`);

/** The dates, amounts and phone numbers of a text, each with keys that are the same however it was written. */
export function valuesIn(text: string): Value[] {
  if (!MAY_HOLD.test(text)) return [];
  const taken = new Uint8Array(text.length);
  const found: Value[] = [];
  for (const { pattern, read } of RULES) {
    for (const match of text.matchAll(pattern)) {
      const [start, end] = [match.index, match.index + match[0].length];
      if (taken[start] || taken[end - 1]) continue;
      const keys = read(match as unknown as string[]);
      if (!keys) continue;
      taken.fill(1, start, end);
      found.push({ start, end, ...keys });
    }
  }
  return found;
}
