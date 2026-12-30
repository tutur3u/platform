import type { OperationClass } from './budget';
import type { BudgetTransaction } from './budget-object';

// Upper estimate of what admitted work costs, in billionths of a dollar.
// Free allowances are ignored and every stored byte is charged for a whole
// month. Requests refused before admission are not part of this estimate; the
// edge rule has to bound those.
export const SPEND_KEY = 'spend-v1';
const NANOS_PER_CENT = 10_000_000;
const REQUEST_NANOS = 10_000;
const OPERATION_NANOS = { 'class-a': 4_500, 'class-b': 360 } as const;
// 0.0185 dollars per GB and month, rounded up.
const STORED_NANOS_PER_1000_BYTES = 19;

export interface Spend {
  month: string;
  nanos: number;
}

export function costNanos(
  operation: OperationClass,
  count: number,
  bytes: number
) {
  return (
    REQUEST_NANOS +
    count * OPERATION_NANOS[operation] +
    Math.ceil(bytes / 1000) * STORED_NANOS_PER_1000_BYTES
  );
}

export async function readSpend(
  txn: BudgetTransaction,
  month: string
): Promise<Spend> {
  const stored = await txn.get<Spend>(SPEND_KEY);
  if (stored === undefined) return { month, nanos: 0 };
  if (
    !stored ||
    typeof stored.month !== 'string' ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(stored.month) ||
    stored.month > month ||
    !Number.isSafeInteger(stored.nanos) ||
    stored.nanos < 0
  )
    throw new Error('invalid_spend');
  return stored.month === month ? stored : { month, nanos: 0 };
}

export function reaches(spend: Spend, cents: number) {
  return spend.nanos >= cents * NANOS_PER_CENT;
}
