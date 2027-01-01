import type { BudgetTransaction } from './budget-object';
import type { Family } from './identity';

// One small record per family. Main runs reserve in increasing order, once
// each, so an entry is never written twice and an older run that finishes late
// cannot replace a newer one as the entry readers get.
export interface EntryRecord {
  reserved: number;
  latest: number | null;
}

const key = (family: Family) => `entry-v1-${family}`;
const isRun = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0;

export async function readEntry(
  txn: BudgetTransaction,
  family: Family
): Promise<EntryRecord | null> {
  const stored = await txn.get<EntryRecord>(key(family));
  if (stored === undefined) return null;
  if (
    !stored ||
    !isRun(stored.reserved) ||
    (stored.latest !== null &&
      (!isRun(stored.latest) || stored.latest > stored.reserved))
  )
    throw new Error('invalid_entry');
  return stored;
}

export function canReserve(entry: EntryRecord | null, runId: number) {
  return !entry || runId > entry.reserved;
}

export async function reserveEntry(
  txn: BudgetTransaction,
  family: Family,
  entry: EntryRecord | null,
  runId: number
) {
  await txn.put(key(family), {
    reserved: runId,
    latest: entry?.latest ?? null,
  });
}

// Called after the object is stored. A newer reservation may already exist.
export async function publishEntry(
  txn: BudgetTransaction,
  family: Family,
  runId: number
) {
  const entry = await readEntry(txn, family);
  if (!entry || runId > entry.reserved) return false;
  if (entry.latest !== null && entry.latest >= runId) return false;
  await txn.put(key(family), { reserved: entry.reserved, latest: runId });
  return true;
}
