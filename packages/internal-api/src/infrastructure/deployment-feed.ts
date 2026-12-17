import { getInternalApiClient, type InternalApiClientOptions } from '../client';

// One read-only feed of every deployment the platform knows about, merged on
// the server from the deployment coordinator's records, GitHub Actions publish
// runs and Cloudflare Worker deployments. Credentials stay on the server; rows
// carry no grant secrets, idempotency material or e-mail addresses.

export const DEPLOYMENT_ROW_STATUSES = [
  'queued',
  'building',
  /** Uploaded to the provider but not serving traffic. */
  'staged',
  'ready',
  'error',
  'rolled_back',
  'canceled',
  'superseded',
  'unknown',
] as const;
export type DeploymentRowStatus = (typeof DEPLOYMENT_ROW_STATUSES)[number];

export const DEPLOYMENT_ROW_ENVIRONMENTS = ['production', 'staging'] as const;
export type DeploymentRowEnvironment =
  (typeof DEPLOYMENT_ROW_ENVIRONMENTS)[number];

export const DEPLOYMENT_SOURCES = [
  'coordinator',
  'github',
  'cloudflare',
] as const;
export type DeploymentSource = (typeof DEPLOYMENT_SOURCES)[number];

export type DeploymentRowKind =
  | 'deploy'
  | 'promotion'
  | 'rollback'
  | 'run'
  | 'upload';

export interface DeploymentAuthor {
  login: string;
  avatarUrl: string | null;
}

/** What a rollback of the lane would serve instead of this deployment. */
export interface DeploymentRollbackTarget {
  id: string;
  sha: string | null;
  versionId: string | null;
  createdAt: number;
}

/** Evidence the coordinator recorded for a deployment. */
export interface DeploymentReceipts {
  lane: string | null;
  epoch: number | null;
  reconciled: boolean | null;
  closedBy: string | null;
  plan: { source: string; digest: string; url: string | null } | null;
  artifact: { kind: string; id: string; digest: string | null } | null;
  workflow: string | null;
  cloudflareScript: string | null;
}

/** Why a deployment is not running yet, as the coordinator recorded it. */
export interface DeploymentWait {
  kind: string;
  reason: string;
  blockedBy: Array<{
    app: string;
    environment: string;
    deploymentId: string | null;
    sha: string | null;
  }>;
  since: number;
}

export interface DeploymentRow {
  /** Stable key: `<source>:<id>`. */
  id: string;
  source: DeploymentSource;
  app: string;
  environment: DeploymentRowEnvironment;
  kind: DeploymentRowKind;
  status: DeploymentRowStatus;
  /** Serves the lane right now. */
  current: boolean;
  sha: string | null;
  branch: string | null;
  /** First line of the commit message. */
  commitMessage: string | null;
  author: DeploymentAuthor | null;
  /** Sort key: the trigger time when known, else when the source saw it. */
  createdAt: number;
  /** When the run or upload was requested. */
  triggeredAt: number | null;
  /** When the publish work started. */
  startedAt: number | null;
  finishedAt: number | null;
  durationMs: number | null;
  /**
   * When a provider readback showed this row's version serving 100% of
   * traffic. Null until confirmed; only a confirmed row counts as live.
   */
  confirmedLiveAt: number | null;
  wait: DeploymentWait | null;
  /** Cloudflare Worker version, or the artifact id the coordinator recorded. */
  versionId: string | null;
  runId: number | null;
  runUrl: string | null;
  url: string | null;
  /** The deployment a promotion or rollback re-serves. */
  redeployOf: { id: string; sha: string | null } | null;
  rollbackTarget: DeploymentRollbackTarget | null;
  failureReason: string | null;
  receipts: DeploymentReceipts;
}

export type DeploymentSourceState =
  | 'ok'
  | 'partial'
  | 'unconfigured'
  | 'unavailable';

export interface DeploymentFeed {
  generatedAt: string;
  sources: Record<DeploymentSource, DeploymentSourceState>;
  /**
   * Provider deployments from the last day that no coordinator record or
   * publish run covers: the coordinator's ingestion gap.
   */
  unrecorded: number;
  /** Distinct SHAs still awaiting an eligible commit lookup. */
  commitsPending: number;
  /** The last read failure per source, e.g. `deployments:http_403:10000`. */
  sourceErrors: Partial<Record<DeploymentSource, string>>;
  rows: DeploymentRow[];
  /** Activity across the snapshot, including rows outside this page and filter. */
  hasActiveDeployments?: boolean;
  /** The visible rows predate the last unsuccessful refresh. */
  refreshFailed?: boolean;
  total?: number;
  matched?: number;
  facets?: { apps: string[]; authors: string[] };
  offset?: number;
  previousCursor?: string | null;
  nextCursor?: string | null;
}

export type DeploymentGateState =
  | 'passed'
  | 'failed'
  | 'running'
  | 'pending'
  | 'skipped'
  | 'canceled'
  | 'unknown';

export interface DeploymentGate {
  name: string;
  state: DeploymentGateState;
  startedAt: string | null;
  completedAt: string | null;
  url: string | null;
}

export type DeploymentRunGates =
  | { available: true; gates: DeploymentGate[]; truncated: boolean }
  | { available: false };

const base = '/api/v1/infrastructure/deployment-feed';

export function getDeploymentFeed(
  options?: InternalApiClientOptions,
  query?: Record<string, string>
) {
  return getInternalApiClient(options).json<DeploymentFeed>(base, {
    query,
    cache: 'no-store',
  });
}

export function getDeploymentRunGates(
  runId: number,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<DeploymentRunGates>(
    `${base}/runs/${encodeURIComponent(String(runId))}/gates`,
    { cache: 'no-store' }
  );
}
