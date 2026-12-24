import { type Section, sectionFor } from '../../chat-files/number-format';

const formats = new Map<string, Intl.NumberFormat>();
function number(language: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${language}${JSON.stringify(options)}`;
  if (!formats.has(key)) formats.set(key, new Intl.NumberFormat(language, options));
  return formats.get(key)!;
}
/** 15 digits, which is all that Excel keeps: a barcode has 13. */
const general = (n: number, language: string) => number(language, { maximumSignificantDigits: 15, useGrouping: false }).format(n);

const DIGIT = /[0#?]/;
const signs = (section: Section) => section.pieces.flatMap((piece) => Object.values(piece) as string[]).join('').match(/[-–—−(]/g)?.length ?? 0;

/** The number as its section wants it, or undefined when this does not know the format or it would hide the number. */
function formatted(n: number, format: string, language: string): string | undefined {
  const section = sectionFor(format, n);
  if (!section) return;
  // One entry for each letter: whether it stands for itself.
  const letters = section.pieces.flatMap((piece) => 'say' in piece ? [...piece.say].map((text) => ({ text, own: true })) : [...piece.code].map((text) => ({ text, own: false })));
  const code = letters.map(({ text, own }) => own ? ' ' : text).join('');
  const written = (from: number, to?: number) => letters.slice(from, to).map(({ text }) => text).join('');
  if (n === 0 && !code.includes('0')) {
    // For zero a file can ask for a dash and no digit at all.
    const dash = letters.filter(({ text, own }) => own || !/[#?.,]/.test(text)).map(({ text }) => text).join('').trim();
    return /[-–—]/.test(dash) ? dash : undefined;
  }
  let [from, end] = [code.search(DIGIT), code.length];
  while (end > 0 && !DIGIT.test(code[end - 1]!)) end -= 1;
  if (from < 0) return;
  if (code[from - 1] === '.') from -= 1;
  while (code[end] === ',') end += 1;
  const shape = /^([#0?,]*)(?:\.([#0?]*))?(,*)(?:E([+-])(0+))?$/i.exec(code.slice(from, end));
  // Letters around the digits stand for something this does not know, and so does a sign between them.
  if (!shape || /[a-z@]/i.test(code.slice(0, from) + code.slice(end))) return;
  const [, digits = '', part = '', after = '', sign, power] = shape;
  const whole = digits.replace(/,+$/, '');
  const thousands = digits.length - whole.length + after.length;
  const percent = code.match(/%/g)?.length ?? 0;
  // A computer holds 0.285 a little too small. Excel counts with 15 digits and rounds what a person sees.
  const value = Number((Math.abs(n) * 100 ** percent / 1_000 ** thousands).toPrecision(15));
  if (!Number.isFinite(value)) return;
  const [least, most] = [part.replaceAll(/[^0]/g, '').length, part.length];
  if (most > 20) return;
  let text: string;
  if (power) {
    if (whole.length > 1 || thousands) return;
    const parts = number(language, { notation: 'scientific', minimumFractionDigits: least, maximumFractionDigits: most }).formatToParts(value);
    const at = parts.findIndex(({ type }) => type === 'exponentSeparator');
    const size = parts.slice(at + 1).map(({ value }) => value).join('');
    text = `${parts.slice(0, at).map(({ value }) => value).join('')}E${size.startsWith('-') ? '-' : sign === '+' ? '+' : ''}${size.replace('-', '').padStart(power.length, '0')}`;
  } else {
    text = number(language, {
      minimumIntegerDigits: Math.min(21, Math.max(1, whole.replaceAll(/[^0]/g, '').length)), useGrouping: whole.includes(','), minimumFractionDigits: least, maximumFractionDigits: most,
    }).format(value);
    // "0M" for 1,234 would say that there is nothing.
    if (thousands && n !== 0 && !/[1-9]/.test(text)) return;
  }
  // A section that is only for less than zero can say so itself. Some files do it only by a color, which is not shown here.
  const minus = n < 0 && !(section.below && signs(section) > (section.usual ? signs(section.usual) : 0)) ? '-' : '';
  return `${minus}${written(0, from)}${text}${written(end)}`.trim();
}

/**
 * A number as the file wants it written, in the way of the chosen language. A format this does not know, or one that would
 * hide the number, gives the plain one: what is shown is always what is in the file.
 */
export const numberText = (n: number, format: string, language: string) => (format ? formatted(n, format, language) : undefined) ?? general(n, language);

/** The same for many numbers with one format. The usual formats are not taken apart for every number. */
export function numberWriter(format: string, language: string): (n: number) => string {
  const usual = /^(#,##)?0(?:\.(0{1,20}))?$/.exec(format);
  if (!usual) return (n) => numberText(n, format, language);
  const digits = usual[2]?.length ?? 0;
  const plain = number(language, { minimumIntegerDigits: 1, useGrouping: Boolean(usual[1]), minimumFractionDigits: digits, maximumFractionDigits: digits });
  return (n) => `${n < 0 ? '-' : ''}${plain.format(Number(Math.abs(n).toPrecision(15)))}`;
}
