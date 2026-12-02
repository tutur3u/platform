import type { ScenarioId } from './scenarios';
import type { SloConfig } from './slo';
import type { HallSnapshot } from './snapshot';

export type Severity = 'warn' | 'critical';

/** One SLO breach observed in one snapshot. */
export interface Finding {
  scenario: ScenarioId;
  /** `global`, a shard id, or another stable subject within the scenario. */
  subject: string;
  severity: Severity;
  value: number;
  threshold: number;
}

/** What detection carries between ticks. Small and JSON-serializable. */
export interface DetectorMemory {
  baselines: {
    votes5m: number | null;
    requests1m: number | null;
    joins1m: number | null;
  };
  /** Total hall connections on the last two reads, oldest first. */
  connections: number[];
  tally: { version: number; ballots: number; changedAt: number } | null;
  transcribe: { usedSeconds: number; at: number } | null;
  adminFailures: number;
}

export const EMPTY_MEMORY: DetectorMemory = {
  baselines: { votes5m: null, requests1m: null, joins1m: null },
  connections: [],
  tally: null,
  transcribe: null,
  adminFailures: 0,
};

function level(value: number, warn: number, critical: number): Severity | null {
  if (value >= critical) return 'critical';
  if (value >= warn) return 'warn';
  return null;
}

function ewma(previous: number | null, value: number, alpha: number) {
  return previous === null ? value : previous + alpha * (value - previous);
}

/**
 * Rate against an EWMA baseline. The baseline learns only from calm reads,
 * so a sustained flood never becomes the new normal.
 */
function rate(
  value: number,
  baseline: number | null,
  floor: number,
  warnFactor: number,
  criticalFactor: number
) {
  const base = Math.max(baseline ?? floor / warnFactor, floor / warnFactor);
  const warn = Math.max(floor, base * warnFactor);
  const critical = Math.max(floor, base * criticalFactor);
  return { severity: level(value, warn, critical), threshold: warn };
}

