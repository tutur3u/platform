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
