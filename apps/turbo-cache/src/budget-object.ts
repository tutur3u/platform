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
import { canReserve, publishEntry, readEntry, reserveEntry } from './entries';
import { isFamily } from './identity';
import { costNanos, reaches, readSpend, SPEND_KEY } from './spend';
import { handleStops, readStop } from './stops';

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
      const { pathname } = new URL(request.url);

      if (request.method === 'POST' && pathname === '/admit') {
        const body: unknown = await request.json().catch(() => null);
        if (!isAdmissionRequest(body)) return json({ error: 'invalid' }, 400);
        const family: unknown = Reflect.get(body, 'family');
        const runId: unknown = Reflect.get(body, 'runId');
        const write = body.operation === 'class-a';
        if (
          !isFamily(family) ||
          body.count !== 1 ||
          !Number.isSafeInteger(runId) ||
          (runId as number) < 1 ||
          (write ? body.bytes < 1 : body.bytes !== 0)
        )
          return json({ error: 'invalid' }, 400);
        const config = readConfig(this.env);
        return await this.state.storage.transaction(async (txn) => {
          const current = await txn.get<BudgetState>(BUDGET_STORAGE_KEY);
          if (current === undefined)
            return json({ allowed: false, reason: 'budget_unavailable' }, 503);
          const now = this.clock();
          const result = admit(current, body, config.budget, now);
          if (!result.allowed)
            return json({ allowed: false, reason: result.reason });
          // A repeated or outdated write and a read without an entry cost no
          // R2 operation, so they are answered without a charge.
          const entry = await readEntry(txn, family);
          if (write && !canReserve(entry, runId as number))
            return json({ allowed: false, reason: 'not-newer' });
          if (!write && !entry?.latest)
            return json({ allowed: false, reason: 'empty' });
          if (Reflect.get(body, 'machine') === true) {
            const stop = await readStop(txn, family);
            if (stop.run !== null)
              return json({ allowed: false, reason: 'stopped' });
            if ((entry?.latest ?? 0) <= stop.after)
              return json({ allowed: false, reason: 'empty' });
          }

          const month = result.state.month;
          const used = (await monthlyUsage(txn, current, month)) + body.count;
          if (used > MONTHLY_OPERATIONS)
            return json({ allowed: false, reason: 'monthly-operations' });
          const spend = await readSpend(txn, month);
          const next = {
            month,
            nanos:
              spend.nanos + costNanos(body.operation, body.count, body.bytes),
          };
          if (reaches(next, config.stopCents)) {
            await txn.put(
              BUDGET_STORAGE_KEY,
              trip(rollState(current, now), 'monthly-spend', now)
            );
            return json({ allowed: false, reason: 'fenced' });
          }
          if (write) await reserveEntry(txn, family, entry, runId as number);
          await txn.put(SPEND_KEY, next);
          await txn.put(MONTHLY_KEY, { month, count: used });
          await txn.put(BUDGET_STORAGE_KEY, result.state);
          return json({
            allowed: true,
            runId: write ? runId : entry?.latest,
            warning: reaches(next, config.warnCents),
          });
        });
      }

      if (request.method === 'POST' && pathname === '/publish') {
        const body: unknown = await request.json().catch(() => null);
        const family: unknown = body && Reflect.get(body as object, 'family');
        const runId: unknown = body && Reflect.get(body as object, 'runId');
        if (!isFamily(family) || !Number.isSafeInteger(runId))
          return json({ error: 'invalid' }, 400);
        return await this.state.storage.transaction(async (txn) =>
          json({ published: await publishEntry(txn, family, runId as number) })
        );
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
            const config = readConfig(this.env);
            // A spending stop outlives its month: it still needs this
            // approval, and it cannot be lifted in the month that caused it.
            if (
              !current.fence.tripped ||
              !['operator', 'monthly-spend'].includes(
                current.fence.reason ?? ''
              ) ||
              (current.fence.reason === 'monthly-spend' &&
                current.fence.at?.slice(0, 7) === current.month) ||
              reaches(await readSpend(txn, current.month), config.stopCents) ||
              current.monthlyClassA >= config.budget.monthlyClassAFence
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
          const snapshot = await snapshotFor(txn, stored, current.day);
          return json(current, 200, snapshot.digest);
        });
      }

      const stops = /^\/stops\/([a-z0-9-]{1,40})$/.exec(pathname)?.[1];
      if (stops)
        return await handleStops(
          request,
          stops,
          (callback) => this.state.storage.transaction(callback),
          this.clock()
        );

      return json({ error: 'not_found' }, 404);
    } catch {
      // Never retry an ambiguous reservation or grant artifact access on failure.
      // Transactions and DO output gates preserve committed charges across restarts.
      return json({ allowed: false, reason: 'budget_unavailable' }, 503);
    }
  }
}
