import type { AlertMessage } from './alerts';
import type { Incident } from './incidents';
import {
  type ActionKind,
  runbookPath,
  SCENARIOS,
  type ScenarioId,
} from './scenarios';

/**
 * Bounded automatic recovery. Every decision is audited. Guards, in order:
 * mode, human hold, per-action enable flag, circuit breaker, cooldown per
 * subject, and a per-action limit within a sliding window. Temporary actions
 * (rate-limit tightening, kill switches) revert after their TTL once the
 * incident has resolved, and at the latest after `maxHoldMs`.
 */
export type RecoveryMode = 'observe' | 'dry-run' | 'act';

export interface HumanHold {
  /** Who set it: `mira` or `owner`. */
  by: string;
  reason: string;
  until: number;
}

export interface RecoveryPolicy {
  mode: RecoveryMode;
  enabled: readonly ActionKind[];
  limits: Record<ActionKind, { max: number; windowMs: number }>;
  cooldownMs: number;
  /** An action is judged after this long: incident gone or not. */
  verifyAfterMs: number;
  /** Ineffective or failed attempts before the breaker opens. */
  breakerFailures: number;
  ttlMs: number;
  maxHoldMs: number;
  /** Last known good hall Worker version; rollback needs it. */
  rollbackVersionId: string | null;
  /** Critical reads in a row before a rollback is allowed. */
  rollbackAfterTicks: number;
}

export const DEFAULT_RECOVERY_POLICY: RecoveryPolicy = {
  mode: 'observe',
  enabled: [],
  limits: {
    'shard.restart': { max: 3, windowMs: 30 * 60_000 },
    'shard.rebalance': { max: 3, windowMs: 30 * 60_000 },
    'ratelimit.tighten': { max: 2, windowMs: 30 * 60_000 },
    'killswitch.flip': { max: 2, windowMs: 30 * 60_000 },
    'worker.rollback': { max: 1, windowMs: 24 * 60 * 60_000 },
  },
  cooldownMs: 5 * 60_000,
  verifyAfterMs: 3 * 60_000,
  breakerFailures: 2,
  ttlMs: 15 * 60_000,
  maxHoldMs: 60 * 60_000,
  rollbackVersionId: null,
  rollbackAfterTicks: 2,
};

const TEMPORARY: ReadonlySet<ActionKind> = new Set([
  'ratelimit.tighten',
  'killswitch.flip',
]);

export interface ActionRequest {
  id: string;
  kind: ActionKind;
  subject: string;
  scenario: ScenarioId;
  incidentKey: string;
  /** True when this request undoes an earlier temporary action. */
  revert: boolean;
  params: Record<string, string | number>;
}

export type AuditDecision =
  | 'executed'
  | 'dry-run'
  | 'blocked'
  | 'failed'
  | 'reverted';

export interface AuditEntry {
  id: string;
  at: number;
  kind: ActionKind;
  subject: string;
  scenario: ScenarioId;
  decision: AuditDecision;
  reason?: string;
}

export interface RecoveryState {
  seq: number;
  history: { kind: ActionKind; at: number }[];
  cooldowns: Record<string, number>;
  breakers: Record<string, { failures: number; open: boolean }>;
  verify: { id: string; kind: ActionKind; incidentKey: string; at: number }[];
  active: {
    id: string;
    kind: ActionKind;
    subject: string;
    scenario: ScenarioId;
    incidentKey: string;
    params: Record<string, string | number>;
    revertAt: number;
    hardRevertAt: number;
  }[];
  /** `${incidentKey}|${reason}` already audited as blocked. */
  blocked: Record<string, true>;
  audit: AuditEntry[];
}

export const EMPTY_RECOVERY: RecoveryState = {
  seq: 0,
  history: [],
  cooldowns: {},
  breakers: {},
  verify: [],
  active: [],
  blocked: {},
  audit: [],
};

const AUDIT_MAX = 200;

function params(
  incident: Incident,
  policy: RecoveryPolicy
): Record<string, string | number> {
  const spec = SCENARIOS[incident.scenario];
  switch (spec.action) {
    case 'killswitch.flip':
      return {
        switch: spec.killSwitch ?? incident.scenario,
        ttlMs: policy.ttlMs,
      };
    case 'ratelimit.tighten':
      return { factor: 0.5, ttlMs: policy.ttlMs };
    case 'worker.rollback':
      return { versionId: policy.rollbackVersionId ?? '' };
    default:
      return { shard: incident.subject };
  }
}

