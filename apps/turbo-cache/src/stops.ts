import type { BudgetTransaction } from './budget-object';
import { readEntry } from './entries';
import { type Family, isFamily } from './identity';

// Main stops all reads by machines when one of its runs contradicts another.
// The record has no end date. Only an operator clears it, and must name the run
// that caused it, so a stop that arrives in between stays in force.
export interface StopRecord {
  // The newest run that asked for a stop, or null while machines may read.
  run: number | null;
  at: string | null;
  // Machines get only runs above this one. Clearing a stop raises it, because
  // the results stored until then may include the contradictory one.
  after: number;
}

const key = (family: Family) => `stop-v1-${family}`;
const isRun = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0;

export async function readStop(
  txn: BudgetTransaction,
  family: Family
): Promise<StopRecord> {
  const stored = await txn.get<StopRecord>(key(family));
  if (stored === undefined) return { run: null, at: null, after: 0 };
  if (
    !stored ||
    !(stored.run === null || isRun(stored.run)) ||
    !(stored.after === 0 || isRun(stored.after))
  )
    throw new Error('invalid_stop');
  return stored;
}

async function recordStop(
  txn: BudgetTransaction,
  family: Family,
  runId: number,
  now: Date
) {
  const stop = await readStop(txn, family);
  if (stop.run !== null && stop.run >= runId) return stop;
  const next = { run: runId, at: now.toISOString(), after: stop.after };
  await txn.put(key(family), next);
  return next;
}

async function clearStop(
  txn: BudgetTransaction,
  family: Family,
  runId: number
) {
  const stop = await readStop(txn, family);
  if (stop.run !== runId) return null;
  const entry = await readEntry(txn, family);
  const after = Math.max(stop.after, runId, entry?.reserved ?? 0);
  const next = { run: null, at: null, after };
  await txn.put(key(family), next);
  return next;
}

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** Answers `/stops/<family>` inside the Durable Object. */
export async function handleStops(
  request: Request,
  family: string,
  transaction: <T>(
    callback: (txn: BudgetTransaction) => Promise<T>
  ) => Promise<T>,
  now: Date
): Promise<Response> {
  if (!isFamily(family)) return json({ error: 'not_found' }, 404);
  if (request.method === 'GET')
    return json(await transaction((txn) => readStop(txn, family)));
  if (request.method !== 'POST') return json({ error: 'not_found' }, 404);
  const body = (await request.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const run = body?.run;
  if (!isRun(run)) return json({ error: 'invalid' }, 400);
  if (body?.action === 'stop')
    return json(await transaction((txn) => recordStop(txn, family, run, now)));
  if (body?.action === 'clear') {
    const next = await transaction((txn) => clearStop(txn, family, run));
    return next ? json(next) : json({ error: 'stop_mismatch' }, 409);
  }
  return json({ error: 'invalid' }, 400);
}
