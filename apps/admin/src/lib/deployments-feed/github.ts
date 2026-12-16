/**
 * Read-only GitHub reads for the deployment feed: commit facts, publish
 * workflow runs and a run's jobs (its gates). Every read is bounded by a
 * deadline and a byte limit, and a failed read resolves null.
 */
import type {
  DeploymentAuthor,
  DeploymentGate,
  DeploymentGateState,
  DeploymentRunGates,
} from '@tuturuuu/internal-api/infrastructure';
import {
  boundedFetch,
  type Fetcher,
  readBoundedJson,
} from '../production-status/aggregate';
import { type CommitFacts, firstLine } from './model';

export const FEED_REPOSITORY = 'tutur3u/platform';
const TIMEOUT_MS = 5000;
const MAX_BYTES = 2 * 1024 * 1024;
const SHA = /^[0-9a-f]{40}$/;
const WORKFLOW_FILE = /^[A-Za-z0-9._-]{1,100}\.ya?ml$/;
const MAX_GATES = 100;

export interface RawRun {
  id: number;
  status: string | null;
  conclusion: string | null;
  sha: string | null;
  branch: string | null;
  message: string | null;
  author: DeploymentAuthor | null;
  url: string | null;
  createdAt: number;
  /** When the run was requested (`created_at`). */
  triggeredAt: number | null;
  /** When its current attempt started (`run_started_at`). */
  startedAt: number | null;
  updatedAt: number | null;
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const text = (value: unknown) =>
  typeof value === 'string' && value.length > 0 ? value : null;
const time = (value: unknown) => {
  const raw = text(value);
  const parsed = raw ? Date.parse(raw) : Number.NaN;
  return Number.isNaN(parsed) ? null : parsed;
};
const githubUrl = (value: unknown) => {
  const raw = text(value);
  return raw?.startsWith('https://github.com/') ? raw : null;
};
const avatarUrl = (value: unknown) => {
  const raw = text(value);
  return raw?.startsWith('https://avatars.githubusercontent.com/') ? raw : null;
};

function author(value: unknown): DeploymentAuthor | null {
  const body = record(value);
  const login = text(body?.login);
  return login ? { login, avatarUrl: avatarUrl(body?.avatar_url) } : null;
}

export function parseCommitFacts(value: unknown): CommitFacts | null {
  const body = record(value);
  const commit = record(body?.commit);
  if (!body || !commit) return null;
  const fallbackName = text(record(commit.author)?.name);
  return {
    message: firstLine(text(commit.message)),
    author:
      author(body.author) ??
      (fallbackName ? { login: fallbackName, avatarUrl: null } : null),
  };
}

export function parseWorkflowRuns(value: unknown): RawRun[] {
  const runs = record(value)?.workflow_runs;
  if (!Array.isArray(runs)) return [];
  return runs.flatMap((entry) => {
    const run = record(entry);
    const id = typeof run?.id === 'number' ? run.id : null;
    const createdAt = time(run?.run_started_at) ?? time(run?.created_at);
    if (!run || id === null || createdAt === null) return [];
    if (run.event === 'pull_request' || run.event === 'pull_request_target')
      return [];
    const sha = text(run.head_sha);
    return [
      {
        id,
        status: text(run.status),
        conclusion: text(run.conclusion),
        sha: sha && SHA.test(sha) ? sha : null,
        branch: text(run.head_branch),
        message: text(record(run.head_commit)?.message),
        author: author(run.triggering_actor) ?? author(run.actor),
        url: githubUrl(run.html_url),
        createdAt,
        triggeredAt: time(run.created_at),
        startedAt: time(run.run_started_at),
        updatedAt: time(run.updated_at),
      },
    ];
  });
}

function gateState(
  status: string | null,
  conclusion: string | null
): DeploymentGateState {
  if (status === 'in_progress') return 'running';
  if (status !== 'completed') return status ? 'pending' : 'unknown';
  switch (conclusion) {
    case 'success':
      return 'passed';
    case 'failure':
    case 'timed_out':
    case 'startup_failure':
      return 'failed';
    case 'skipped':
    case 'neutral':
      return 'skipped';
    case 'cancelled':
      return 'canceled';
    default:
      return 'unknown';
  }
}

export function parseRunGates(value: unknown): DeploymentRunGates {
  const body = record(value);
  if (!body || !Array.isArray(body.jobs)) return { available: false };
  const gates: DeploymentGate[] = body.jobs.flatMap((entry) => {
    const job = record(entry);
    const name = text(job?.name);
    if (!job || !name) return [];
    return [
      {
        name: name.slice(0, 200),
        state: gateState(text(job.status), text(job.conclusion)),
        startedAt: text(job.started_at),
        completedAt: text(job.completed_at),
        url: githubUrl(job.html_url),
      },
    ];
  });
  const total =
    typeof body.total_count === 'number' ? body.total_count : gates.length;
  return {
    available: true,
    gates: gates.slice(0, MAX_GATES),
    truncated: total > Math.min(gates.length, MAX_GATES),
  };
}

export function isWorkflowFile(value: string) {
  return WORKFLOW_FILE.test(value);
}

export function createGitHubReader(options: {
  fetcher: Fetcher;
  token?: string | null;
  timeoutMs?: number;
}) {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const token = options.token?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;

  const read = (path: string) =>
    boundedFetch(
      options.fetcher,
      `https://api.github.com/repos/${FEED_REPOSITORY}/${path}`,
      { headers, redirect: 'manual', cache: 'no-store' },
      options.timeoutMs ?? TIMEOUT_MS,
      (response, controller) =>
        response.ok ? readBoundedJson(response, controller, MAX_BYTES) : null
    );

  return {
    async commit(sha: string): Promise<CommitFacts | null> {
      if (!SHA.test(sha)) return null;
      return parseCommitFacts(await read(`commits/${sha}`));
    },
    async workflowRuns(
      workflow: string,
      perPage: number
    ): Promise<RawRun[] | null> {
      if (!isWorkflowFile(workflow)) return null;
      const body = await read(
        `actions/workflows/${workflow}/runs?per_page=${perPage}&exclude_pull_requests=true`
      );
      return body === null ? null : parseWorkflowRuns(body);
    },
    async runGates(runId: number): Promise<DeploymentRunGates> {
      if (!Number.isSafeInteger(runId) || runId <= 0)
        return { available: false };
      const body = await read(
        `actions/runs/${runId}/jobs?per_page=${MAX_GATES}&filter=latest`
      );
      return body === null ? { available: false } : parseRunGates(body);
    },
  };
}

export type GitHubReader = ReturnType<typeof createGitHubReader>;