export function planRecovery(
  input: RecoveryState,
  incidents: Readonly<Record<string, Incident>>,
  hold: HumanHold | null,
  now: number,
  policy: RecoveryPolicy = DEFAULT_RECOVERY_POLICY
): {
  state: RecoveryState;
  requests: ActionRequest[];
  notices: AlertMessage[];
} {
  const state: RecoveryState = {
    ...input,
    history: input.history.filter(
      (h) => now - h.at < policy.limits[h.kind].windowMs
    ),
    cooldowns: Object.fromEntries(
      Object.entries(input.cooldowns).filter(([, until]) => until > now)
    ),
    breakers: { ...input.breakers },
    blocked: { ...input.blocked },
    audit: [...input.audit],
  };
  const requests: ActionRequest[] = [];
  const notices: AlertMessage[] = [];
  const held = hold !== null && hold.until > now;
  const isFiring = (key: string) => incidents[key]?.state === 'firing';
  // An action helped when its incident is gone or no longer critical.
  const stillCritical = (key: string) =>
    isFiring(key) && incidents[key]?.severity === 'critical';
  const audit = (entry: Omit<AuditEntry, 'at'>) =>
    state.audit.push({ ...entry, at: now });
  const nextId = () => `a${++state.seq}`;

  // 1. Judge earlier actions: still firing means the action did not help.
  const verify: RecoveryState['verify'] = [];
  for (const item of state.verify) {
    if (now - item.at < policy.verifyAfterMs) {
      verify.push(item);
      continue;
    }
    const breaker = state.breakers[item.kind] ?? { failures: 0, open: false };
    if (stillCritical(item.incidentKey)) {
      const failures = breaker.failures + 1;
      const open = breaker.open || failures >= policy.breakerFailures;
      state.breakers[item.kind] = { failures, open };
      if (open && !breaker.open)
        notices.push({
          id: `breaker:${item.kind}:${now}`,
          kind: 'breaker',
          level: 'critical',
          title: `Auto-recovery stopped: ${item.kind} did not fix the incident`,
          body: 'The circuit breaker is open. Mira takes over with the runbook; `ttr edufest recovery reset` closes it.',
          at: now,
        });
    } else {
      state.breakers[item.kind] = { failures: 0, open: breaker.open };
    }
  }
  state.verify = verify;

  // 2. Revert temporary actions whose TTL passed.
  const active: RecoveryState['active'] = [];
  for (const item of state.active) {
    const due =
      now >= item.revertAt &&
      (!isFiring(item.incidentKey) || now >= item.hardRevertAt);
    if (!due) {
      active.push(
        now >= item.revertAt ? { ...item, revertAt: now + policy.ttlMs } : item
      );
      continue;
    }
    if (held || policy.mode !== 'act') {
      if (policy.mode !== 'act') {
        audit({
          id: item.id,
          kind: item.kind,
          subject: item.subject,
          scenario: item.scenario,
          decision: 'reverted',
          reason: policy.mode,
        });
        continue;
      }
      active.push(item);
      continue;
    }
    requests.push({
      id: nextId(),
      kind: item.kind,
      subject: item.subject,
      scenario: item.scenario,
      incidentKey: item.incidentKey,
      revert: true,
      params: item.params,
    });
    audit({
      id: item.id,
      kind: item.kind,
      subject: item.subject,
      scenario: item.scenario,
      decision: 'reverted',
    });
  }
  state.active = active;

  // 3. New actions for critical firing incidents.
  for (const incident of Object.values(incidents)) {
    const kind = SCENARIOS[incident.scenario].action;
    if (
      !kind ||
      incident.state !== 'firing' ||
      incident.severity !== 'critical'
    )
      continue;
    if (state.active.some((a) => a.incidentKey === incident.key)) continue;
    if (state.verify.some((v) => v.incidentKey === incident.key)) continue;
    const cooldownKey = `${kind}|${incident.subject}`;
    if (state.cooldowns[cooldownKey] !== undefined) continue;

    let reason: string | null = null;
    if (policy.mode === 'observe') reason = 'observe-mode';
    else if (held) reason = 'human-hold';
    else if (!policy.enabled.includes(kind)) reason = 'disabled';
    else if (state.breakers[kind]?.open) reason = 'breaker-open';
    else if (
      state.history.filter((h) => h.kind === kind).length >=
      policy.limits[kind].max
    )
      reason = 'limit';
    else if (kind === 'worker.rollback' && !policy.rollbackVersionId)
      reason = 'no-rollback-target';
    else if (
      kind === 'worker.rollback' &&
      incident.breachTicks < policy.rollbackAfterTicks
    )
      continue;
    if (reason) {
      const key = `${incident.key}|${reason}`;
      if (!state.blocked[key]) {
        state.blocked[key] = true;
        audit({
          id: nextId(),
          kind,
          subject: incident.subject,
          scenario: incident.scenario,
          decision: 'blocked',
          reason,
        });
        if (reason !== 'observe-mode')
          notices.push({
            id: `blocked:${key}:${incident.firedAt}`,
            kind: 'action',
            level: 'warn',
            title: `Auto-recovery skipped (${reason}): ${kind} for ${incident.scenario}`,
            body: `Follow the runbook: ${runbookPath(incident.scenario)}`,
            scenario: incident.scenario,
            subject: incident.subject,
            at: now,
          });
      }
      continue;
    }

    const id = nextId();
    const request: ActionRequest = {
      id,
      kind,
      subject: incident.subject,
      scenario: incident.scenario,
      incidentKey: incident.key,
      revert: false,
      params: params(incident, policy),
    };
    state.history.push({ kind, at: now });
    state.cooldowns[cooldownKey] = now + policy.cooldownMs;
    state.verify.push({ id, kind, incidentKey: incident.key, at: now });
    if (TEMPORARY.has(kind))
      state.active.push({
        id,
        kind,
        subject: incident.subject,
        scenario: incident.scenario,
        incidentKey: incident.key,
        params: request.params,
        revertAt: now + policy.ttlMs,
        hardRevertAt: now + policy.maxHoldMs,
      });
    const dry = policy.mode === 'dry-run';
    audit({
      id,
      kind,
      subject: incident.subject,
      scenario: incident.scenario,
      decision: dry ? 'dry-run' : 'executed',
    });
    notices.push({
      id: `action:${id}:${incident.key}`,
      kind: 'action',
      level: 'warn',
      title: `${dry ? 'Would run' : 'Auto-recovery'}: ${kind} for ${incident.scenario}${incident.subject === 'global' ? '' : ` (${incident.subject})`}`,
      body: `Audit ${id}. Verify in ${Math.round(policy.verifyAfterMs / 60_000)} min; undo with the runbook rollback step.`,
      scenario: incident.scenario,
      subject: incident.subject,
      at: now,
    });
    if (!dry) requests.push(request);
  }

  state.audit = state.audit.slice(-AUDIT_MAX);
  return { state, requests, notices };
}

