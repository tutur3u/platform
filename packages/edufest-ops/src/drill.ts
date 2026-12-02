import { beginAction } from './recovery';
import type { Delivery, SinkId } from './alerts';
import type { ActionRequest } from './recovery';
import type { ScenarioId } from './scenarios';
import {
  DEFAULT_SENTINEL_CONFIG,
  INITIAL_SENTINEL_STATE,
  type SentinelConfig,
  type SentinelControls,
  type SentinelState,
  settleTick,
  tick,
} from './sentinel';
import type { HallSnapshot } from './snapshot';

/**
 * Game-day drills: a simulated rehearsal hall with fault injection, driven
 * through the real sentinel tick on a virtual one-minute clock. A drill
 * reports when the incident fired, when Mira was alerted, which actions
 * ran, when it resolved, and how often it fired (flapping).
 */

/** 2026-12-05 09:40 ICT, doors open. */
export const DRILL_START = Date.UTC(2026, 11, 5, 2, 40);
const OLD_VERSION_SINCE = DRILL_START - 6 * 60 * 60_000;

interface Fault {
  scenario: ScenarioId;
  at: number;
  /** A stubborn fault ignores automatic actions. */
  stubborn: boolean;
}

/** The hall ops endpoint receives feature names, never scenario ids. */
const SWITCH_FAULTS: Record<string, ScenarioId> = {
  teleport: 'movement-anomaly',
};

export class SimulatedHall {
  private faults = new Map<ScenarioId, Fault>();
  private ballots = 0;
  private tally = 0;
  private transcribeUsed = 1_000;
  private frozenHeartbeat = 0;
  private flapPhase = 0;
  readonly applied: ActionRequest[] = [];
  /** Kill switches and limits in force, from actions. */
  readonly switches = new Set<string>();

  inject(scenario: ScenarioId, at: number, stubborn = false) {
    this.faults.set(scenario, { scenario, at, stubborn });
    if (scenario === 'shard-dead') this.frozenHeartbeat = at;
    if (scenario === 'transcribe-quota') this.transcribeUsed = 9_500;
  }

  /** A runbook fix. For transcribe it models raising the quota. */
  heal(scenario: ScenarioId) {
    this.faults.delete(scenario);
    if (scenario === 'transcribe-quota') this.transcribeUsed = 1_000;
  }

  has(scenario: ScenarioId) {
    return this.faults.has(scenario);
  }

  /** The executor: an action heals its fault unless the fault is stubborn. */
  apply(request: ActionRequest): boolean {
    this.applied.push(request);
    const name = String(request.params.feature ?? request.kind);
    if (request.revert) {
      this.switches.delete(name);
      return true;
    }
    this.switches.add(name);
    const healed: Partial<Record<ActionRequest['kind'], ScenarioId>> = {
      'shard.restart': 'shard-dead',
      'ratelimit.tighten': 'flood',
      'worker.rollback': 'bad-deploy',
    };
    const target =
      request.kind === 'killswitch.flip'
        ? SWITCH_FAULTS[name]
        : healed[request.kind];
    const fault = target ? this.faults.get(target) : undefined;
    if (fault && !fault.stubborn) this.faults.delete(fault.scenario);
    return true;
  }

  snapshot(now: number): HallSnapshot | null {
    const f = (id: ScenarioId) => this.faults.has(id);
    if (f('sentinel-blind')) return null;
    this.flapPhase += 1;
    const requests5m = 3_000;
    const errors5m = f('worker-error-spike') || f('bad-deploy') ? 300 : 3;
    const dead = f('shard-dead');
    const scale = f('mass-disconnect') ? 0.3 : 1;
    const shards = ['s1', 's2', 's3', 's4'].map((id) => ({
      id,
      connections: Math.round(
        (id === 's1' && f('shard-saturated')
          ? 49
          : dead && id === 's2'
            ? 0
            : 40) * scale
      ),
      capacity: 50,
      lastHeartbeatAt: dead && id === 's2' ? this.frozenHeartbeat : now - 5_000,
    }));
    const votingActive = true;
    this.ballots += f('vote-rate-anomaly') ? 400 : 40;
    if (!f('vote-tally-stuck')) this.tally += 1;
    this.transcribeUsed += f('transcribe-quota') ? 60 : 30;
    const online = Math.round(160 * scale);
    return {
      at: now,
      sequence: now,
      eventOpen: true,
      worker: {
        requests5m,
        errors5m,
        p95Ms: f('worker-latency') ? 3_000 : 200,
        versionId: f('bad-deploy') ? 'v-bad' : 'v-good',
        versionSince: f('bad-deploy')
          ? (this.faults.get('bad-deploy')?.at ?? now)
          : OLD_VERSION_SINCE,
      },
      shards,
      voting: {
        active: votingActive,
        ballotsAccepted: this.ballots,
        tallyVersion: this.tally,
        votes5m: f('vote-rate-anomaly') ? 400 : 40,
        maxQrNetworkVotes5m: f('vote-rate-anomaly') ? 300 : 8,
      },
      ingress: {
        requests1m: f('flood') ? 6_000 : 300,
        joins1m: f('flood') ? 800 : 30,
      },
      movement: {
        teleports1m: f('movement-anomaly') ? online * 8 : 10,
        online,
      },
      transcribe: { usedSeconds: this.transcribeUsed, quotaSeconds: 10_000 },
      screen: { expected: 3, connected: f('screen-drop') ? 1 : 3 },
      admin: { ok: !f('admin-down'), latencyMs: 120 },
    };
  }
}

