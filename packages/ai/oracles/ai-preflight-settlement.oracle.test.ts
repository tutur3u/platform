/**
 * This oracle owns daily capacity and FREE-vs-PAID balance isolation in
 * `packages/ai/src/credits/daily-capacity.ts`. It owns
 * `packages/ai/src/credits/daily-capacity.ts#readAllDailyAmounts`,
 * `packages/ai/src/credits/daily-capacity.ts#readActivePaygCredits`,
 * `packages/ai/src/credits/daily-capacity.ts#resolveBalanceId`,
 * `packages/ai/src/credits/daily-capacity.ts#readDailyCapacitySnapshot`, and
 * `packages/ai/src/credits/daily-capacity.ts#verifyDailyCapacityWithActiveHolds`.
 *
 * Law: FREE tier capacity queries bind strictly to the user personal balance
 * (`ws_id IS NULL, user_id = userId`), paid tiers bind strictly to the
 * workspace balance (`ws_id = wsId, user_id IS NULL`), pagination sums all
 * pages without dropping rows, missing balance or query errors fail closed,
 * and daily credit/request limits reject strictly over-limit calls.
 */

import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { SupabaseClient } from '@tuturuuu/supabase';
import * as fc from 'fast-check';
import {
  readActivePaygCredits,
  readDailyCapacitySnapshot,
  verifyDailyCapacityWithActiveHolds,
} from '../src/credits/daily-capacity';

type DailyKind =
  | 'free-uses-user-balance-ok'
  | 'paid-uses-ws-balance-ok'
  | 'reservation-id-lookup-and-error'
  | 'daily-credit-limit-boundary-and-exceeded'
  | 'daily-request-limit-boundary-and-exceeded'
  | 'missing-balance-and-missing-ws-fail-closed'
  | 'no-limits-and-invalid-client-fallbacks'
  | 'pagination-multi-page-and-no-count-and-error'
  | 'payg-valid-zero-invalid-and-null-client';

const DAILY_KINDS: DailyKind[] = [
  'free-uses-user-balance-ok',
  'paid-uses-ws-balance-ok',
  'reservation-id-lookup-and-error',
  'daily-credit-limit-boundary-and-exceeded',
  'daily-request-limit-boundary-and-exceeded',
  'missing-balance-and-missing-ws-fail-closed',
  'no-limits-and-invalid-client-fallbacks',
  'pagination-multi-page-and-no-count-and-error',
  'payg-valid-zero-invalid-and-null-client',
];

