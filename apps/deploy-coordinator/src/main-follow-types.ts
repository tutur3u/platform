import type { EnvironmentMeta } from './types';

export const MAIN_FOLLOW_OBJECT = 'main-follow:main';
export const MAIN_FOLLOW_DRIVER_WORKFLOW = 'main-follow-driver.yaml';
export const MAIN_FOLLOW_OIDC_AUDIENCE = 'tuturuuu-main-follow';
export const REPOSITORY_OWNER_ID = '107694301';

export const MAIN_FOLLOW_LIMITS = {
  // Reads (/state, /status) and no-op enqueues charge 0 budget.
  // Peak day (~200 dispatches + ~100 distinct green SHAs) uses ~1,400 mutating
  // DO ops against this 6,000/day ceiling (<2% of monthly included SQLite rows).
  dailyBudget: 6_000,
  // Separate GitHub write cap (2 writes/dispatch: 1 tag + 1 dispatch
  // = 200 dispatches/day hard ceiling, below the ~230/day 4-slot physical cap).
  dailyGithubWriteBudget: 400,
  githubWritesPerDispatch: 2,
  maxConcurrentDispatches: 4,
  reservedP0Slots: 1,
  maxDispatchesPerClaim: 2,
  p2AgingMs: 30 * 60_000,
  maxRetries: 5,
  maxInfraRetries: 2,
  retryDelaysMs: [
    30_000, 60_000, 120_000, 240_000, 480_000,
  ] as readonly number[],
  infraRetryDelayMs: 5 * 60_000,
  // Exponential backoff on deterministic failures (15m -> 6h cap).
  deterministicBackoffBaseMs: 15 * 60_000,
  deterministicBackoffMaxMs: 6 * 60 * 60_000,
  // Surface blocker if main has no green SHA for > 2 hours.
  noGreenShaBlockerMs: 2 * 60 * 60_000,
  // H5: ambiguous dispatching wake waits 10m confirm window before re-dispatch.
  confirmWindowMs: 10 * 60_000,
  // Matches the 95-105 minute publisher job timeouts.
  inFlightDeadlineMs: 95 * 60_000,
  // H4: slow fallback alarm (10m) only while work is active; 0 alarms when idle.
  fallbackPollMs: 10 * 60_000,
  // M2: stop only after >=2 consecutive non-rate-limit auth failures.
  authFailureStopThreshold: 2,
  maxBodyBytes: 32_768,
} as const;

export const CLAIM_LEASE_TTL_MS = MAIN_FOLLOW_LIMITS.inFlightDeadlineMs;
// Longest build-to-publish path before POST /deployments: wave1 qualify (45m)
// + restored (15m) + runner queue (~15m), still strictly bounded by deadlineAt (95m).
export const CONFIRMED_CLAIM_TTL_MS = 75 * 60_000;

export type PriorityTier = 'P0' | 'P1' | 'P2';
export type PriorityRank = 0 | 1 | 2;

export type AncestryRelation =
  | 'ahead'
  | 'identical'
  | 'behind'
  | 'diverged'
  | 'none'
  | 'unknown';

export type EnqueueAncestry = {
  vsLive: AncestryRelation;
  vsInFlight: AncestryRelation;
  vsQueued: AncestryRelation;
  expectedLiveSha?: string | null;
  expectedInFlightSha?: string | null;
  expectedQueuedSha?: string | null;
  // GH-8471: liveDivergedEpoch of the /state read the proof was computed
  // against. While an app is latched diverged, only an 'ahead' proof whose
  // basis read carries the CURRENT epoch (i.e. was read after the latest
  // diverged observation) may clear the latch.
  expectedLiveDivergedEpoch?: number;
};

export type BudgetAlertLevel = 'none' | 'warn_50' | 'warn_80' | 'exhausted';

export type BudgetSummary = {
  day: string;
  used: number;
  limit: number;
  percent: number;
  alert: BudgetAlertLevel;
};

export type BlockerAlert = {
  code:
    | 'LIVE_DIVERGED'
    | 'NO_GREEN_SHA_OVER_2H'
    | 'WORKFLOW_TAG_PERMISSION_REFUSED'
    | 'ENV_STOPPED';
  app?: string;
  sha?: string | null;
  since: number;
};

export type MainFollowMeta = EnvironmentMeta & {
  lastEnqueuedSha: string | null;
  lastGreenShaAt: number | null;
  noGreenShaSince: number | null;
  pendingWake: boolean;
  consecutiveAuthFailures: number;
  alerted50Day: string | null;
  alerted80Day: string | null;
  alertedGh50Day: string | null;
  alertedGh80Day: string | null;
};

export type InFlightPhase = 'dispatching' | 'confirming' | 'running';

export type InFlightDeploy = {
  sha: string;
  tag: string;
  workflow: string;
  dispatchId: string;
  nonce: string;
  phase: InFlightPhase;
  dispatchedAt: number;
  confirmedAt?: number;
  driverRunId?: string;
  confirmUntil: number;
  lastPolledAt: number;
  runId: number | null;
  deadlineAt: number;
  stopRevision: number;
  observedCurrentSha: string | null;
  infraRetries: number;
};

export type QueuedDeploy = {
  sha: string;
  enqueuedAt: number;
  attempts: number;
  infraRetries: number;
  nextAttemptAt: number;
  lastError: string | null;
};

