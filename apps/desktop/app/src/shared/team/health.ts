/** The screen Health: what it may ask for, and all that it ever gets. */

export const HEALTH_RANGES = ['24h', '7d', '30d'] as const;
export type HealthRange = (typeof HEALTH_RANGES)[number];
export type HealthAsk = { range: HealthRange };

export const HEALTH_STATUSES = [
  'critical',
  'warning',
  'unavailable',
  'healthy',
] as const;
export type HealthStatus = (typeof HEALTH_STATUSES)[number];

/** Null is never zero: nobody measured it. A share is between 0 and 1. */
export type ServiceHealth = {
  service: string;
  status: HealthStatus;
  requests: number;
  requestsPerMinute: number | null;
  errors: number;
  errorRate: number | null;
  p95Ms: number | null;
  cpuP99Ms: number | null;
  /** Requests to stored objects of the service, and the share that failed. */
  doRequests: number;
  doErrorRate: number | null;
  /** The share of the time that has figures. */
  coverage: number;
  lastDeployedAt: number | null;
};

export type Health = {
  range: HealthRange;
  since: number;
  until: number;
  /** When figures last came in. Null if nobody knows. */
  lastRunAt: number | null;
  /** False: whether and when something was deployed isn't known. */
  deploysAvailable: boolean;
  /** The worst first, as the server sorts them. It may be empty. */
  services: readonly ServiceHealth[];
};