function makeDailySb(opts: {
  balanceId?: string | null;
  balanceErr?: unknown;
  reservationBalanceErr?: unknown;
  settledRows?: Array<{ amount: number | string | null }>;
  holdRows?: Array<{ amount: number | string | null }>;
  settledErr?: unknown;
  holdErr?: unknown;
  omitCount?: boolean;
  customCount?: unknown;
  paygVal?: unknown;
  paygErr?: unknown;
  recordedFilters: string[];
  recordedRanges?: Array<[string, number, number]>;
  recordedRpcArgs?: Array<Record<string, unknown>>;
}): SupabaseClient {
  let rangeCallCount = 0;
  const mkTable = (table: string) => {
    const chain: Record<string, unknown> = {
      select: (_cols: string, selectOpts?: { count?: string }) => {
        if (
          table === 'ai_credit_transactions' ||
          table === 'ai_credit_reservations'
        ) {
          opts.recordedFilters.push(
            `select:${table}:count=${String(selectOpts?.count)}`
          );
        }
        return chain;
      },
      eq: (col: string, val: unknown) => {
        opts.recordedFilters.push(`eq:${table}:${col}=${String(val)}`);
        return chain;
      },
      is: (col: string, val: unknown) => {
        opts.recordedFilters.push(`is:${table}:${col}=${String(val)}`);
        return chain;
      },
      gt: (col: string, val: unknown) => {
        opts.recordedFilters.push(
          `gt:${table}:${col}=${typeof val === 'string' && val.includes('T') ? 'iso' : String(val)}`
        );
        return chain;
      },
      gte: (col: string, val: unknown) => {
        opts.recordedFilters.push(
          `gte:${table}:${col}=${typeof val === 'string' && val.endsWith('T00:00:00.000Z') ? 'startOfDay' : String(val)}`
        );
        return chain;
      },
      order: (col: string, orderOpts?: { ascending?: boolean }) => {
        opts.recordedFilters.push(
          `order:${table}:${col}:asc=${String(orderOpts?.ascending)}`
        );
        return chain;
      },
      limit: () => chain,
      maybeSingle: async () => {
        if (table === 'ai_credit_reservations') {
          if (opts.reservationBalanceErr) {
            return { data: null, error: opts.reservationBalanceErr };
          }
          return {
            data: opts.balanceId ? { balance_id: opts.balanceId } : null,
            error: null,
          };
        }
        if (opts.balanceErr) {
          return { data: null, error: opts.balanceErr };
        }
        return {
          data: opts.balanceId ? { id: opts.balanceId } : null,
          error: null,
        };
      },
      range: async (from: number, to: number) => {
        rangeCallCount += 1;
        opts.recordedRanges?.push([table, from, to]);
        if (rangeCallCount > 5) {
          return {
            data: null,
            count: null,
            error: { message: 'pagination-loop-guard' },
          };
        }
        if (table === 'ai_credit_transactions' && opts.settledErr) {
          return { data: null, count: null, error: opts.settledErr };
        }
        if (table === 'ai_credit_reservations' && opts.holdErr) {
          return { data: null, count: null, error: opts.holdErr };
        }
        const src =
          table === 'ai_credit_transactions'
            ? (opts.settledRows ?? [])
            : (opts.holdRows ?? []);
        return {
          data: src.slice(from, to + 1),
          count:
            opts.customCount !== undefined
              ? (opts.customCount as number)
              : opts.omitCount
                ? null
                : src.length,
          error: null,
        };
      },
    };
    return chain;
  };
  return {
    from: mkTable,
    schema: () => ({ from: mkTable }),
    rpc: async (_fn: string, args: Record<string, unknown>) => {
      opts.recordedRpcArgs?.push(args);
      return { data: opts.paygVal ?? 0, error: opts.paygErr ?? null };
    },
  } as unknown as SupabaseClient;
}

