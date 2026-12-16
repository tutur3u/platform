/**
 * Deployment feed model: turns coordinator lanes, GitHub workflow runs and
 * Cloudflare Worker deployments into one list of rows. Framework-free and
 * pure; the readers in this folder fetch the inputs.
 */
import type {
  DeployLane,
  DeployRecord,
  DeploymentAuthor,
  DeploymentRow,
  DeploymentRowEnvironment,
  DeploymentRowStatus,
} from '@tuturuuu/internal-api/infrastructure';
import { scriptBelongsTo } from './cloudflare-rows';

export {
  type CloudflareDeploymentInput,
  type CloudflareVersionInput,
  cloudflareRows,
  scriptApp,
  scriptBelongsTo,
} from './cloudflare-rows';

export const MAX_FEED_ROWS = 400;
/** A Cloudflare deployment within this window of a coordinator record with
 * the same commit is the same publication. */
const SAME_PUBLICATION_MS = 30 * 60_000;
/** Provider deployments newer than this that nothing records count as gaps. */
export const UNRECORDED_WINDOW_MS = 24 * 60 * 60_000;

export interface CommitFacts {
  message: string | null;
  author: DeploymentAuthor | null;
}

export interface CoordinatorLaneInput {
  project: string;
  environment: DeploymentRowEnvironment;
  lane: DeployLane;
}

/** A GitHub Actions run of a publish workflow bound to one project. */
export interface WorkflowRunInput {
  project: string;
  environment: DeploymentRowEnvironment;
  workflow: string;
  id: number;
  status: string | null;
  conclusion: string | null;
  sha: string | null;
  branch: string | null;
  message: string | null;
  author: DeploymentAuthor | null;
  url: string | null;
  createdAt: number;
  /** The run's created_at, when the publish was requested. */
  triggeredAt?: number | null;
  /** The run's run_started_at. */
  startedAt?: number | null;
  updatedAt: number | null;
}

