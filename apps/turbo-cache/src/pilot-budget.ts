import type { BudgetTransaction } from './budget-object';

export const PILOT_USAGE = 'pilot-usage-v1';

// One trial, no automatic replenishment. Reserve all writes as retained even
// when a PUT overwrites an object or the upstream write eventually fails.
// These caps bound admitted work. Rejected ingress still needs an edge stop.
const limits = { requests: 1000, writes: 50, bytes: 2 * 1024 ** 3 };
type Usage = typeof limits;

export async function reservePilot(
  txn: BudgetTransaction,
  write: boolean,
  bytes: number
) {
  const stored = await txn.get<Usage>(PILOT_USAGE);
  // A missing counter is a first use only if no method has spent a slot.
  // Scan the bounded legacy keyspace once, inside the same transaction.
  if (stored === undefined) {
    for (const operation of ['class-a', 'class-b']) {
      for (let slot = 0; slot < 50; slot++) {
        if ((await txn.get('pilot-v1-' + operation + '-' + slot)) !== undefined)
          return false;
      }
    }
  }
  const used =
    stored === undefined ? { requests: 0, writes: 0, bytes: 0 } : stored;
  if (
    !used ||
    !Number.isSafeInteger(used.requests) ||
    used.requests < 0 ||
    !Number.isSafeInteger(used.writes) ||
    used.writes < 0 ||
    used.writes > used.requests ||
    !Number.isSafeInteger(used.bytes) ||
    used.bytes < 0
  )
    return false;
  const next = {
    requests: used.requests + 1,
    writes: used.writes + Number(write),
    bytes: used.bytes + bytes,
  };
  if (
    next.requests > limits.requests ||
    next.writes > limits.writes ||
    next.bytes > limits.bytes
  )
    return false;
  await txn.put(PILOT_USAGE, next);
  return true;
}
