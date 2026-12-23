import type { Tables } from './supabase';

export type FinanceBudget = Omit<Tables<'finance_budgets'>, 'currency'> & {
  /** Currency of `amount` and `spent`. Absent while it cannot be named. */
  currency?: string;
  /** Some spending has no exchange rate, so it is not in `spent`. */
  is_incomplete?: boolean;
};

export interface FinanceBudgetStatus {
  budget_id: string;
  budget_name: string;
  /** Currency of the amounts. Absent while it cannot be named. */
  currency?: string;
  amount: number;
  spent: number;
  /** Some spending has no exchange rate, so it is not in `spent`. */
  is_incomplete?: boolean;
  remaining: number;
  percentage_used: number;
  is_over_budget: boolean;
  is_near_threshold: boolean;
}
