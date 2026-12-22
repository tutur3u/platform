import { isSupportedCurrency } from '../currencies';
import { normalizeAmount } from '../money';

const ROUNDING_CURRENCY = 'VND';
const ROUNDING_STEP = 1000;
const ROUNDING_MINIMUM = 10_000;

function normalizedCurrency(currency: string | null | undefined) {
  const code = currency?.trim().toUpperCase();
  return code && isSupportedCurrency(code) ? code : null;
}

/**
 * The amount an invoice charges in the currency of its wallet. A currency the
 * product does not know keeps the six decimals the invoice columns store.
 */
export function exactInvoiceTotal(
  total: number,
  walletCurrency: string | null | undefined
) {
  const currency = normalizedCurrency(walletCurrency);
  return currency ? normalizeAmount(total, currency) : Number(total.toFixed(6));
}

/**
 * The two totals the checkout may round to, or null when the total must stay
 * exact. Steps of 1,000 only make sense for đồng, and only on amounts large
 * enough for the step to stay small.
 */
export function invoiceRoundingChoices(
  total: number,
  walletCurrency: string | null | undefined
): { down: number; up: number } | null {
  if (!Number.isFinite(total)) return null;
  if (normalizedCurrency(walletCurrency) !== ROUNDING_CURRENCY) return null;
  const exact = exactInvoiceTotal(total, walletCurrency);
  if (exact < ROUNDING_MINIMUM) return null;
  return {
    down: Math.floor(exact / ROUNDING_STEP) * ROUNDING_STEP,
    up: Math.ceil(exact / ROUNDING_STEP) * ROUNDING_STEP,
  };
}