export interface ActionResult {
  request: ActionRequest;
  ok: boolean;
  /** Not attempted (stop fence or tick budget); never counts as a failure. */
  skipped?: boolean;
}

/** Records executor results. A failed action counts against its breaker. */
export function recordActionResults(
  input: RecoveryState,
  results: readonly ActionResult[],
  now: number,
  policy: RecoveryPolicy = DEFAULT_RECOVERY_POLICY
): RecoveryState {
  const state: RecoveryState = {
    ...input,
    breakers: { ...input.breakers },
    audit: [...input.audit],
  };
  for (const { request, ok, skipped } of results) {
    if (ok) continue;
    state.audit.push({
      id: request.id,
      at: now,
      kind: request.kind,
      subject: request.subject,
      scenario: request.scenario,
      decision: skipped ? 'blocked' : 'failed',
      ...(skipped ? { reason: 'not-run' } : {}),
    });
    if (request.revert) {
      // A temporary action must not stay on: retry the revert next tick.
      state.active = [
        ...state.active,
        {
          id: request.id,
          kind: request.kind,
          subject: request.subject,
          scenario: request.scenario,
          incidentKey: request.incidentKey,
          params: request.params,
          revertAt: now,
          hardRevertAt: now,
        },
      ];
      continue;
    }
    state.verify = state.verify.filter((v) => v.id !== request.id);
    state.active = state.active.filter((a) => a.id !== request.id);
    // A run cut by the stop fence or the tick budget is not the action's fault.
    if (skipped) continue;
    const breaker = state.breakers[request.kind] ?? {
      failures: 0,
      open: false,
    };
    const failures = breaker.failures + 1;
    state.breakers[request.kind] = {
      failures,
      open: breaker.open || failures >= policy.breakerFailures,
    };
  }
  state.audit = state.audit.slice(-AUDIT_MAX);
  return state;
}

/** Human reset of a breaker, e.g. after Mira fixed the cause. */
export function resetBreaker(
  state: RecoveryState,
  kind: ActionKind
): RecoveryState {
  return {
    ...state,
    breakers: { ...state.breakers, [kind]: { failures: 0, open: false } },
  };
}
