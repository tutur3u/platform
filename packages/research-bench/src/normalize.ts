/**
 * Text comparison used by scoring. Scanned text is folded to ASCII uppercase
 * and Vietnamese renderings keep diacritics, so names compare after removing
 * marks, case and punctuation. Numbers compare by digits, so `1,234,567`,
 * `1.234.567` and `1234567` are one amount.
 */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function containsPhrase(haystack: string, needle: string): boolean {
  const target = normalizeText(needle);
  if (!target) return false;
  return ` ${normalizeText(haystack)} `.includes(` ${target} `);
}

/** Digit strings of every number, with thousands separators removed. */
export function numberDigits(text: string): string[] {
  return (text.match(/\d{1,3}(?:[.,\u00a0 ]\d{3})+(?!\d)|\d+/g) ?? []).map(
    (match) => match.replace(/\D/g, '')
  );
}

const monthNames = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/** True when `text` states the ISO date in any rendering the generator or a model might use. */
export function mentionsDate(text: string, iso: string): boolean {
  const [year, month, day] = iso.split('-').map(Number);
  if (!year || !month || !day) return false;
  const numbers = (text.match(/\d+/g) ?? []).map(Number);
  if (!numbers.includes(year) || !numbers.includes(day)) return false;
  if (numbers.includes(month)) return true;
  return ` ${normalizeText(text)} `.includes(` ${monthNames[month - 1]} `);
}

/** True when `text` contains the amount, whatever the separators. */
export function mentionsAmount(text: string, amount: number | string): boolean {
  const digits = String(amount).replace(/\D/g, '');
  return digits.length > 0 && numberDigits(text).includes(digits);
}

/**
 * Anchors a claim must share with its cited span to count as supported: every
 * number of three or more digits and every code-like token (letters with digits).
 */
export function claimAnchors(claim: string): string[] {
  const anchors = new Set<string>();
  for (const digits of numberDigits(claim))
    if (digits.length >= 3) anchors.add(digits);
  for (const token of claim.match(/\b[A-Za-z]+[-]?\d[\w-]*\b/g) ?? [])
    anchors.add(normalizeText(token));
  return [...anchors];
}

export function spanSupportsClaim(claim: string, span: string): boolean {
  if (!span.trim()) return false;
  const anchors = claimAnchors(claim);
  if (anchors.length > 0) {
    const digits = new Set(numberDigits(span));
    const text = ` ${normalizeText(span)} `;
    return anchors.every((anchor) =>
      /^\d+$/.test(anchor) ? digits.has(anchor) : text.includes(` ${anchor} `)
    );
  }
  const words = normalizeText(claim)
    .split(' ')
    .filter((word) => word.length >= 4);
  if (words.length === 0) return true;
  const spanWords = new Set(normalizeText(span).split(' '));
  const shared = words.filter((word) => spanWords.has(word)).length;
  return shared * 2 >= words.length;
}
