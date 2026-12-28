import { reservePilot } from './pilot-budget';
import { sha256Hex } from './auth';
import {
  admit,
  type BudgetState,
  emptyState,
  isAdmissionRequest,
  isBudgetState,
  rollState,
  trip,
} from './budget';
import { type Env, readConfig } from './config';

export const BUDGET_STORAGE_KEY = 'budget-v2';
// The R2 record kept by the pre-Durable-Object budget. Read once on init.
export const LEGACY_BUDGET_KEY = '_control/budget-v1';
const LEGACY_MAX_BYTES = 4096;
const MONTHLY_KEY = 'snapshot-operations-v1';
const MONTHLY_OPERATIONS = 20_000;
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

type LegacyRead = { ok: true; state: BudgetState | null } | { ok: false };

// Exactly one legacy GET. Any error, oversize or invalid record fails closed.
async function readLegacy(env: Env, now: Date): Promise<LegacyRead> {
  try {
    const object = await env.ARTIFACTS.get(LEGACY_BUDGET_KEY);
    if (!object) return { ok: true, state: null };
    if (object.size > LEGACY_MAX_BYTES) return { ok: false };
    const parsed: unknown = JSON.parse(await new Response(object.body).text());
    return isBudgetState(parsed, now)
      ? { ok: true, state: rollState(parsed, now) }
      : { ok: false };
  } catch {
    return { ok: false };
  }
}

async function monthlyUsage(
  txn: BudgetTransaction,
  current: BudgetState,
  month: string
) {
  const prior = await txn.get<{ month: string; count: number }>(MONTHLY_KEY);
  if (prior === undefined) {
    // Reserve the migration month's earlier reads as well as recorded charges.
    const carry = month === '2026-12' ? 10_000 : 0;
    return Math.max(
      carry,
      current.month === month ? current.monthlyClassA + current.dailyClassB : 0
    );
  }
  if (
    !prior ||
    typeof prior.month !== 'string' ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(prior.month) ||
    prior.month > month ||
    !Number.isSafeInteger(prior.count) ||
    prior.count < 0
  )
    throw new Error('invalid_operations');
  return prior.month === month ? prior.count : 0;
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
        const slot: unknown = Reflect.get(body, 'slot');
        if (
          slot !== undefined &&
          (typeof slot !== 'string' ||
            !/^(?:[0-9]|[1-4][0-9])$/.test(slot) ||
            body.count !== 1)
        )
          return json({ error: 'invalid' }, 400);
        // A single pilot, never reset on restart, credential rotation or month rollover.
        const marker =
          slot === undefined ? null : 'pilot-v1-' + body.operation + '-' + slot;
        return await this.state.storage.transaction(async (txn) => {
          const current = await txn.get<BudgetState>(BUDGET_STORAGE_KEY);
          if (current === undefined)
            return json({ allowed: false, reason: 'budget_unavailable' }, 503);
          if (marker) {
            const now = this.clock();
            const state = rollState(current, now);
            if (state.fence.tripped)
              return json({ allowed: false, reason: 'fenced' });
            const duplicate = (await txn.get(marker)) !== undefined;
            // Count retries before returning the duplicate verdict, without
            // charging another storage write for an already reserved slot.
            if (
              !(await reservePilot(
                txn,
                !duplicate && body.operation === 'class-a',
                duplicate ? 0 : body.bytes
              ))
            ) {
              await txn.put(
                BUDGET_STORAGE_KEY,
                trip(state, 'pilot-budget', now)
              );
              return json({ allowed: false, reason: 'fenced' });
            }
            if (duplicate) return json({ allowed: false, reason: 'duplicate' });
          }
          const result = admit(
            current,
            body,
            readConfig(this.env).budget,
            this.clock()
          );
          if (result.allowed) {
            // Keep the existing budget and operator approvals intact. Count
            // batch members, including each scope checked, before R2 access.
            const month = result.state.month;
            const used = await monthlyUsage(txn, current, month);
            const count = used + body.count;
            if (count > MONTHLY_OPERATIONS)
              return json({ allowed: false, reason: 'monthly-operations' });
            if (marker) await txn.put(marker, true);
            await txn.put(MONTHLY_KEY, { month, count });
            await txn.put(BUDGET_STORAGE_KEY, result.state);
          }
          return json({ allowed: result.allowed, reason: result.reason });
        });
      }

      // Create-if-absent. The new record keeps every legacy charge plus the
      // legacy read itself and always starts stopped: a legacy stop is kept,
      // otherwise an operator fence that only a snapshot-bound reset opens.
      if (request.method === 'POST' && pathname === '/init') {
        if (
          (await this.state.storage.get<BudgetState>(BUDGET_STORAGE_KEY)) !==
          undefined
        )
          return json({ error: 'budget_exists' }, 409);
        const now = this.clock();
        const legacy = await readLegacy(this.env, now);
        return await this.state.storage.transaction(async (txn) => {
          if ((await txn.get<BudgetState>(BUDGET_STORAGE_KEY)) !== undefined)
            return json({ error: 'budget_exists' }, 409);
          if (!legacy.ok) return json({ error: 'legacy_invalid' }, 409);
          const base = legacy.state ?? emptyState(now);
          const charged = { ...base, dailyClassB: base.dailyClassB + 1 };
          const next = charged.fence.tripped
            ? charged
            : trip(charged, 'operator', now);
          await txn.put(BUDGET_STORAGE_KEY, next);
          return json(next, 201);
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
          if (searchParams.has('status')) {
            const count = Number(searchParams.get('reads') ?? '1');
            if (
              !Number.isSafeInteger(count) ||
              count < 1 ||
              count > 4 ||
              (await monthlyUsage(txn, stored, current.month)) + count >
                MONTHLY_OPERATIONS
            )
              return json({ error: 'paused' }, 503);
            return json(current);
          }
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
