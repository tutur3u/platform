import { isSupportedCurrency } from './currencies';

// Money Lover CSV import rules shared by the finance import route and the
// import dialog preview, so a row the preview shows as valid is one the server
// accepts. Framework independent.
//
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

/**
 * Currency code of a row, '' when the file leaves it out, or null when it names
 * a currency a wallet cannot hold.
 */
export function parseMoneyLoverCurrency(input: unknown): string | null {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'string') return null;
  const code = input.trim().toUpperCase();
  return code === '' || isSupportedCurrency(code) ? code : null;
}

export interface MoneyLoverImportRow {
  amount: unknown;
  currency?: unknown;
  date: unknown;
  wallet: unknown;
}

/**
 * Amount, currency and ISO date of a row the import accepts, or null when the
 * import would reject it: an invalid amount, an unknown currency, an impossible
 * date, or a blank wallet.
 */
export function parseMoneyLoverRow(
  row: MoneyLoverImportRow
): { amount: number; currency: string; date: string } | null {
  const amount = parseMoneyLoverAmount(row.amount);
  const currency = parseMoneyLoverCurrency(row.currency);
  const date = parseMoneyLoverDate(row.date);
  const hasWallet = typeof row.wallet === 'string' && row.wallet.trim() !== '';
  return amount !== null && currency !== null && date !== null && hasWallet
    ? { amount, currency, date }
    : null;
}
