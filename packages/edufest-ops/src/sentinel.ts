import {
  type AlertMessage,
  DEFAULT_ROUTER_POLICY,
  type Delivery,
  EMPTY_ROUTER,
  eventMessage,
  type RouterPolicy,
  type RouterState,
  recordDelivery,
  route,
  SINKS,
} from './alerts';
import {
  type DetectorMemory,
  detect,
  EMPTY_MEMORY,
  type Finding,
} from './detector';
import {
  DEFAULT_INCIDENT_POLICY,
  incidentKey,
  type Incident,
  type IncidentPolicy,
  updateIncidents,
} from './incidents';
import {
  type ActionRequest,
  type ActionResult,
  DEFAULT_RECOVERY_POLICY,
  EMPTY_RECOVERY,
  type HumanHold,
  planRecovery,
  type RecoveryPolicy,
  type RecoveryState,
  recordActionResults,
  resetBreaker,
} from './recovery';
import { type ActionKind, SCENARIOS, type Service } from './scenarios';
import { DEFAULT_SLO, type SloConfig } from './slo';
import type { HallSnapshot } from './snapshot';

/**
 * One sentinel tick is a pure function of the stored state, one hall read
 * (or null when the read failed), the clock and human controls. The caller
 * delivers `deliveries`, executes `requests` behind its stop fence, then
 * settles both with `settleTick` and stores the state once.
 */
export const SENTINEL_STATE_VERSION = 2;
export const HEALTH_MAX_AGE_MS = 45_000;
export const TERMINAL_FAILURE_TICKS = 4;
export const EVENT_GRACE_MS = 60 * 60_000;

export interface SentinelState {
  v: typeof SENTINEL_STATE_VERSION;
  memory: DetectorMemory;
  incidents: Record<string, Incident>;
  router: RouterState;
  recovery: RecoveryState;
  failedReads: number;
  lastSequence?: number;
  failureTicks?: number;
  terminalAlertId?: string;
  terminalAlerted?: boolean;
  /** Slot of the last applied tick; a replayed slot is a no-op. */
  lastSlot: string | null;
}

export const INITIAL_SENTINEL_STATE: SentinelState = {
  v: SENTINEL_STATE_VERSION,
  memory: EMPTY_MEMORY,
  incidents: {},
  router: EMPTY_ROUTER,
  recovery: EMPTY_RECOVERY,
  failedReads: 0,
  lastSlot: null,
};

export interface SentinelConfig {
  slo: SloConfig;
  incidents: IncidentPolicy;
  router: RouterPolicy;
  recovery: RecoveryPolicy;
  /** Failed hall reads in a row before `sentinel-blind` fires. */
  blindAfterReads: number;
  /** Failed deliveries in a row before `alert-channel-down` fires. */
  channelDownAfter: number;
}

export const DEFAULT_SENTINEL_CONFIG: SentinelConfig = {
  slo: DEFAULT_SLO,
  incidents: DEFAULT_INCIDENT_POLICY,
  router: DEFAULT_ROUTER_POLICY,
  recovery: DEFAULT_RECOVERY_POLICY,
  blindAfterReads: 2,
  channelDownAfter: 2,
};

export interface SentinelControls {
  hold: HumanHold | null;
  resetBreakers?: readonly ActionKind[];
}

export interface TickResult {
  state: SentinelState;
  deliveries: Delivery[];
  requests: ActionRequest[];
  findings: Finding[];
  /** False when the slot was already applied. */
  applied: boolean;
}

function observedServices(snapshot: HallSnapshot | null): Set<Service> {
  const services = new Set<Service>(['sentinel']);
  if (!snapshot) return services;
  if (snapshot.worker) services.add('worker');
  if (snapshot.shards || snapshot.movement) services.add('hall');
  if (snapshot.voting) services.add('voting');
  if (snapshot.ingress) services.add('ingress');
  if (snapshot.transcribe) services.add('transcribe');
  if (snapshot.screen) services.add('screen');
  if (snapshot.admin) services.add('admin');
  return services;
}

