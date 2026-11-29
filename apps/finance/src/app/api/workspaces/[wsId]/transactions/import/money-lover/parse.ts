// Money Lover writes plain signed decimals ("-50000", "1250.5"). Grouped or
// locale-formatted text such as "-50,000" or "1.234.567" is ambiguous, so it is
// rejected rather than truncated by a partial numeric parse.
const AMOUNT_PATTERN = /^[+-]?\d+(?:\.\d+)?$/;
const DATE_PATTERN = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

/** Parse a Money Lover amount, or return null when it is not an exact finite value. */
export function parseMoneyLoverAmount(input: unknown): number | null {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (!AMOUNT_PATTERN.test(text)) return null;
  const amount = Number(text);
  if (Math.abs(amount) > Number.MAX_SAFE_INTEGER) return null;
  return amount === 0 ? 0 : amount;
}

/** Convert a DD/MM/YYYY calendar date to YYYY-MM-DD, or null when it is not a real date. */
export function parseMoneyLoverDate(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const match = DATE_PATTERN.exec(input.trim());
  if (!match) return null;
  const [, day, month, year] = match.map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month! - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${match[3]}-${match[2]!.padStart(2, '0')}-${match[1]!.padStart(2, '0')}`;
}
