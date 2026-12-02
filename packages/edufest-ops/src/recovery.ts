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
  confirmOnly?: boolean;
  params: ActionParams;
}

export type AuditDecision =
  | 'executed'
  | 'planned'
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
  legacyActive?: unknown[];
  pending: { request: ActionRequest; attempts: number }[];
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
    params: ActionParams;
    revertAt: number;
    hardRevertAt: number;
    revertAttempts: number;
  }[];
  /** `${incidentKey}|${reason}` already audited as blocked. */
  blocked: Record<string, true>;
  audit: AuditEntry[];
}

export const EMPTY_RECOVERY: RecoveryState = {
  seq: 0,
  pending: [],
  history: [],
  cooldowns: {},
  breakers: {},
  verify: [],
  active: [],
  blocked: {},
  audit: [],
};

const AUDIT_MAX = 200;
export const MAX_RECOVERY_ATTEMPTS = 3;

/** Parameters in the Hall ops contract (`POST /api/ops/actions`). */
export type ActionParams = Record<string, string | number | boolean>;

function params(incident: Incident, policy: RecoveryPolicy): ActionParams {
  const spec = SCENARIOS[incident.scenario];
  switch (spec.action) {
    case 'killswitch.flip':
      return { feature: spec.feature ?? incident.scenario, off: true };
    case 'ratelimit.tighten':
      return { factor: 0.5, minutes: Math.round(policy.ttlMs / 60_000) };
    case 'worker.rollback':
      return { versionId: policy.rollbackVersionId ?? '' };
    default:
      return { shard: incident.subject };
  }
}

/** A revert turns the feature back on; a rate-limit revert restores the prior limits. */
function revertParams(kind: ActionKind, original: ActionParams): ActionParams {
  return kind === 'killswitch.flip' ? { ...original, off: false } : original;
}

export function planRecovery(
  input: RecoveryState,
  incidents: Readonly<Record<string, Incident>>,
  hold: HumanHold | null,
  now: number,
  policy: RecoveryPolicy = DEFAULT_RECOVERY_POLICY,
  fresh?: ReadonlySet<string>,
  observed?: (incident: Incident) => boolean
): {
  state: RecoveryState;
  requests: ActionRequest[];
  notices: AlertMessage[];
} {
  const state: RecoveryState = {
    ...input,
    active: [...input.active],
    pending: input.pending.filter(
      ({ attempts, request }) =>
        attempts > 0 ||
        !fresh ||
        fresh.has(request.incidentKey) ||
        !!incidents[request.incidentKey]
    ),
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
  const nextId = () => `a${now}-${++state.seq}`;

  // 1. Judge earlier actions: still firing means the action did not help.
  const verify: RecoveryState['verify'] = [];
  for (const item of state.verify) {
    const incident = incidents[item.incidentKey];
    if (
      now - item.at < policy.verifyAfterMs ||
      (incident && observed && !observed(incident))
    ) {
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
          body: 'The circuit breaker is open. Mira takes over with the runbook. Obtain owner confirmation before re-arming rollback.',
          at: now,
        });
    } else {
      state.breakers[item.kind] = { failures: 0, open: breaker.open };
    }
  }
  state.verify = verify;

  const canDispatch = !held && policy.mode === 'act';
  for (const { request, attempts } of state.pending) {
    if (
      canDispatch &&
      policy.enabled.includes(request.kind) &&
      attempts < MAX_RECOVERY_ATTEMPTS &&
      (!fresh || fresh.has(request.incidentKey) || attempts > 0)
    )
      requests.push({
        ...request,
        confirmOnly:
          attempts > 0 &&
          (request.kind === 'worker.rollback' ||
            state.breakers[request.kind]?.open ||
            (!!fresh && !fresh.has(request.incidentKey))),
      });
  }

  for (const item of state.active) {
    const incident = incidents[item.incidentKey];
    const due =
      item.revertAttempts > 0 ||
      now >= item.hardRevertAt ||
      (now >= item.revertAt &&
        (!incident ||
          ((!observed || observed(incident)) && !isFiring(item.incidentKey))));
    // The enable list governs new mutations. Cleanup of confirmed changes
    // retains authority even if the original action is removed from the list.
    if (canDispatch && due && item.revertAttempts < MAX_RECOVERY_ATTEMPTS)
      requests.push({
        id: `${item.id}:revert`,
        kind: item.kind,
        subject: item.subject,
        scenario: item.scenario,
        incidentKey: item.incidentKey,
        revert: true,
        params: revertParams(item.kind, item.params),
      });
  }

  // 3. New actions for critical firing incidents.
  for (const incident of Object.values(incidents)) {
    const kind = SCENARIOS[incident.scenario].action;
    if (
      !kind ||
      incident.state !== 'firing' ||
      incident.severity !== 'critical'
    )
      continue;
    if (fresh && !fresh.has(incident.key)) continue;
    if (state.pending.some((item) => item.request.incidentKey === incident.key))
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
    const dry = policy.mode === 'dry-run';
    if (!dry) state.pending.push({ request, attempts: 0 });
    audit({
      id,
      kind,
      subject: incident.subject,
      scenario: incident.scenario,
      decision: dry ? 'dry-run' : 'planned',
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

/** Persists the dispatch attempt before the caller crosses the network boundary. */
export function beginAction(
  state: RecoveryState,
  request: ActionRequest
): RecoveryState {
  return request.revert
    ? {
        ...state,
        active: state.active.map((item) =>
          `${item.id}:revert` === request.id
            ? { ...item, revertAttempts: item.revertAttempts + 1 }
            : item
        ),
      }
    : {
        ...state,
        pending: state.pending.map((item) =>
          item.request.id === request.id
            ? { ...item, attempts: item.attempts + 1 }
            : item
        ),
      };
}

export function recoveryNeedsOwner(state: RecoveryState) {
  return (
    state.active.some((item) => item.revertAttempts >= MAX_RECOVERY_ATTEMPTS) ||
    state.pending.some((item) => item.attempts >= MAX_RECOVERY_ATTEMPTS)
  );
}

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
    active: [...input.active],
    verify: [...input.verify],
  };
  for (const { request, ok, skipped } of results) {
    if (skipped) continue;
    state.audit.push({
      id: request.id,
      at: now,
      kind: request.kind,
      subject: request.subject,
      scenario: request.scenario,
      decision: ok ? (request.revert ? 'reverted' : 'executed') : 'failed',
    });
    if (request.revert) {
      if (ok)
        state.active = state.active.filter(
          (item) => `${item.id}:revert` !== request.id
        );
      continue;
    }
    if (ok) {
      state.pending = state.pending.filter(
        (item) => item.request.id !== request.id
      );
      state.verify.push({
        id: request.id,
        kind: request.kind,
        incidentKey: request.incidentKey,
        at: now,
      });
      if (TEMPORARY.has(request.kind))
        state.active.push({
          ...request,
          revertAt: now + policy.ttlMs,
          hardRevertAt: now + policy.maxHoldMs,
          revertAttempts: 0,
        });
      continue;
    }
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
