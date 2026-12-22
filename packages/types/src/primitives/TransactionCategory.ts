import type { Entity } from './Entity';

export interface TransactionCategory extends Entity {
  description?: string | null;
  is_expense?: boolean;
  ws_id?: string;
  icon?: string | null;
  color?: string | null;
}

/**
 * Extended TransactionCategory with computed aggregation fields
 * over the transactions the signed-in member may see
 */
export interface TransactionCategoryWithStats extends TransactionCategory {
  /** Total absolute amount of the visible transactions in this category */
  amount?: number;
  /** Count of the visible transactions in this category */
  transaction_count?: number;
}