export interface DrillOptions {
  scenario: ScenarioId;
  config?: SentinelConfig;
  controls?: SentinelControls;
  ticks?: number;
  injectAtTick?: number;
  tickMs?: number;
  stubborn?: boolean;
  /** Mira applies the runbook fix this many ticks after her first alert. */
  manualFixAfterTicks?: number | null;
  /** Deliveries to these sinks fail. */
  failingSinks?: readonly SinkId[];
}

export interface DrillReport {
  scenario: ScenarioId;
  injectedAt: number;
  detectedAfterMs: number | null;
  alertedAfterMs: number | null;
  recoveredAfterMs: number | null;
  resolvedAfterMs: number | null;
  /** Fire and escalate alerts Mira received for the scenario. */
  fires: number;
  actions: ActionRequest[];
  deliveries: Delivery[];
  state: SentinelState;
}

export function runDrill(options: DrillOptions): DrillReport {
  const config = options.config ?? DEFAULT_SENTINEL_CONFIG;
  const tickMs = options.tickMs ?? 60_000;
  const injectAt = options.injectAtTick ?? 3;
  const ticks = options.ticks ?? 25;
  const failing = new Set(options.failingSinks ?? []);
  const hall = new SimulatedHall();
  let state = INITIAL_SENTINEL_STATE;
  const injectedAt = DRILL_START + injectAt * tickMs;
  const report: DrillReport = {
    scenario: options.scenario,
    injectedAt,
    detectedAfterMs: null,
    alertedAfterMs: null,
    recoveredAfterMs: null,
    resolvedAfterMs: null,
    fires: 0,
    actions: [],
    deliveries: [],
    state,
  };
  const since = (now: number) => now - injectedAt;
  for (let i = 0; i < ticks; i += 1) {
    const now = DRILL_START + i * tickMs;
    // A channel drill needs traffic on the channel: a critical admin outage.
    if (i === injectAt)
      hall.inject(
        options.scenario === 'alert-channel-down'
          ? 'admin-down'
          : options.scenario,
        now,
        options.stubborn
      );
    const manual = options.manualFixAfterTicks;
    if (
      manual !== undefined &&
      manual !== null &&
      report.alertedAfterMs !== null &&
      since(now) >= report.alertedAfterMs + manual * tickMs &&
      hall.has(options.scenario)
    )
      hall.heal(options.scenario);
    if (
      i >= injectAt &&
      report.recoveredAfterMs === null &&
      !hall.has(options.scenario) &&
      report.detectedAfterMs !== null
    )
      report.recoveredAfterMs = since(now);

    const result = tick(
      state,
      hall.snapshot(now),
      now,
      `slot-${i}`,
      options.controls ?? { hold: null },
      config
    );
    const delivered = result.deliveries.map((delivery) => ({
      delivery,
      ok: !failing.has(delivery.sink),
    }));
    const actions = result.requests.map((request) => ({
      request,
      ok: hall.apply(request),
    }));
    report.actions.push(...result.requests);
    for (const { delivery, ok } of delivered) {
      if (!ok) continue;
      report.deliveries.push(delivery);
      const message = delivery.message;
      const mine =
        message.scenario === options.scenario || message.kind === 'storm';
      if (delivery.sink === 'mira' && mine && i >= injectAt) {
        if (
          message.kind === 'fire' ||
          message.kind === 'escalate' ||
          message.kind === 'storm'
        ) {
          report.fires += 1;
          report.alertedAfterMs ??= since(now);
        }
        if (message.kind === 'resolve') report.resolvedAfterMs ??= since(now);
      }
    }
    const recovery = result.requests.reduce(beginAction, result.state.recovery);
    state = settleTick(
      { ...result.state, recovery },
      delivered,
      actions,
      now,
      config
    );
    if (
      report.detectedAfterMs === null &&
      Object.values(state.incidents).some(
        (x) => x.scenario === options.scenario && x.state === 'firing'
      )
    )
      report.detectedAfterMs = since(now);
  }
  report.state = state;
  return report;
}