oracleProperty({
  id: 'ai-daily-capacity-and-tier-balance-isolation',
  work: { ratio: 1.0 },
  owns: [
    'packages/ai/src/credits/daily-capacity.ts#readAllDailyAmounts',
    'packages/ai/src/credits/daily-capacity.ts#readActivePaygCredits',
    'packages/ai/src/credits/daily-capacity.ts#resolveBalanceId',
    'packages/ai/src/credits/daily-capacity.ts#readDailyCapacitySnapshot',
    'packages/ai/src/credits/daily-capacity.ts#verifyDailyCapacityWithActiveHolds',
  ],
  law: {
    statement:
      'FREE tier capacity queries target personal user balances (ws_id IS NULL, user_id = userId), paid tiers target workspace balances (ws_id = wsId, user_id IS NULL), pagination sums all pages without dropping rows, missing balance fails closed, and daily credit/request limits reject strictly over-limit calls.',
    authority: 'packages/ai/src/credits/daily-capacity.ts',
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom<DailyKind>(...DAILY_KINDS),
    }),
    runs: 30,
    bases: 1,
    fixedSeeds: [20261206],
    states: DAILY_KINDS,
    constructed: DAILY_KINDS.map((kind) => ({
      name: kind,
      enters: [kind],
      build: () => ({ kind }),
    })),
  },
  resolve: (h) => ({ history: h }),
  model: ({ history: h }) => {
    switch (h.kind) {
      case 'free-uses-user-balance-ok':
      case 'paid-uses-ws-balance-ok':
      case 'reservation-id-lookup-and-error':
      case 'no-limits-and-invalid-client-fallbacks':
      case 'pagination-multi-page-and-no-count-and-error':
      case 'payg-valid-zero-invalid-and-null-client':
        return { verdict: 'ok', checksOk: true };
      case 'daily-credit-limit-boundary-and-exceeded':
        return { verdict: 'DAILY_LIMIT_REACHED', checksOk: true };
      case 'daily-request-limit-boundary-and-exceeded':
        return { verdict: 'DAILY_REQUEST_LIMIT_REACHED', checksOk: true };
      case 'missing-balance-and-missing-ws-fail-closed':
        return { verdict: 'CREDIT_CHECK_FAILED', checksOk: true };
    }
  },
  reached: (plan) => [plan.history.kind],
  driver: async ({ history: h }, observe) => {
    try {
      const filters: string[] = [];
      if (h.kind === 'free-uses-user-balance-ok') {
        const sb = makeDailySb({
          balanceId: 'bal-free',
          settledRows: [{ amount: -10 }],
          holdRows: [{ amount: 5 }],
          recordedFilters: filters,
        });
        const v = await verifyDailyCapacityWithActiveHolds({
          sbAdmin: sb,
          wsId: 'ws-1',
          userId: 'u-1',
          tier: 'FREE',
          dailyLimit: 50,
          maxRequestsPerDay: null,
        });
        const checksOk =
          filters.includes('is:workspace_ai_credit_balances:ws_id=null') &&
          filters.includes('eq:workspace_ai_credit_balances:user_id=u-1') &&
          filters.includes('gt:workspace_ai_credit_balances:period_end=iso') &&
          filters.includes(
            'order:workspace_ai_credit_balances:period_start:asc=false'
          ) &&
          filters.includes('select:ai_credit_transactions:count=exact') &&
          filters.includes(
            'gte:ai_credit_transactions:created_at=startOfDay'
          ) &&
          filters.includes('order:ai_credit_transactions:id:asc=true') &&
          filters.includes('select:ai_credit_reservations:count=exact') &&
          filters.includes('gt:ai_credit_reservations:expires_at=iso') &&
          filters.includes('order:ai_credit_reservations:id:asc=true');
        observe('verdict', v);
        observe('checksOk', checksOk);
      } else if (h.kind === 'paid-uses-ws-balance-ok') {
        const sb = makeDailySb({
          balanceId: 'bal-pro',
          settledRows: [{ amount: -20 }],
          holdRows: [{ amount: 10 }],
          recordedFilters: filters,
        });
        const v = await verifyDailyCapacityWithActiveHolds({
          sbAdmin: sb,
          wsId: 'ws-1',
          userId: 'u-1',
          tier: 'PRO',
          dailyLimit: null,
          maxRequestsPerDay: 50,
        });
        observe('verdict', v);
        observe(
          'checksOk',
          filters.includes('eq:workspace_ai_credit_balances:ws_id=ws-1') &&
            filters.includes('is:workspace_ai_credit_balances:user_id=null')
        );
      } else if (h.kind === 'reservation-id-lookup-and-error') {
        const sb = makeDailySb({
          balanceId: 'bal-res',
          settledRows: [{ amount: -5 }],
          holdRows: [{ amount: 5 }],
          recordedFilters: filters,
        });
        const vRes = await verifyDailyCapacityWithActiveHolds({
          sbAdmin: sb,
          reservationId: 'res-1',
          dailyLimit: 50,
          maxRequestsPerDay: 10,
        });
        const sbResErr = makeDailySb({
          balanceId: 'bal-res',
          reservationBalanceErr: { message: 'boom' },
          recordedFilters: [],
        });
        const snapResErr = await readDailyCapacitySnapshot(sbResErr, {
          reservationId: 'res-1',
        });
        const sbResMissing = makeDailySb({
          balanceId: null,
          recordedFilters: [],
        });
        const snapResMissing = await readDailyCapacitySnapshot(sbResMissing, {
          reservationId: 'res-1',
        });
        observe('verdict', vRes);
        observe(
          'checksOk',
          filters.includes('eq:ai_credit_reservations:id=res-1') &&
            !filters.some((f) => f.includes('workspace_ai_credit_balances')) &&
            snapResErr === null &&
            snapResMissing === null
        );
      } else if (h.kind === 'daily-credit-limit-boundary-and-exceeded') {
        const sb = makeDailySb({
          balanceId: 'bal-1',
          settledRows: [{ amount: -40 }],
          holdRows: [{ amount: 15 }],
          recordedFilters: filters,
        });
        const exactOk = await verifyDailyCapacityWithActiveHolds({
          sbAdmin: sb,
          wsId: 'ws-1',
          tier: 'PRO',
          additionalUnreservedCredits: 5,
          dailyLimit: 60,
          maxRequestsPerDay: 100,
        });
        const over = await verifyDailyCapacityWithActiveHolds({
          sbAdmin: sb,
          wsId: 'ws-1',
          tier: 'PRO',
          additionalUnreservedCredits: 10,
          dailyLimit: 60,
          maxRequestsPerDay: 100,
        });
        observe('verdict', over);
        observe('checksOk', exactOk === 'ok');
      } else if (h.kind === 'daily-request-limit-boundary-and-exceeded') {
        const sb = makeDailySb({
          balanceId: 'bal-1',
          settledRows: [{ amount: -1 }, { amount: -1 }],
          holdRows: [{ amount: 1 }],
          recordedFilters: filters,
        });
        const exactOk = await verifyDailyCapacityWithActiveHolds({
          sbAdmin: sb,
          wsId: 'ws-1',
          tier: 'PRO',
          additionalUnreservedRequests: 0,
          dailyLimit: 1000,
          maxRequestsPerDay: 3,
        });
        const over = await verifyDailyCapacityWithActiveHolds({
          sbAdmin: sb,
          wsId: 'ws-1',
          tier: 'PRO',
          additionalUnreservedRequests: 1,
          dailyLimit: 1000,
          maxRequestsPerDay: 3,
        });
        observe('verdict', over);
        observe('checksOk', exactOk === 'ok');
      } else if (h.kind === 'missing-balance-and-missing-ws-fail-closed') {
        const sb = makeDailySb({ balanceId: null, recordedFilters: filters });
        const snapMissing = await readDailyCapacitySnapshot(sb, {
          wsId: 'ws-1',
          tier: 'PRO',
        });
        const noWsFilters: string[] = [];
        const sbHasBal = makeDailySb({
          balanceId: 'bal-exists',
          recordedFilters: noWsFilters,
        });
        const snapNoWs = await readDailyCapacitySnapshot(sbHasBal, {
          tier: 'PRO',
        });
        const sbErr = makeDailySb({
          balanceId: 'bal-1',
          balanceErr: { message: 'err' },
          recordedFilters: [],
        });
        const snapBalErr = await readDailyCapacitySnapshot(sbErr, {
          wsId: 'ws-1',
          tier: 'PRO',
        });
        const v = await verifyDailyCapacityWithActiveHolds({
          sbAdmin: sb,
          wsId: 'ws-1',
          tier: 'PRO',
          dailyLimit: 100,
          maxRequestsPerDay: 10,
        });
        observe('verdict', v);
        observe(
          'checksOk',
          snapMissing === null &&
            snapNoWs === null &&
            !noWsFilters.some((f) =>
              f.includes('eq:workspace_ai_credit_balances:ws_id')
            ) &&
            snapBalErr === null
        );
      } else if (h.kind === 'no-limits-and-invalid-client-fallbacks') {
        const sb = makeDailySb({ balanceId: null, recordedFilters: filters });
        const vNoLimits = await verifyDailyCapacityWithActiveHolds({
          sbAdmin: sb,
          wsId: 'ws-1',
          tier: 'PRO',
          dailyLimit: null,
          maxRequestsPerDay: null,
        });
        const nullSb = null as unknown as SupabaseClient;
        const fromOnlySb = {
          from: () => ({}),
        } as unknown as SupabaseClient;
        const snapNull = await readDailyCapacitySnapshot(nullSb, {
          wsId: 'ws-1',
        });
        const snapFromOnly = await readDailyCapacitySnapshot(fromOnlySb, {
          wsId: 'ws-1',
        });
        const vNullSb = await verifyDailyCapacityWithActiveHolds({
          sbAdmin: nullSb,
          wsId: 'ws-1',
          dailyLimit: 10,
          maxRequestsPerDay: 10,
        });
        const vFromOnly = await verifyDailyCapacityWithActiveHolds({
          sbAdmin: fromOnlySb,
          wsId: 'ws-1',
          dailyLimit: 10,
          maxRequestsPerDay: 10,
        });
        observe('verdict', vNoLimits);
        observe(
          'checksOk',
          snapNull?.settledCredits === 0 &&
            snapNull.heldCredits === 0 &&
            snapNull.requestCount === 0 &&
            snapFromOnly?.settledCredits === 0 &&
            vNullSb === 'ok' &&
            vFromOnly === 'ok'
        );
      } else if (h.kind === 'pagination-multi-page-and-no-count-and-error') {
        const ranges: Array<[string, number, number]> = [];
        const rows1002 = Array.from({ length: 1002 }, () => ({ amount: -1 }));
        const sbPaged = makeDailySb({
          balanceId: 'bal-paged',
          settledRows: rows1002,
          holdRows: [],
          recordedFilters: [],
          recordedRanges: ranges,
        });
        const snapPaged = await readDailyCapacitySnapshot(sbPaged, {
          wsId: 'ws-1',
          tier: 'PRO',
        });
        const exact1000Ranges: Array<[string, number, number]> = [];
        const rows1000 = Array.from({ length: 1000 }, () => ({ amount: -1 }));
        const sbExact1000 = makeDailySb({
          balanceId: 'bal-exact',
          settledRows: rows1000,
          holdRows: [],
          recordedFilters: [],
          recordedRanges: exact1000Ranges,
        });
        const snapExact1000 = await readDailyCapacitySnapshot(sbExact1000, {
          wsId: 'ws-1',
          tier: 'PRO',
        });
        const noCountRanges: Array<[string, number, number]> = [];
        const sbNoCount = makeDailySb({
          balanceId: 'bal-nc',
          settledRows: rows1000,
          holdRows: [{ amount: 2 }],
          omitCount: true,
          recordedFilters: [],
          recordedRanges: noCountRanges,
        });
        const snapNoCount = await readDailyCapacitySnapshot(sbNoCount, {
          wsId: 'ws-1',
          tier: 'PRO',
        });
        const nanCountRanges: Array<[string, number, number]> = [];
        const sbNanCount = makeDailySb({
          balanceId: 'bal-nan',
          settledRows: rows1002,
          holdRows: [],
          customCount: Number.POSITIVE_INFINITY,
          recordedFilters: [],
          recordedRanges: nanCountRanges,
        });
        const snapNanCount = await readDailyCapacitySnapshot(sbNanCount, {
          wsId: 'ws-1',
          tier: 'PRO',
        });
        const shortEmptyRanges: Array<[string, number, number]> = [];
        const sbShortEmpty = makeDailySb({
          balanceId: 'bal-short',
          settledRows: [],
          holdRows: [],
          customCount: 5,
          recordedFilters: [],
          recordedRanges: shortEmptyRanges,
        });
        const snapShortEmpty = await readDailyCapacitySnapshot(sbShortEmpty, {
          wsId: 'ws-1',
          tier: 'PRO',
        });
        const sbSettledErr = makeDailySb({
          balanceId: 'bal-e1',
          settledErr: { message: 'boom' },
          recordedFilters: [],
        });
        const snapSettledErr = await readDailyCapacitySnapshot(sbSettledErr, {
          wsId: 'ws-1',
          tier: 'PRO',
        });
        const sbHoldErr = makeDailySb({
          balanceId: 'bal-e2',
          holdErr: { message: 'boom' },
          recordedFilters: [],
        });
        const snapHoldErr = await readDailyCapacitySnapshot(sbHoldErr, {
          wsId: 'ws-1',
          tier: 'PRO',
        });
        const settledRanges = ranges.filter(
          ([t]) => t === 'ai_credit_transactions'
        );
        const exactSettledCalls = exact1000Ranges.filter(
          ([t]) => t === 'ai_credit_transactions'
        ).length;
        const ncSettledCalls = noCountRanges.filter(
          ([t]) => t === 'ai_credit_transactions'
        ).length;
        const ncHoldCalls = noCountRanges.filter(
          ([t]) => t === 'ai_credit_reservations'
        ).length;
        const nanSettledCalls = nanCountRanges.filter(
          ([t]) => t === 'ai_credit_transactions'
        ).length;
        const shortSettledCalls = shortEmptyRanges.filter(
          ([t]) => t === 'ai_credit_transactions'
        ).length;
        observe('verdict', 'ok');
        observe(
          'checksOk',
          snapPaged?.settledCredits === 1002 &&
            snapPaged.requestCount === 1002 &&
            settledRanges.length === 2 &&
            settledRanges[0]?.[1] === 0 &&
            settledRanges[0]?.[2] === 999 &&
            settledRanges[1]?.[1] === 1000 &&
            settledRanges[1]?.[2] === 1999 &&
            snapExact1000?.settledCredits === 1000 &&
            exactSettledCalls === 1 &&
            snapNoCount?.settledCredits === 1000 &&
            snapNoCount.heldCredits === 2 &&
            ncSettledCalls === 2 &&
            ncHoldCalls === 1 &&
            snapNanCount?.settledCredits === 1002 &&
            nanSettledCalls === 2 &&
            snapShortEmpty?.settledCredits === 0 &&
            shortSettledCalls === 1 &&
            snapSettledErr === null &&
            snapHoldErr === null
        );
      } else {
        const rpcArgs: Array<Record<string, unknown>> = [];
        const sbOk = makeDailySb({
          paygVal: 42,
          recordedFilters: [],
          recordedRpcArgs: rpcArgs,
        });
        const sbZero = makeDailySb({ paygVal: 0, recordedFilters: [] });
        const sbNeg = makeDailySb({ paygVal: -1, recordedFilters: [] });
        const sbErr = makeDailySb({
          paygErr: { message: 'fail' },
          recordedFilters: [],
        });
        const nullSb = null as unknown as SupabaseClient;
        const okVal = await readActivePaygCredits(sbOk, 'ws-1');
        const zeroVal = await readActivePaygCredits(sbZero, 'ws-1');
        const negVal = await readActivePaygCredits(sbNeg, 'ws-1');
        const errVal = await readActivePaygCredits(sbErr, 'ws-1');
        const nullVal = await readActivePaygCredits(nullSb, 'ws-1');
        observe('verdict', 'ok');
        observe(
          'checksOk',
          okVal === 42 &&
            rpcArgs[0]?.p_ws_id === 'ws-1' &&
            zeroVal === 0 &&
            negVal === null &&
            errVal === null &&
            nullVal === 0
        );
      }
    } catch (error) {
      observe(
        'error',
        error instanceof Error ? error : new Error(String(error))
      );
    }
  },
  check: (_plan, observations, expected) => {
    const err = observations.find((o) => o.checkpoint === 'error');
    if (err) return differs('error', 'no-throw', err.value, null) ?? pass;
    const get = (cp: string) =>
      observations.find((o) => o.checkpoint === cp)?.value;
    return (
      differs(
        'verdict',
        'daily-capacity-verdict',
        get('verdict'),
        expected.verdict
      ) ??
      differs(
        'checksOk',
        'tier-balance-isolation',
        get('checksOk'),
        expected.checksOk
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'rejects FREE tier reading workspace balance instead of personal balance',
      law: 'tier-balance-isolation',
      history: { constructed: 'free-uses-user-balance-ok' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'checksOk' ? { ...o, value: false } : o
        ),
    },
    {
      name: 'rejects allowing call over daily credit limit',
      law: 'daily-capacity-verdict',
      history: { constructed: 'daily-credit-limit-boundary-and-exceeded' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'verdict' ? { ...o, value: 'ok' } : o
        ),
    },
  ],
});
