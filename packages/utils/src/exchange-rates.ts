export interface ExchangeRate {
  base_currency: string;
  target_currency: string;
  rate: number;
  date: string;
}

// A missing, zero, negative or non-finite rate cannot price a currency; using
// one would report a balance as zero, negative or NaN instead of unconvertible.
// NUMERIC rates are coerced so a decimal string still converts.
function usableRate(rate: unknown): number | null {
  const value = Number(rate);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Convert an amount from one currency to another using USD-based exchange rates.
 *
 * The first USD-based row for a currency in `rates` is authoritative: when that
 * row's rate is zero, negative, non-finite or missing, the conversion returns
 * null rather than falling back to a later row for the same currency. Callers
 * order `rates` (for example newest date first) to choose which row wins.
 *
 * @param amount - The amount to convert
 * @param fromCurrency - Source currency code (e.g., 'EUR')
 * @param toCurrency - Target currency code (e.g., 'VND')
 * @param rates - Array of USD-based exchange rates
 * @returns The converted amount, or null if conversion is not possible
 */
export function convertCurrency(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  rates: ExchangeRate[]
): number | null {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();

  if (from === to) return amount;

  // Find USD -> from and USD -> to rates
  const usdRate = (code: string) =>
    usableRate(
      code === 'USD'
        ? 1
        : rates.find(
            (r) =>
              r.base_currency === 'USD' &&
              r.target_currency.toUpperCase() === code
          )?.rate
    );

  const fromRate = usdRate(from);
  const toRate = usdRate(to);
  if (fromRate === null || toRate === null) return null;

  return amount * (toRate / fromRate);
}