export type OutcomeRecord = {
  deferredBy?: string;
  driverRunId?: string;
  sha: string;
  outcome: 'succeeded' | 'failed' | 'cancelled' | 'superseded';
  reason: string | null;
  runId: number | null;
  finishedAt: number;
};

// GH-8471: append-only audit record of an operator resolution.
export type LiveDivergedResolution = {
  epoch: number;
  actor: string;
  operator: string;
  reason: string;
  ackId: string;
  resolvedAt: number;
};

export type AppQueueState = {
  app: string;
  priority: PriorityRank;
  held: boolean;
  holdReason: string | null;
  blockedByEnv: boolean;
  dirty: boolean;
  wantedSha: string | null;
  liveSha: string | null;
  liveDiverged: boolean;
  // GH-8471: bumped on EVERY diverged observation (absent = 0).
  liveDivergedEpoch?: number;
  // GH-8471: when the current latch was first observed (alert age).
  liveDivergedSince?: number | null;
  // GH-8471: append-only audit of operator resolutions (absent = none).
  liveDivergedResolutions?: LiveDivergedResolution[];
  deterministicFailureCount: number;
  lastFailedSha: string | null;
  exhaustedSha?: string | null;
  workflowPermissionRefusedSha: string | null;
  inFlight: InFlightDeploy | null;
  queued: QueuedDeploy | null;
  lastOutcome: OutcomeRecord | null;
  preWriteFailure?: {
    sha: string;
    runId: number;
    driverRunId: string;
    count: number;
    at: number;
  };
  lastPublisherFailureAt?: number;
  updatedAt: number;
};

export type EnqueueItem = {
  app: string;
  ancestry: EnqueueAncestry;
  affectedSinceLastFailure?: boolean;
};

export type EnqueueItemResult = {
  app: string;
  action:
    | 'enqueued'
    | 'superseded_queued'
    | 'duplicate_queued'
    | 'ignored_older_or_equal_live'
    | 'ignored_live_diverged'
    | 'ignored_covered_by_in_flight'
    | 'ignored_older_than_queued'
    | 'ignored_stale_ancestry_basis'
    | 'ignored_unknown_ancestry'
    | 'ignored_exhausted'
    | 'ignored_unknown_or_disabled';
  supersededSha?: string;
};

// N5 + H2: /claim returns ONLY minimal validated coordinates; Job 2 builds
// {workflow, ref, inputs} strictly from its own main-pinned catalog.
export type ClaimedDispatch = {
  app: string;
  sha: string;
  dispatchId: string;
  nonce: string;
  phase: InFlightPhase;
  stopRevision: number;
  observedCurrentSha: string | null;
};

export type MainFollowOperation =
  | { op: 'status' }
  | { op: 'state' }
  | { op: 'stop'; actor: string; reason: string }
  | { op: 'resume' }
  | { op: 'holdApp'; app: string; reason: string }
  | { op: 'releaseApp'; app: string }
  | {
      op: 'resolveLiveDiverged';
      app: string;
      actor: string;
      operator: string;
      reason: string;
      ackId: string;
      expectedEpoch: number;
    }
  | {
      op: 'syncLive';
      app: string;
      liveSha: string | null;
      envStopped?: boolean;
    }
  | {
      op: 'deferRecovery';
      app: string;
      sha: string;
      publisher: number;
      driver: string;
      recovery: string;
      finishedAt: number;
      nextAttemptAt: number;
    }
  | { op: 'observeNoGreenSha' }
  | { op: 'enqueue'; sha: string; items: EnqueueItem[] }
  | { op: 'claim'; maxCount?: number; excludeApps?: string[] }
  | {
      op: 'verifyStop';
      app: string;
      dispatchId: string;
      stopRevision: number;
    }
  | {
      op: 'confirm';
      driverRunId?: string;
      app: string;
      dispatchId: string;
      runId: number | null;
    }
  | {
      op: 'fail';
      app: string;
      dispatchId: string;
      reason: string;
      ambiguous: boolean;
      rateLimited: boolean;
      retryAfterMs?: number;
      authFailure: boolean;
      staleLive?: boolean;
      workflowPermissionRefused?: boolean;
    }
  | {
      op: 'report';
      app: string;
      dispatchId: string;
      outcome:
        | 'succeeded'
        | 'failed'
        | 'cancelled'
        | 'infra_failed'
        | 'running';
      runId: number | null;
      reason: string | null;
    }
  | {
      op: 'notifyEnvEvent';
      app: string;
      kind: 'completed' | 'env_stopped' | 'env_resumed';
      failedBeforeWriteRunId?: number;
      sha?: string;
      outcome?: 'succeeded' | 'failed';
    }
  | { op: 'settleTimeouts' }
  | {
      op: 'verifyReleaseTagClaim';
      app: string;
      sha: string;
      runId?: number | null;
    };

export type ReleaseTagClaimVerification =
  | { ok: true; state: 'claimed' | 'dispatched' | 'confirmed' }
  | { ok: false; reason: 'UNCLAIMED_RELEASE_TAG' };

export type MainFollowStatus = {
  meta: MainFollowMeta;
  budget: BudgetSummary;
  githubWriteBudget: BudgetSummary;
  blockers: AppQueueState[];
  blockerAlerts: BlockerAlert[];
  apps: AppQueueState[];
};
