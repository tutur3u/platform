import {
  ACTION_KINDS,
  type ActionKind,
  type ActionResult,
  type Delivery,
  firing,
  restoreState,
  settleTick,
  tick,
} from '@tuturuuu/edufest-ops';
import { storeOps } from '../mastermind-ship/store';
import type { ProcessorContext, ProcessorResult } from '../types';
import { readSettings, type SentinelEnv } from './config';
import { deliver, execute, parseHold, readHall } from './io';

// EduFest sentinel (Cron Control job `edufest-sentinel`, every minute, off
// until listed in CRON_CONTROL_ENABLED_JOBS). Per tick: one hall health read,
// pure detection and planning in @tuturuuu/edufest-ops, a write-ahead of the
// planned state, then bounded alert deliveries and actions behind the job's
// stop fence, then a settle write. State lives in the Mastermind store under
// compare-and-set, so a concurrent or replayed run cannot apply a slot twice.
// See apps/docs/build/devops/edufest-oncall.mdx.

export const SENTINEL_JOB = 'edufest-sentinel';
export const SENTINEL_STATE_KEY = 'edufest:sentinel:state';
/** JSON `{ by, reason, until }` written by Mira or the owner. */
export const SENTINEL_HOLD_KEY = 'edufest:sentinel:hold';
/** JSON array of action kinds whose breakers a human closed. */
export const SENTINEL_RESET_KEY = 'edufest:sentinel:reset-breakers';
const STATE_TTL_MS = 3 * 24 * 60 * 60_000;
export const MAX_DELIVERIES_PER_TICK = 8;
export const MAX_ACTIONS_PER_TICK = 3;
/** Time kept back for the settle write. */
const SETTLE_RESERVE_MS = 6_000;

function minuteSlot(now: number) {
  return new Date(Math.floor(now / 60_000) * 60_000).toISOString();
}

function parseJson(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function resets(raw: string | null | undefined): ActionKind[] {
  const value = parseJson(raw);
  return Array.isArray(value)
    ? value.filter((v): v is ActionKind =>
        (ACTION_KINDS as readonly unknown[]).includes(v)
      )
    : [];
}

export async function runEdufestSentinel(
  context: ProcessorContext
): Promise<ProcessorResult> {
  const detail: Record<string, number> = {};
  const done = (outcome: ProcessorResult['outcome']): ProcessorResult => ({
    outcome,
    detail,
  });
  const settings = readSettings(context.env as unknown as SentinelEnv);
  if ('problem' in settings) {
    console.warn(`[edufest-sentinel] ${settings.problem}`);
    detail.unconfigured = 1;
    return done('failed');
  }
  if (!(await context.fence())) return done('stopped');

  const read = await storeOps(context, [
    {
      op: 'mget',
      ks: [SENTINEL_STATE_KEY, SENTINEL_HOLD_KEY, SENTINEL_RESET_KEY],
    },
  ]);
  if (!read.ok) return done(read.error === 'stopped' ? 'stopped' : 'failed');
  const [rawState, rawHold, rawReset] = (read.results[0] ?? []) as (
    | string
    | null
  )[];
  const now = context.now();
  const slot = context.slot ?? minuteSlot(now);

  const snapshot = await readHall(context, settings);
  detail.blind = snapshot ? 0 : 1;
  const resetBreakers = resets(rawReset);
  const planned = tick(
    restoreState(parseJson(rawState)),
    snapshot,
    now,
    slot,
    { hold: parseHold(rawHold ?? null, now), resetBreakers },
    settings.config
  );
  if (!planned.applied) {
    detail.replayed = 1;
    return done('ok');
  }
  detail.findings = planned.findings.length;
  detail.firing = firing(planned.state.incidents).length;

  // Write-ahead: once the slot is recorded, a retry of this slot is a no-op,
  // so no alert or action can run twice for one slot.
  const written = JSON.stringify(planned.state);
  const ops: Parameters<typeof storeOps>[1] = [
    {
      op: 'cas',
      k: SENTINEL_STATE_KEY,
      expect: rawState ?? null,
      v: written,
      ttlMs: STATE_TTL_MS,
    },
  ];
  if (rawReset && resetBreakers.length > 0)
    ops.push({ op: 'cad', k: SENTINEL_RESET_KEY, expect: rawReset });
  const ahead = await storeOps(context, ops);
  if (!ahead.ok) return done(ahead.error === 'stopped' ? 'stopped' : 'failed');
  if (ahead.results[0] !== true) {
    detail.conflict = 1;
    return done('ok');
  }

  const time = () => context.deadline - context.now() > SETTLE_RESERVE_MS;
  // Actions first: recovery matters more than the alert that announces it.
  const actions: ActionResult[] = [];
  for (const request of planned.requests.slice(0, MAX_ACTIONS_PER_TICK)) {
    if (!time()) {
      detail.cut = 1;
      break;
    }
    if (!(await context.fence())) {
      detail.fenced = 1;
      break;
    }
    actions.push({ request, ok: await execute(context, settings, request) });
  }
  // Requests cut by the per-tick bound or the fence are recorded as not run.
  for (const request of planned.requests.slice(actions.length))
    actions.push({ request, ok: false, skipped: true });

  // Undelivered alerts stay in the outbox for the next tick.
  const delivered: { delivery: Delivery; ok: boolean }[] = [];
  for (const delivery of planned.deliveries.slice(0, MAX_DELIVERIES_PER_TICK)) {
    if (!time()) {
      detail.cut = 1;
      break;
    }
    if (!(await context.fence())) {
      detail.fenced = 1;
      break;
    }
    delivered.push({
      delivery,
      ok: await deliver(context, settings, delivery),
    });
  }
  detail.deliveries = delivered.filter((d) => d.ok).length;
  detail.deliveryFailures = delivered.filter((d) => !d.ok).length;
  detail.actions = actions.filter((a) => a.ok).length;
  detail.actionFailures = actions.filter((a) => !a.ok && !a.skipped).length;

  const settled = settleTick(
    planned.state,
    delivered,
    actions,
    context.now(),
    settings.config
  );
  const after = await storeOps(context, [
    {
      op: 'cas',
      k: SENTINEL_STATE_KEY,
      expect: written,
      v: JSON.stringify(settled),
      ttlMs: STATE_TTL_MS,
    },
  ]);
  if (!after.ok)
    return done(after.error === 'stopped' ? 'stopped' : 'degraded');
  if (detail.fenced) return done('stopped');
  return done(
    detail.blind ||
      detail.cut ||
      detail.deliveryFailures ||
      detail.actionFailures
      ? 'degraded'
      : 'ok'
  );
}
