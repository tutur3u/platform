export type AmountProblem =
  | 'decimals'
  | 'not_positive'
  | 'too_large'
  | 'two_ways'
  | 'unreadable';

export interface AmountReading {
  /** The amount to send, or null when there is none to send. */
  amount: number | null;
  /** Why a text that was entered is refused. Null for an empty box. */
  problem: AmountProblem | null;
}

const refuse = (problem: AmountProblem): AmountReading => ({
  amount: null,
  problem,
});

/** The mark between thousands: a comma in English, a dot in Vietnamese. */
function thousandsMark(locale: string) {
  return (
    new Intl.NumberFormat(locale)
      .formatToParts(1_000_000)
      .find(({ type }) => type === 'group')?.value ?? ','
  );
}

function groupDigits(digits: string, locale: string) {
  return digits
    .replace(/^0+(?=\d)/u, '')
    .replace(/\B(?=(?:\d{3})+$)/gu, thousandsMark(locale));
}

function readWhole(digits: string): AmountReading {
  const amount = Number(digits);
  if (amount === 0) return refuse('not_positive');
  if (!Number.isSafeInteger(amount)) return refuse('too_large');
  return { amount, problem: null };
}

/**
 * Reads a text as a whole amount, or says why it cannot be one. Nothing is
 * rounded, cut off or guessed: 203.000.000 and 203,000,000 are the same amount
 * in every language, and 250.000 is refused where a dot may start decimals.
 */
export function readAmount(entered: string, locale: string): AmountReading {
  const text = entered
    .replace(/\s*(?:₫|đ|vnd)\s*$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!entered.trim()) return { amount: null, problem: null };
  if (/^[-−–] ?\d[\d., ]*$/u.test(text)) return refuse('not_positive');
  if (/^\d+$/u.test(text)) return readWhole(text);
  if (!/^\d[\d., ]*$/u.test(text)) return refuse('unreadable');

  const [, mark = '', decimals] =
    /^[1-9]\d{0,2}(?:([., ])\d{3})(?:\1\d{3})*((?!\1)[.,]\d*)?$/u.exec(text) ??
    [];
  if (mark && decimals !== undefined) return refuse('decimals');
  if (mark) {
    const isGrouped =
      mark === ' ' ||
      mark === thousandsMark(locale) ||
      text.split(mark).length > 2;
    return isGrouped
      ? readWhole(text.replaceAll(mark, ''))
      : refuse('two_ways');
  }
  return refuse(/^\d+[.,]\d*$/u.test(text) ? 'decimals' : 'unreadable');
}

/** An accepted amount in the page's own writing. Any other text stays as is. */
export function tidyAmount(text: string, locale: string) {
  const { amount } = readAmount(text, locale);
  return amount === null ? text : groupDigits(String(amount), locale);
}

/**
 * Keeps the thousands marks right while digits are typed or deleted. Null when
 * the person writes marks of their own, which must stay as they are written.
 */
export function regroupAmount(
  previous: string,
  next: string,
  locale: string
): string | null {
  const mark = thousandsMark(locale);
  const plain = (text: string) => text.replaceAll(mark, '');
  if (previous && previous !== groupDigits(plain(previous), locale)) {
    return null;
  }
  let start = 0;
  while (start < next.length && next[start] === previous[start]) start++;
  let end = next.length;
  let old = previous.length;
  while (end > start && old > start && next[end - 1] === previous[old - 1]) {
    end--;
    old--;
  }
  if (/\D/u.test(next.slice(start, end))) return null;
  return /^\d+$/u.test(plain(next)) ? groupDigits(plain(next), locale) : null;
}

/** Where the caret belongs once the marks around it have changed. */
export function caretAfterDigits(text: string, digits: number) {
  let left = digits;
  let at = 0;
  while (at < text.length && left > 0) {
    if (/\d/u.test(text[at]!)) left--;
    at++;
  }
  return at;
}