export function detect(
  snapshot: HallSnapshot,
  memory: DetectorMemory,
  slo: SloConfig,
  now: number
): { findings: Finding[]; memory: DetectorMemory } {
  const findings: Finding[] = [];
  const add = (
    scenario: ScenarioId,
    severity: Severity | null,
    value: number,
    threshold: number,
    subject = 'global'
  ) => {
    if (severity)
      findings.push({ scenario, subject, severity, value, threshold });
  };
  const next: DetectorMemory = {
    baselines: { ...memory.baselines },
    connections: [...memory.connections],
    tally: memory.tally,
    transcribe: memory.transcribe,
    adminFailures: memory.adminFailures,
  };

  const worker = snapshot.worker;
  if (worker) {
    if (worker.requests5m >= slo.errorRate.minRequests5m) {
      const ratio = worker.errors5m / worker.requests5m;
      const severity = level(ratio, slo.errorRate.warn, slo.errorRate.critical);
      const recentDeploy =
        worker.versionSince !== null &&
        worker.versionSince <= now &&
        now - worker.versionSince <= slo.badDeployWindowMs;
      add(
        recentDeploy && severity === 'critical'
          ? 'bad-deploy'
          : 'worker-error-spike',
        severity,
        ratio,
        slo.errorRate.warn
      );
    }
    if (worker.p95Ms !== null)
      add(
        'worker-latency',
        level(worker.p95Ms, slo.latencyP95Ms.warn, slo.latencyP95Ms.critical),
        worker.p95Ms,
        slo.latencyP95Ms.warn
      );
  }

  if (snapshot.shards && snapshot.eventOpen) {
    // Heartbeat age decides liveness: an empty overflow shard is normal.
    let total = 0;
    for (const shard of snapshot.shards) {
      total += shard.connections;
      const age =
        shard.lastHeartbeatAt === null ? Infinity : now - shard.lastHeartbeatAt;
      if (age > slo.heartbeatStaleMs)
        add(
          'shard-dead',
          'critical',
          Math.min(age, 86_400_000),
          slo.heartbeatStaleMs,
          shard.id
        );
      else if (shard.capacity > 0)
        add(
          'shard-saturated',
          level(
            shard.connections / shard.capacity,
            slo.saturation.warn,
            slo.saturation.critical
          ),
          shard.connections / shard.capacity,
          slo.saturation.warn,
          shard.id
        );
    }
    const reference = Math.max(...next.connections, 0);
    if (reference >= slo.connectionDrop.minConnections) {
      const drop = (reference - total) / reference;
      add(
        'mass-disconnect',
        level(drop, slo.connectionDrop.warn, slo.connectionDrop.critical),
        drop,
        slo.connectionDrop.warn
      );
    }
    next.connections = [...next.connections, total].slice(-2);
  }

  const voting = snapshot.voting;
  if (voting) {
    const tally = memory.tally;
    if (!tally || voting.tallyVersion !== tally.version) {
      next.tally = {
        version: voting.tallyVersion,
        ballots: voting.ballotsAccepted,
        changedAt: now,
      };
    } else if (voting.active && voting.ballotsAccepted > tally.ballots) {
      const stuck = now - tally.changedAt;
      add(
        'vote-tally-stuck',
        level(stuck, slo.tallyStuckMs.warn, slo.tallyStuckMs.critical),
        stuck,
        slo.tallyStuckMs.warn
      );
    }
    const votes = rate(
      voting.votes5m,
      memory.baselines.votes5m,
      slo.voteRate.minVotes5m,
      slo.voteRate.warnFactor,
      slo.voteRate.criticalFactor
    );
    const share =
      voting.votes5m > 0 ? voting.maxQrNetworkVotes5m / voting.votes5m : 0;
    const cluster =
      voting.maxQrNetworkVotes5m >= slo.voteRate.minQrNetworkVotes5m &&
      share >= slo.voteRate.qrNetworkShare;
    const severity = cluster ? 'critical' : votes.severity;
    add('vote-rate-anomaly', severity, voting.votes5m, votes.threshold);
    if (!severity)
      next.baselines.votes5m = ewma(
        memory.baselines.votes5m,
        voting.votes5m,
        slo.baselineAlpha
      );
  }

  const ingress = snapshot.ingress;
  if (ingress) {
    const requests = rate(
      ingress.requests1m,
      memory.baselines.requests1m,
      slo.flood.minRequests1m,
      slo.flood.warnFactor,
      slo.flood.criticalFactor
    );
    const joins = rate(
      ingress.joins1m,
      memory.baselines.joins1m,
      slo.flood.minJoins1m,
      slo.flood.warnFactor,
      slo.flood.criticalFactor
    );
    const severity =
      requests.severity === 'critical' || joins.severity === 'critical'
        ? 'critical'
        : (requests.severity ?? joins.severity);
    add('flood', severity, ingress.requests1m, requests.threshold);
    if (!requests.severity)
      next.baselines.requests1m = ewma(
        memory.baselines.requests1m,
        ingress.requests1m,
        slo.baselineAlpha
      );
    if (!joins.severity)
      next.baselines.joins1m = ewma(
        memory.baselines.joins1m,
        ingress.joins1m,
        slo.baselineAlpha
      );
  }

  const movement = snapshot.movement;
  if (movement && movement.online >= slo.movement.minOnline) {
    const perPlayer = movement.teleports1m / movement.online;
    add(
      'movement-anomaly',
      level(
        perPlayer,
        slo.movement.warnPerPlayer,
        slo.movement.criticalPerPlayer
      ),
      perPlayer,
      slo.movement.warnPerPlayer
    );
  }

  const transcribe = snapshot.transcribe;
  if (transcribe && transcribe.quotaSeconds > 0) {
    const used = transcribe.usedSeconds / transcribe.quotaSeconds;
    const previous = memory.transcribe;
    const burning = !previous || transcribe.usedSeconds > previous.usedSeconds;
    let severity = level(
      used,
      slo.transcribe.warnUsed,
      slo.transcribe.criticalUsed
    );
    // Near the cap but no longer burning (live transcribe off): Mira decides.
    if (severity === 'critical' && !burning) severity = 'warn';
    if (!severity && previous && slo.eventEndAt !== null && now > previous.at) {
      const burnPerMs =
        (transcribe.usedSeconds - previous.usedSeconds) / (now - previous.at);
      const projected =
        transcribe.usedSeconds + burnPerMs * Math.max(0, slo.eventEndAt - now);
      if (projected > transcribe.quotaSeconds) severity = 'warn';
    }
    add('transcribe-quota', severity, used, slo.transcribe.warnUsed);
    next.transcribe = { usedSeconds: transcribe.usedSeconds, at: now };
  }

  const screen = snapshot.screen;
  if (screen && snapshot.eventOpen && screen.expected > 0) {
    const missing = screen.expected - screen.connected;
    const severity =
      screen.connected === 0 || screen.connected * 2 < screen.expected
        ? 'critical'
        : missing > 0
          ? 'warn'
          : null;
    add('screen-drop', severity, screen.connected, screen.expected);
  }

  const admin = snapshot.admin;
  if (admin) {
    next.adminFailures = admin.ok ? 0 : memory.adminFailures + 1;
    if (!admin.ok)
      add(
        'admin-down',
        next.adminFailures >= slo.admin.failuresCritical ? 'critical' : 'warn',
        next.adminFailures,
        slo.admin.failuresCritical
      );
    else if (admin.latencyMs !== null && admin.latencyMs >= slo.admin.slowMs)
      add('admin-down', 'warn', admin.latencyMs, slo.admin.slowMs);
  }

  return { findings, memory: next };
}
