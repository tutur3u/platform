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

export const MAX_FEED_ROWS = 400;
/** A Cloudflare deployment within this window of a coordinator record with
 * the same commit is the same publication. */
const SAME_PUBLICATION_MS = 30 * 60_000;
const SHA = /\b[0-9a-f]{40}\b/;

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
  updatedAt: number | null;
}

export interface CloudflareDeploymentInput {
  script: string;
  id: string;
  createdAt: number;
  /** `workers/triggered_by`, e.g. `deployment` or `rollback`. */
  trigger: string | null;
  message: string | null;
  author: string | null;
  /** The version taking the largest share of traffic. */
  versionId: string | null;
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
      finishedAt: record.finishedAt,
      durationMs:
        record.finishedAt !== null && record.finishedAt >= record.createdAt
          ? record.finishedAt - record.createdAt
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
    createdAt: run.createdAt,
    finishedAt,
    durationMs:
      finishedAt !== null && finishedAt >= run.createdAt
        ? finishedAt - run.createdAt
        : null,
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

export const scriptApp = (script: string) =>
  script.replace(/^tuturuuu-/, '') || script;

/** One Worker's deployments, newest first, as feed rows. */
export function cloudflareRows(
  deployments: readonly CloudflareDeploymentInput[]
): DeploymentRow[] {
  const newestFirst = [...deployments].sort(
    (a, b) => b.createdAt - a.createdAt
  );
  return newestFirst.map((deployment, index) => {
    const newer = newestFirst[index - 1];
    const older = newestFirst
      .slice(index + 1)
      .find((candidate) => candidate.versionId !== deployment.versionId);
    const sha = deployment.message?.match(SHA)?.[0] ?? null;
    return {
      id: `cloudflare:${deployment.script}:${deployment.id}`,
      source: 'cloudflare',
      app: scriptApp(deployment.script),
      environment: 'production',
      kind: deployment.trigger === 'rollback' ? 'rollback' : 'deploy',
      status:
        index === 0
          ? 'ready'
          : newer?.trigger === 'rollback'
            ? 'rolled_back'
            : 'superseded',
      current: index === 0,
      sha,
      branch: null,
      commitMessage: null,
      author: deployment.author
        ? { login: deployment.author, avatarUrl: null }
        : null,
      createdAt: deployment.createdAt,
      finishedAt: deployment.createdAt,
      durationMs: null,
      versionId: deployment.versionId,
      runId: null,
      runUrl: null,
      url: null,
      redeployOf: null,
      rollbackTarget: older
        ? {
            id: older.id,
            sha: older.message?.match(SHA)?.[0] ?? null,
            versionId: older.versionId,
            createdAt: older.createdAt,
          }
        : null,
      failureReason: null,
      receipts: {
        lane: null,
        epoch: null,
        reconciled: null,
        closedBy: null,
        plan: null,
        artifact: null,
        workflow: null,
        cloudflareScript: deployment.script,
      },
    };
  });
}

// A Worker belongs to a project when its name carries the project id as a
// whole hyphen-separated part (`tuturuuu-web-vinext-dashboard` ~ `dashboard`).
const scriptMatches = (script: string, project: string) =>
  `-${script}-`.includes(`-${project}-`);

function sameDeployment(worker: DeploymentRow, record: DeploymentRow) {
  if (record.source !== 'coordinator') return false;
  if (worker.versionId && record.versionId === worker.versionId) return true;
  const script = worker.receipts.cloudflareScript;
  return (
    !!script &&
    !!worker.sha &&
    worker.sha === record.sha &&
    record.environment === 'production' &&
    scriptMatches(script, record.app) &&
    Math.abs(worker.createdAt - record.createdAt) <= SAME_PUBLICATION_MS
  );
}

const statusRank: Record<DeploymentRowStatus, number> = {
  building: 0,
  queued: 1,
  ready: 2,
  error: 3,
  rolled_back: 4,
  canceled: 5,
  superseded: 6,
  unknown: 7,
};

/**
 * Merges the three sources. A Cloudflare deployment that matches a
 * coordinator record adds its Worker version to that row instead of being
 * listed twice; a run already recorded by the coordinator is dropped.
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
  const recordedRuns = new Set(
    rows.flatMap((row) => (row.runId === null ? [] : [row.runId]))
  );
  for (const run of input.runs) {
    if (run.runId !== null && recordedRuns.has(run.runId)) continue;
    rows.push(run);
  }
  const coordinatorCount = rows.length;
  for (const worker of input.cloudflare) {
    const match = rows
      .slice(0, coordinatorCount)
      .find((row) => sameDeployment(worker, row));
    if (!match) {
      rows.push(worker);
      continue;
    }
    match.receipts.cloudflareScript = worker.receipts.cloudflareScript;
    if (worker.versionId && !match.versionId)
      match.versionId = worker.versionId;
    if (!match.rollbackTarget?.versionId && worker.rollbackTarget)
      match.rollbackTarget = match.rollbackTarget
        ? {
            ...match.rollbackTarget,
            versionId: worker.rollbackTarget.versionId,
          }
        : worker.rollbackTarget;
  }
  rows.sort(
    (a, b) =>
      b.createdAt - a.createdAt ||
      statusRank[a.status] - statusRank[b.status] ||
      a.id.localeCompare(b.id)
  );
  return rows.slice(0, input.limit ?? MAX_FEED_ROWS);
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