export const firstLine = (value: string | null | undefined, max = 200) => {
  const line = value?.split('\n', 1)[0]?.trim();
  if (!line) return null;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

const sorted = <T extends { createdAt: number }>(items: readonly T[]) =>
  [...items].sort((a, b) => a.createdAt - b.createdAt);

// What a succeeded record serves: a rollback or promotion re-serves its source.
const serves = (record: DeployRecord) =>
  record.kind === 'deploy'
    ? record.id
    : (record.sourceDeploymentId ?? record.id);

function coordinatorStatus(
  record: DeployRecord,
  next: DeployRecord | undefined
): DeploymentRowStatus {
  switch (record.status) {
    case 'queued':
      return 'queued';
    case 'publishing':
      return 'building';
    case 'succeeded':
      // Replaced by a rollback: the lane stopped serving it on purpose.
      return next?.kind === 'rollback' ? 'rolled_back' : 'ready';
    case 'failed':
      return 'error';
    case 'cancelled':
      return 'canceled';
    case 'superseded':
      return 'superseded';
    default:
      return 'unknown';
  }
}

/** Every record of one coordinator lane as feed rows. */
export function coordinatorRows(input: CoordinatorLaneInput): DeploymentRow[] {
  const { lane } = input;
  const records = sorted(
    lane.current && !lane.deployments.some((r) => r.id === lane.current?.id)
      ? [...lane.deployments, lane.current]
      : lane.deployments
  );
  const succeeded = records.filter((record) => record.status === 'succeeded');
  const byId = new Map(records.map((record) => [record.id, record]));

  return records.map((record) => {
    const position = succeeded.indexOf(record);
    const next = position >= 0 ? succeeded[position + 1] : undefined;
    // The newest earlier success that serves something else.
    const target = succeeded
      .filter(
        (candidate) =>
          candidate.createdAt < record.createdAt &&
          serves(candidate) !== serves(record)
      )
      .at(-1);
    const source = record.sourceDeploymentId
      ? (byId.get(record.sourceDeploymentId) ?? null)
      : null;
    return {
      id: `coordinator:${record.id}`,
      source: 'coordinator',
      app: input.project,
      environment: input.environment,
      kind: record.kind,
      status: coordinatorStatus(record, next),
      current: lane.current?.id === record.id,
      sha: record.sha,
      branch: record.ref.replace(/^refs\/heads\//, '') || null,
      commitMessage: null,
      author: record.actor?.startsWith('github:')
        ? { login: record.actor.slice('github:'.length), avatarUrl: null }
        : null,
      createdAt: record.createdAt,
      triggeredAt: record.createdAt,
      startedAt: null,
      finishedAt: record.finishedAt,
      durationMs:
        record.finishedAt !== null && record.finishedAt >= record.createdAt
          ? record.finishedAt - record.createdAt
          : null,
      confirmedLiveAt: null,
      wait: record.wait
        ? {
            kind: record.wait.kind,
            reason: record.wait.reason,
            since: record.wait.since,
            blockedBy: record.wait.blockedBy.map((item) => ({
              app: item.app,
              environment: item.environment,
              deploymentId: item.deploymentId ?? null,
              sha: item.sha ?? null,
            })),
          }
        : null,
      versionId: record.artifact?.id ?? null,
      runId: record.runId,
      runUrl: record.logsUrl,
      url: record.url,
      redeployOf: record.sourceDeploymentId
        ? { id: record.sourceDeploymentId, sha: source?.sha ?? null }
        : null,
      rollbackTarget: target
        ? {
            id: target.id,
            sha: target.sha,
            versionId: target.artifact?.id ?? null,
            createdAt: target.createdAt,
          }
        : null,
      failureReason: record.failureReason,
      receipts: {
        lane: lane.lane,
        epoch: record.epoch,
        reconciled: record.reconciled,
        closedBy: record.closedBy,
        plan: record.plan,
        artifact: record.artifact,
        workflow: null,
        cloudflareScript: null,
      },
    };
  });
}

export function runStatus(
  status: string | null,
  conclusion: string | null
): DeploymentRowStatus {
  switch (status) {
    case 'queued':
    case 'waiting':
    case 'requested':
    case 'pending':
      return 'queued';
    case 'in_progress':
      return 'building';
    case 'completed':
      switch (conclusion) {
        case 'success':
          return 'ready';
        case 'failure':
        case 'timed_out':
        case 'startup_failure':
          return 'error';
        case 'cancelled':
        case 'skipped':
          return 'canceled';
        case 'action_required':
          return 'queued';
        default:
          return 'unknown';
      }
    default:
      return 'unknown';
  }
}

/** A publish run the coordinator has no record of. */
export function runRow(run: WorkflowRunInput): DeploymentRow {
  const finishedAt = run.status === 'completed' ? run.updatedAt : null;
  const triggeredAt = run.triggeredAt ?? run.createdAt;
  return {
    id: `github:${run.id}`,
    source: 'github',
    app: run.project,
    environment: run.environment,
    kind: 'run',
    status: runStatus(run.status, run.conclusion),
    current: false,
    sha: run.sha,
    branch: run.branch,
    commitMessage: firstLine(run.message),
    author: run.author,
    createdAt: triggeredAt,
    triggeredAt,
    startedAt: run.startedAt ?? null,
    finishedAt,
    durationMs:
      finishedAt !== null && finishedAt >= triggeredAt
        ? finishedAt - triggeredAt
        : null,
    confirmedLiveAt: null,
    wait: null,
    versionId: null,
    runId: run.id,
    runUrl: run.url,
    url: null,
    redeployOf: null,
    rollbackTarget: null,
    failureReason: null,
    receipts: {
      lane: null,
      epoch: null,
      reconciled: null,
      closedBy: null,
      plan: null,
      artifact: null,
      workflow: run.workflow,
      cloudflareScript: null,
    },
  };
}

/** Statuses a provider deployment can belong to when matched by SHA alone. */
const SHA_MATCHABLE = new Set<DeploymentRowStatus>([
  'queued',
  'building',
  'staged',
  'ready',
  'rolled_back',
]);

/**
 * Same commit, same production project, published within the window, and not
 * a failed or abandoned attempt (a retry of that commit published it).
 */
function samePublication(worker: DeploymentRow, record: DeploymentRow) {
  const script = worker.receipts.cloudflareScript;
  return (
    worker.kind !== 'upload' &&
    worker.environment === 'production' &&
    record.environment === 'production' &&
    SHA_MATCHABLE.has(record.status) &&
    !!script &&
    !!worker.sha &&
    worker.sha === record.sha &&
    // A record that names its own Worker version is matched by that version.
    (!record.versionId || record.versionId === worker.versionId) &&
    scriptBelongsTo(script, record.app) &&
    Math.abs(worker.createdAt - record.createdAt) <= SAME_PUBLICATION_MS
  );
}

const statusRank: Record<DeploymentRowStatus, number> = {
  building: 0,
  queued: 1,
  staged: 2,
  ready: 3,
  error: 4,
  rolled_back: 5,
  canceled: 6,
  superseded: 7,
  unknown: 8,
};

/**
 * Folds a provider deployment into the record or run that published it. A
 * deployment that no longer serves never marks a row the lane still calls
 * current as live: during a gradual rollout or after an out-of-band deploy the
 * readback of an older deployment says nothing about what serves now.
 */
function absorb(match: DeploymentRow, worker: DeploymentRow) {
  match.receipts.cloudflareScript = worker.receipts.cloudflareScript;
  if (worker.versionId && !match.versionId) match.versionId = worker.versionId;
  if (!match.sha && worker.sha) match.sha = worker.sha;
  if (
    worker.confirmedLiveAt !== null &&
    match.confirmedLiveAt === null &&
    match.status === 'ready' &&
    (worker.current || !match.current)
  )
    match.confirmedLiveAt = worker.confirmedLiveAt;
  if (match.source === 'github' && worker.current) match.current = true;
  if (!match.rollbackTarget?.versionId && worker.rollbackTarget)
    match.rollbackTarget = match.rollbackTarget
      ? {
          ...match.rollbackTarget,
          versionId: worker.rollbackTarget.versionId,
        }
      : worker.rollbackTarget;
}

/**
 * Merges the three sources. A Cloudflare deployment that matches a
 * coordinator record or publish run adds its Worker version and live
 * readback to that row instead of being listed twice; a run already recorded
 * by the coordinator lends the record its trigger and start times.
 */
export function mergeFeedRows(input: {
  coordinator: readonly DeploymentRow[];
  runs: readonly DeploymentRow[];
  cloudflare: readonly DeploymentRow[];
  limit?: number;
}): DeploymentRow[] {
  const rows = input.coordinator.map((row) => ({
    ...row,
    receipts: { ...row.receipts },
  }));
  const runsById = new Map(
    input.runs.flatMap((run) => (run.runId === null ? [] : [[run.runId, run]]))
  );
  const recordedRuns = new Set<number>();
  for (const row of rows) {
    const run = row.runId === null ? undefined : runsById.get(row.runId);
    if (!run || row.runId === null) continue;
    recordedRuns.add(row.runId);
    if (
      run.triggeredAt !== null &&
      run.triggeredAt <= (row.triggeredAt ?? Infinity)
    )
      row.triggeredAt = run.triggeredAt;
    row.startedAt ??= run.startedAt;
    row.commitMessage ??= run.commitMessage;
    if (row.finishedAt !== null && row.triggeredAt !== null)
      row.durationMs = Math.max(0, row.finishedAt - row.triggeredAt);
  }
  for (const run of input.runs) {
    if (run.runId !== null && recordedRuns.has(run.runId)) continue;
    rows.push({ ...run, receipts: { ...run.receipts } });
  }
  // An exact Worker version wins; otherwise the newest matching publication.
  const published = rows
    .filter((row) => row.source !== 'cloudflare')
    .sort((a, b) => b.createdAt - a.createdAt);
  const versionKey = (row: DeploymentRow) =>
    `${row.environment}:${row.versionId}`;
  const serving = new Set(
    input.cloudflare.flatMap((worker) =>
      worker.current && worker.versionId ? [versionKey(worker)] : []
    )
  );
  for (const worker of input.cloudflare) {
    const byVersion = worker.versionId
      ? published.find(
          (row) =>
            row.versionId === worker.versionId &&
            row.environment === worker.environment
        )
      : undefined;
    const match =
      byVersion ?? published.find((row) => samePublication(worker, row));
    if (!match) {
      rows.push(worker);
      continue;
    }
    absorb(match, worker);
    // The provider says this exact version serves nothing now.
    if (byVersion && match.current && !serving.has(versionKey(byVersion)))
      match.current = false;
  }
  rows.sort(
    (a, b) =>
      b.createdAt - a.createdAt ||
      statusRank[a.status] - statusRank[b.status] ||
      a.id.localeCompare(b.id)
  );
  return rows.slice(0, input.limit ?? MAX_FEED_ROWS);
}

/**
 * Provider deployments from the last day that no coordinator record or publish
 * run accounts for: what the coordinator failed to ingest.
 */
export function countUnrecorded(rows: readonly DeploymentRow[], now: number) {
  return rows.filter(
    (row) =>
      row.source === 'cloudflare' &&
      row.environment === 'production' &&
      row.kind !== 'upload' &&
      row.createdAt >= now - UNRECORDED_WINDOW_MS
  ).length;
}

/** Applies commit facts to rows that lack them (runs carry their own). */
export function withCommitFacts(
  rows: readonly DeploymentRow[],
  commits: ReadonlyMap<string, CommitFacts>
): DeploymentRow[] {
  return rows.map((row) => {
    const facts = row.sha ? commits.get(row.sha) : undefined;
    if (!facts) return row;
    return {
      ...row,
      commitMessage: row.commitMessage ?? facts.message,
      author: facts.author ?? row.author,
    };
  });
}