export function tick(
  input: SentinelState,
  snapshot: HallSnapshot | null,
  now: number,
  slot: string,
  controls: SentinelControls,
  config: SentinelConfig = DEFAULT_SENTINEL_CONFIG
): TickResult {
  if (input.lastSlot === slot)
    return {
      state: input,
      deliveries: [],
      requests: [],
      findings: [],
      applied: false,
    };

  snapshot =
    snapshot &&
    Number.isSafeInteger(snapshot.sequence) &&
    (snapshot.sequence ?? -1) > (input.lastSequence ?? -1) &&
    Math.abs(now - snapshot.at) <= HEALTH_MAX_AGE_MS
      ? snapshot
      : null;
  const services = observedServices(snapshot);
  const observed = (incident: Incident) => {
    switch (incident.scenario) {
      case 'movement-anomaly':
        return !!snapshot?.movement;
      case 'shard-dead':
      case 'shard-saturated':
        return !!snapshot?.shards?.some(
          (shard) => shard.id === incident.subject
        );
      case 'mass-disconnect':
        return !!snapshot?.shards;
      default:
        return services.has(SCENARIOS[incident.scenario].service);
    }
  };
  let memory = input.memory;
  let findings: Finding[] = [];
  if (snapshot) {
    const detected = detect(snapshot, input.memory, config.slo, now);
    memory = detected.memory;
    findings = detected.findings;
  }
  const missingIncidentSection = Object.values(input.incidents).some(
    (incident) => incident.state === 'firing' && !observed(incident)
  );
  const failedReads =
    snapshot && !missingIncidentSection ? 0 : input.failedReads + 1;
  if (failedReads >= config.blindAfterReads)
    findings.push({
      scenario: 'sentinel-blind',
      subject: 'global',
      severity: 'critical',
      value: failedReads,
      threshold: config.blindAfterReads,
    });
  for (const sink of SINKS)
    if (input.router.failures[sink] >= config.channelDownAfter)
      findings.push({
        scenario: 'alert-channel-down',
        subject: sink,
        severity: sink === 'mira' ? 'critical' : 'warn',
        value: input.router.failures[sink],
        threshold: config.channelDownAfter,
      });

  const { incidents, events } = updateIncidents(
    input.incidents,
    findings,
    observed,
    now,
    config.incidents
  );

  let recovery = input.recovery;
  for (const kind of controls.resetBreakers ?? [])
    recovery = resetBreaker(recovery, kind);
  const planned = planRecovery(
    recovery,
    incidents,
    controls.hold,
    now,
    config.recovery,
    new Set(
      findings
        .filter(
          (finding) =>
            finding.severity === 'critical' &&
            (config.slo.eventEndAt === null || now < config.slo.eventEndAt)
        )
        .map((finding) => incidentKey(finding.scenario, finding.subject))
    ),
    observed
  );

  const messages: AlertMessage[] = [
    ...events.map((event) => eventMessage(event, now)),
    ...planned.notices,
  ];
  const routed = route(input.router, messages, now, config.router);

  return {
    state: {
      ...input,
      v: SENTINEL_STATE_VERSION,
      memory,
      incidents,
      router: routed.state,
      recovery: planned.state,
      failedReads,
      lastSequence: snapshot?.sequence ?? input.lastSequence,
      failureTicks: input.failureTicks,
      lastSlot: slot,
    },
    deliveries: routed.deliveries,
    requests: planned.requests,
    findings,
    applied: true,
  };
}

export function settleTick(
  state: SentinelState,
  deliveries: readonly { delivery: Delivery; ok: boolean }[],
  actions: readonly ActionResult[],
  now: number,
  config: SentinelConfig = DEFAULT_SENTINEL_CONFIG
): SentinelState {
  let router = state.router;
  for (const { delivery, ok } of deliveries)
    router = recordDelivery(router, delivery, ok, now, config.router);
  return {
    ...state,
    router,
    failureTicks:
      state.failedReads > 0 ||
      Object.values(router.failures).some((failures) => failures > 0) ||
      actions.some((item) => !item.ok && !item.skipped)
        ? (state.failureTicks ?? 0) + 1
        : 0,
    recovery: recordActionResults(
      state.recovery,
      actions,
      now,
      config.recovery
    ),
  };
}

/** Accepts only the current state version; anything else starts fresh. */
export function restoreState(raw: unknown): SentinelState {
  if (
    raw &&
    typeof raw === 'object' &&
    (raw as { v?: unknown }).v === SENTINEL_STATE_VERSION
  )
    return raw as SentinelState;
  if (raw && typeof raw === 'object' && 'v' in raw && raw.v === 1) {
    const legacy = raw as SentinelState;
    return {
      ...legacy,
      v: SENTINEL_STATE_VERSION,
      // Legacy active entries may have come from a dry-run or an unsettled write.
      recovery: {
        ...legacy.recovery,
        legacyActive: legacy.recovery.active,
        active: [],
        verify: [],
        pending: [],
      },
    };
  }
  return INITIAL_SENTINEL_STATE;
}
