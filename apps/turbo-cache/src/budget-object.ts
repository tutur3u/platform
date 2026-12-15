import { sha256Hex } from './auth';
import {
  admit,
  type BudgetState,
  isAdmissionRequest,
  rollState,
  trip,
} from './budget';
import { type Env, readConfig } from './config';

export const BUDGET_STORAGE_KEY = 'budget-v2';
// Keep the existing budget record unchanged. Rotate the approval on reset so
// even a same-millisecond re-trip with identical usage invalidates old approvals.
const RESUMES_KEY = 'budget-v2-resumes';

export interface BudgetTransaction {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}

export interface BudgetStorage extends BudgetTransaction {
  transaction<T>(callback: (txn: BudgetTransaction) => Promise<T>): Promise<T>;
}

function json(body: unknown, status = 200, snapshot?: string) {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      ...(snapshot && { 'X-Budget-Snapshot-SHA256': snapshot }),
    },
  });
}

// Bind to the raw persisted counters, including those hidden by a forward
// rollover in the public view. Approvals expire on UTC day change.
async function snapshotFor(
  txn: BudgetTransaction,
  s: BudgetState,
  day: string
) {
  const prior = await txn.get<number>(RESUMES_KEY);
  const resumes = prior === undefined ? 0 : prior;
  if (
    !Number.isSafeInteger(resumes) ||
    resumes < 0 ||
    resumes === Number.MAX_SAFE_INTEGER
  )
    throw new Error('invalid_revision');
  const fields: (string | number | boolean | null)[] = [
    day,
    s.day,
    s.month,
    s.dailyClassA,
    s.dailyClassB,
    s.dailyWriteBytes,
    s.monthlyClassA,
    s.fence.tripped,
    s.fence.reason ?? null,
    s.fence.at ?? null,
  ];
  if (resumes) fields.push(resumes);
  return { digest: await sha256Hex(JSON.stringify(fields)), resumes };
}

export class TurboCacheBudget {
  constructor(
    private readonly state: { storage: BudgetStorage },
    private readonly env: Env,
    private readonly clock: () => Date = () => new Date()
  ) {}

  async fetch(request: Request): Promise<Response> {
    try {
      const { pathname, searchParams } = new URL(request.url);

      if (request.method === 'POST' && pathname === '/admit') {
        const body: unknown = await request.json().catch(() => null);
        if (!isAdmissionRequest(body)) return json({ error: 'invalid' }, 400);
        return await this.state.storage.transaction(async (txn) => {
          const current = await txn.get<BudgetState>(BUDGET_STORAGE_KEY);
          if (current === undefined)
            return json({ allowed: false, reason: 'budget_unavailable' }, 503);
          const result = admit(
            current,
            body,
            readConfig(this.env).budget,
            this.clock()
          );
          if (result.allowed) await txn.put(BUDGET_STORAGE_KEY, result.state);
          return json({ allowed: result.allowed, reason: result.reason });
        });
      }

      if (request.method === 'POST' && pathname === '/fence') {
        const body: unknown = await request.json().catch(() => null);
        if (
          !body ||
          typeof body !== 'object' ||
          !('action' in body) ||
          (body.action !== 'trip' && body.action !== 'reset') ||
          Object.keys(body).some(
            (k) => k !== 'action' && k !== 'expectedSha256'
          )
        )
          return json({ error: 'invalid' }, 400);
        const expected =
          'expectedSha256' in body ? body.expectedSha256 : undefined;
        return await this.state.storage.transaction(async (txn) => {
          // Neither action initializes storage or consults legacy R2 state.
          const stored = await txn.get<BudgetState>(BUDGET_STORAGE_KEY);
          if (stored === undefined)
            return json({ error: 'budget_unavailable' }, 503);
          const now = this.clock();
          const current = rollState(stored, now);
          const resume = body.action === 'reset';
          if (resume) {
            if (
              typeof expected !== 'string' ||
              !/^[a-f0-9]{64}$/.test(expected)
            )
              return json({ error: 'invalid' }, 400);
            const { digest, resumes } = await snapshotFor(
              txn,
              stored,
              current.day
            );
            if (expected !== digest)
              return json({ error: 'snapshot_mismatch' }, 409);
            if (
              !current.fence.tripped ||
              current.fence.reason !== 'operator' ||
              current.monthlyClassA >=
                readConfig(this.env).budget.monthlyClassAFence
            )
              return json({ error: 'not_resumable' }, 409);
            await txn.put(RESUMES_KEY, resumes + 1);
          }
          // An emergency trip needs no approval and never replaces another stop.
          if (!resume && current.fence.tripped) return json(current);
          const next = resume
            ? { ...current, fence: { tripped: false } }
            : trip(current, 'operator', now);
          await txn.put(BUDGET_STORAGE_KEY, next);
          return json(next);
        });
      }

      if (request.method === 'GET' && pathname === '/state') {
        return await this.state.storage.transaction(async (txn) => {
          const stored = await txn.get<BudgetState>(BUDGET_STORAGE_KEY);
          if (stored === undefined)
            return json({ error: 'budget_unavailable' }, 503);
          const current = rollState(stored, this.clock());
          if (searchParams.has('status')) return json(current);
          const snapshot = await snapshotFor(txn, stored, current.day);
          return json(current, 200, snapshot.digest);
        });
      }

      return json({ error: 'not_found' }, 404);
    } catch {
      // Never retry an ambiguous reservation or grant artifact access on failure.
      // Transactions and DO output gates preserve committed charges across restarts.
      return json({ allowed: false, reason: 'budget_unavailable' }, 503);
    }
  }
}
