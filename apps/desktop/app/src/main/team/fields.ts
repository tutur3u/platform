/** Helpers for what a team screen takes out of an answer. */

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Exactly these fields, or nothing. */
export function only(
  value: unknown,
  names: readonly string[]
): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const same = Object.keys(value).sort().join() === [...names].sort().join();
  return same ? value : null;
}

/** Ends a line, or turns the text around it. */
const MARKS =
  /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]+/gu;

/** One line of somebody else's words, or null. */
export function line(value: unknown, length: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value
    .slice(0, 4 * length)
    .normalize('NFC')
    .replace(MARKS, ' ')
    .trim();
  return [...text].slice(0, length).join('') || null;
}

/** A name never shows an address of a person. */
export function personName(value: unknown): string | null {
  const name = line(value, 80);
  return name === null || /[@\uff20]/.test(name) ? null : name;
}

const KEYS = [
  /\b(?:gh[a-z]_|github_pat_|glpat-|sk[-_]|pk[-_]|rk[-_]|xox[a-z]-|npm_|sbp_|sb_secret_|whsec_|re_)[\w-]{8,}/i,
  /\b(?:AKIA|ASIA)[A-Z0-9]{12,}/,
  /\bAIza[\w-]{20,}/,
  /\beyJ[\w-]{8,}/,
  /-----BEGIN/,
  /:\/\/[^\s/@]+:[^\s/@]+@/,
  /\b(?:password|passwd|secret|token|api[ _-]?key|bearer)\b\s*[:= ]\s*\S{8,}/i,
  // Long and without a gap, as no word is.
  /[\w+/=-]{32,}/,
];
/** Whether a line may hold a key. A line too many is hidden, rather than one too few. */
export const mayHoldKey = (text: string): boolean =>
  KEYS.some((key) => key.test(text));

const NUMBER = '(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)';
const ADDRESSES = [
  // Of a person, or of a package with its version.
  /[^\s<>()"'`[{,:;/]@[^\s<>()]/,
  /[a-z][a-z\d+.-]*:\/\/|\bwww\./i,
  // Four numbers. A version has three.
  new RegExp(`(?<![\\d.])(?:${NUMBER}\\.){3}${NUMBER}(?!\\d|\\.\\d)`),
  /(?<![\w:])(?:[\da-f]{0,4}:){2,7}[\da-f]{0,4}(?![\w:])/i,
  // A computer in a network of our own.
  /[\w-]\.(?:local|internal|lan|ts\.net)(?![\w-])/i,
];
/**
 * Whether a line may hold the address of a person, a page or a computer. Marks
 * that nobody sees could stand in the middle of one, or right behind it.
 */
export function mayHoldAddress(text: string): boolean {
  const plain = text.normalize('NFKC');
  return ['', ' '].some((gap) => {
    const seen = plain.replace(MARKS, gap);
    return ADDRESSES.some((address) => address.test(seen));
  });
}

/** Null for a null, undefined for what is missing or wrong. */
export function count(value: unknown): number | null | undefined {
  if (value === null) return null;
  return Number.isSafeInteger(value) && Number(value) >= 0
    ? Number(value)
    : undefined;
}
