export const BUDGET_CURRENCIES = [
  'USD', 'VND', 'EUR', 'GBP', 'JPY', 'CNY', 'KRW', 'SGD', 'THB', 'INR', 'AUD', 'CAD',
] as const;
export type BudgetCurrency = (typeof BUDGET_CURRENCIES)[number];

export const budgetCurrency = (value: unknown) => BUDGET_CURRENCIES.find((code) => code === value);

export function budgetLimits(currency: BudgetCurrency) {
  const whole = currency === 'VND' || currency === 'JPY' || currency === 'KRW';
  return { step: whole ? 1 : 0.01, max: currency === 'USD' ? 1_000_000 : 1_000_000_000_000 };
}

export function validBudget(amount: unknown, currency: BudgetCurrency): amount is number {
  const { step, max } = budgetLimits(currency);
  return typeof amount === 'number' && amount >= step && amount <= max
    && Number(amount.toFixed(step === 1 ? 0 : 2)) === amount;
}

export interface Budget {
  /** The limit stays in its chosen currency. Usage and projection always remain USD. */
  monthly: number | null;
  currency: BudgetCurrency;
  spent: number;
  projection: number;
  /** Whether there was enough use this month to say where it is heading. Without it nobody is shown `projection`. */
  enough: boolean;
  unpriced: number;
  /** Dollars for requests of unknown cost, at the ordinary prices. Never part of `spent`, but the limit counts it. */
  uncounted: number;
  /** How many requests may have cost more than `spent` says. */
  atLeast: number;
  quote: { perUsd: number; asOf: number; stale: boolean } | null;
  alert: boolean;
}

export function budgetAmount(dollars: number, budget: Pick<Budget, 'currency' | 'quote'>) {
  if (budget.currency === 'USD') return dollars;
  return budget.quote ? dollars * budget.quote.perUsd : null;
}

const DAY = 86_400_000;
/** From this share of the limit on, the person hears about it even without an estimate. */
const CLOSE = 0.8;

/**
 * Where a month is heading if the rest of it goes like the days so far. Those start with the first use ever when that was
 * in this month, so the days before it do not make it look cheaper. Less than a week, or fewer than five days with use, is
 * too little to say anything.
 */
export function monthAhead({ start, end, now, first, days }: { start: number; end: number; now: number; first: number | null; days: number }) {
  const from = first !== null && first > start && first <= now ? first : start;
  const past = Math.max(DAY, now - from);
  return { times: 1 + Math.max(0, end - now) / past, enough: past >= 7 * DAY && days >= 5 };
}

/** Whether the limit needs a look: it is nearly used up, or the month is heading for it. */
export const budgetAlert = (monthly: number | null, used: number | null, projected: number | null, enough: boolean) =>
  monthly !== null && used !== null && (used >= CLOSE * monthly || (enough && projected !== null && projected >= monthly));
