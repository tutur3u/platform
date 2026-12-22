import type { Tables } from './supabase';

export type FinanceBudget = Tables<'finance_budgets'> & {
  /** Currency of `amount` and `spent`. Absent while it cannot be named. */
  currency?: string;
};

export interface FinanceBudgetStatus {
  budget_id: string;
  budget_name: string;
  /** Currency of the amounts. Absent while it cannot be named. */
  currency?: string;
  amount: number;
  spent: number;
  remaining: number;
  percentage_used: number;
  is_over_budget: boolean;
  is_near_threshold: boolean;
}
