/**
 * Event-day SLOs and detection thresholds. Warn means Mira looks now;
 * critical means the audience is affected and recovery starts. Ratios are
 * 0-1, times are milliseconds. Floors (`min*`) keep quiet periods from
 * alerting on tiny numbers.
 */
export interface SloConfig {
  errorRate: { warn: number; critical: number; minRequests5m: number };
  latencyP95Ms: { warn: number; critical: number };
  heartbeatStaleMs: number;
  saturation: { warn: number; critical: number };
  connectionDrop: { warn: number; critical: number; minConnections: number };
  tallyStuckMs: { warn: number; critical: number };
  voteRate: {
    warnFactor: number;
    criticalFactor: number;
    minVotes5m: number;
    /** One QR network's share of the last five minutes of votes. */
    qrNetworkShare: number;
    minQrNetworkVotes5m: number;
  };
  flood: {
    warnFactor: number;
    criticalFactor: number;
    minRequests1m: number;
    minJoins1m: number;
  };
  movement: {
    warnPerPlayer: number;
    criticalPerPlayer: number;
    minOnline: number;
  };
  transcribe: { warnUsed: number; criticalUsed: number };
  admin: { slowMs: number; failuresCritical: number };
  /** Errors within this long of a version change point at the deploy. */
  badDeployWindowMs: number;
  /** EWMA weight for rate baselines. */
  baselineAlpha: number;
  /** Event end, for projecting transcribe quota exhaustion. */
  eventEndAt: number | null;
}

export const DEFAULT_SLO: SloConfig = {
  errorRate: { warn: 0.02, critical: 0.05, minRequests5m: 200 },
  latencyP95Ms: { warn: 800, critical: 2_000 },
  heartbeatStaleMs: 90_000,
  saturation: { warn: 0.85, critical: 0.95 },
  connectionDrop: { warn: 0.3, critical: 0.5, minConnections: 50 },
  tallyStuckMs: { warn: 120_000, critical: 180_000 },
  voteRate: {
    warnFactor: 3,
    criticalFactor: 6,
    minVotes5m: 50,
    qrNetworkShare: 0.5,
    minQrNetworkVotes5m: 30,
  },
  flood: {
    warnFactor: 3,
    criticalFactor: 6,
    minRequests1m: 600,
    minJoins1m: 100,
  },
  movement: { warnPerPlayer: 2, criticalPerPlayer: 6, minOnline: 10 },
  transcribe: { warnUsed: 0.7, criticalUsed: 0.9 },
  admin: { slowMs: 3_000, failuresCritical: 2 },
  badDeployWindowMs: 30 * 60_000,
  baselineAlpha: 0.2,
  eventEndAt: null,
};

export function withSlo(overrides: Partial<SloConfig> = {}): SloConfig {
  return { ...DEFAULT_SLO, ...overrides };
}
