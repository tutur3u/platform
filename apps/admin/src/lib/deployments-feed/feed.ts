/**
 * Builds the deployment feed from injected readers. Bounded on purpose: a
 * snapshot reads at most two coordinator environments per catalog project,
 * MAX_RUN_WORKFLOWS workflow run lists, MAX_WORKERS Worker deployment lists
 * and MAX_COMMIT_LOOKUPS uncached commits, each with a small concurrency cap.
 */
import type {
  DeployEnvironmentResult,
  DeployProject,
  DeploymentFeed,
  DeploymentRow,
  DeploymentRowEnvironment,
  DeploymentSourceState,
} from '@tuturuuu/internal-api/infrastructure';
import { DEPLOYMENT_ROW_ENVIRONMENTS } from '@tuturuuu/internal-api/infrastructure';
import { MAX_WORKERS } from './cloudflare';
import type { GitHubReader, RawRun } from './github';
import {
  type CloudflareDeploymentInput,
  type CloudflareVersionInput,
  type CommitFacts,
  cloudflareRows,
  coordinatorRows,
  countUnrecorded,
  mergeFeedRows,
  runRow,
  withCommitFacts,
} from './model';

export const MAX_RUN_WORKFLOWS = 16;
export const RUNS_PER_WORKFLOW = 10;
export const MAX_COMMIT_LOOKUPS = 30;
// Keep optional GitHub enrichment smaller than its cache even for deep pages.
const MAX_ENRICHED_SHAS = 400;
const MAX_CACHED_COMMITS = 1000;
const CONCURRENCY = 6;
/** Cloudflare reads in flight at once; cached Workers resolve immediately. */
const CLOUDFLARE_CONCURRENCY = 10;

export interface FeedCoordinator {
  projects(): Promise<DeployProject[]>;
  environment(
    project: string,
    name: DeploymentRowEnvironment
  ): Promise<DeployEnvironmentResult>;
}

export interface FeedCloudflare {
  scripts(): Promise<string[] | null>;
  deployments(script: string): Promise<CloudflareDeploymentInput[] | null>;
  versions?(script: string): Promise<CloudflareVersionInput[] | null>;
  /** `kind:reason` for reads whose last attempt failed. */
  errors?(): string[];
}

export interface FeedDependencies {
  /** Receives each provider's raw rows as they arrive, before the merge. */
  progress?: (
    source: 'coordinator' | 'cloudflare',
    rows: DeploymentRow[]
  ) => void;
  coordinator: FeedCoordinator | null;
  /** Null when no GitHub token is configured: the Worker makes no GitHub reads. */
  github: Pick<GitHubReader, 'commit' | 'workflowRuns'> | null;
  cloudflare: FeedCloudflare | null;
  /** Commits never change, so facts are kept across snapshots. */
  commitCache: Map<string, CommitFacts>;
  /** False leaves commit titles and authors out and looks none up. */
  commits?: boolean;
  now: () => number;
}

export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index] as T);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker)
  );
  return results;
}

const summarize = (ok: number, failed: number): DeploymentSourceState =>
  failed === 0 ? 'ok' : ok === 0 ? 'unavailable' : 'partial';

// A label is `file` or `caller → reusable`; the caller is the run's workflow.
const callerOf = (label: string) => label.split(' → ', 1)[0]?.trim() ?? '';

/** Publish workflows that report for exactly one project environment. */
export function runWorkflows(projects: readonly DeployProject[]) {
  const bindings = new Map<
    string,
    { project: string; environment: DeploymentRowEnvironment }[]
  >();
  for (const project of projects) {
    for (const environment of DEPLOYMENT_ROW_ENVIRONMENTS) {
      for (const label of project.workflows[environment] ?? []) {
        const caller = callerOf(label);
        if (!caller) continue;
        const list = bindings.get(caller) ?? [];
        if (
          !list.some(
            (entry) =>
              entry.project === project.id && entry.environment === environment
          )
        )
          list.push({ project: project.id, environment });
        bindings.set(caller, list);
      }
    }
  }
  const external = new Set(
    projects.filter((project) => project.repository).map((p) => p.id)
  );
  return [...bindings.entries()]
    .flatMap(([workflow, list]) =>
      list.length === 1 && list[0] && !external.has(list[0].project)
        ? [{ workflow, ...list[0] }]
        : []
    )
    .sort((a, b) => a.workflow.localeCompare(b.workflow))
    .slice(0, MAX_RUN_WORKFLOWS);
}

async function readCoordinator(
  coordinator: FeedCoordinator | null,
  progress?: FeedDependencies['progress']
) {
  if (!coordinator)
    return {
      state: 'unconfigured' as const,
      rows: [] as DeploymentRow[],
      projects: [] as DeployProject[],
    };
  let projects: DeployProject[];
  try {
    projects = await coordinator.projects();
  } catch {
    return { state: 'unavailable' as const, rows: [], projects: [] };
  }
  const targets = projects.flatMap((project) =>
    DEPLOYMENT_ROW_ENVIRONMENTS.filter(
      (environment) => (project.workflows[environment]?.length ?? 0) > 0
    ).map((environment) => ({ project: project.id, environment }))
  );
  let ok = 0;
  let failed = 0;
  const lanes = await mapLimit(targets, CONCURRENCY, async (target) => {
    const result = await coordinator
      .environment(target.project, target.environment)
      .catch(() => null);
    if (!result?.ok) {
      failed++;
      return [];
    }
    ok++;
    const rows = result.state.lanes.flatMap((lane) =>
      coordinatorRows({ ...target, lane })
    );
    progress?.('coordinator', rows);
    return rows;
  });
  return {
    state: targets.length === 0 ? ('ok' as const) : summarize(ok, failed),
    rows: lanes.flat(),
    projects,
  };
}

async function readRuns(
  github: FeedDependencies['github'],
  projects: readonly DeployProject[]
) {
  if (!github) return { ok: 0, failed: 0, rows: [] as DeploymentRow[] };
  const workflows = runWorkflows(projects);
  let ok = 0;
  let failed = 0;
  const rows = await mapLimit(workflows, CONCURRENCY, async (binding) => {
    const runs: RawRun[] | null = await github
      .workflowRuns(binding.workflow, RUNS_PER_WORKFLOW)
      .catch(() => null);
    if (runs === null) {
      failed++;
      return [];
    }
    ok++;
    return runs.map((run) => runRow({ ...run, ...binding }));
  });
  return { ok, failed, rows: rows.flat() };
}

async function readCloudflare(
  cloudflare: FeedCloudflare | null,
  progress?: FeedDependencies['progress']
) {
  if (!cloudflare)
    return {
      state: 'unconfigured' as const,
      rows: [] as DeploymentRow[],
      errors: [] as string[],
    };
  const scripts = await cloudflare.scripts().catch(() => null);
  if (!scripts)
    return {
      state: 'unavailable' as const,
      rows: [],
      errors: cloudflare.errors?.() ?? [],
    };
  let ok = 0;
  let failed = 0;
  const rows = await mapLimit(
    scripts.slice(0, MAX_WORKERS),
    CLOUDFLARE_CONCURRENCY,
    async (script) => {
      const deployments = await cloudflare
        .deployments(script)
        .catch(() => null);
      if (!deployments) {
        failed++;
        return [];
      }
      ok++;
      const versions = cloudflare.versions
        ? await cloudflare.versions(script).catch(() => null)
        : [];
      if (versions === null) failed++;
      const rows = cloudflareRows(deployments, versions ?? []);
      progress?.('cloudflare', rows);
      return rows;
    }
  );
  return {
    state: summarize(ok, failed + (cloudflare.errors?.().length ?? 0)),
    rows: rows.flat(),
    errors: cloudflare.errors?.() ?? [],
  };
}

async function readCommits(
  github: FeedDependencies['github'],
  rows: readonly DeploymentRow[],
  external: ReadonlySet<string>,
  cache: Map<string, CommitFacts>
) {
  if (!github) return { ok: 0, failed: 0, pending: 0 };
  const wanted = [
    ...new Set(
      rows.flatMap((row) =>
        row.sha && !row.commitMessage && !external.has(row.app) ? [row.sha] : []
      )
    ),
  ].slice(0, MAX_ENRICHED_SHAS);
  const missing = wanted
    .filter((sha) => !cache.has(sha))
    .slice(0, MAX_COMMIT_LOOKUPS);
  let ok = 0;
  let failed = 0;
  await mapLimit(missing, CONCURRENCY, async (sha) => {
    const facts = await github.commit(sha).catch(() => null);
    if (!facts) {
      failed++;
      return;
    }
    ok++;
    cache.set(sha, facts);
  });
  while (cache.size > MAX_CACHED_COMMITS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return {
    ok,
    failed,
    pending: wanted.filter((sha) => !cache.has(sha)).length,
  };
}

export async function buildDeploymentFeed(
  deps: FeedDependencies
): Promise<DeploymentFeed> {
  const [coordinator, cloudflare] = await Promise.all([
    readCoordinator(deps.coordinator, deps.progress),
    readCloudflare(deps.cloudflare, deps.progress),
  ]);
  const runs = await readRuns(deps.github, coordinator.projects);
  const merged = mergeFeedRows({
    coordinator: coordinator.rows,
    runs: runs.rows,
    cloudflare: cloudflare.rows,
  });
  const external = new Set(
    coordinator.projects.filter((p) => p.repository).map((p) => p.id)
  );
  const commits = await readCommits(
    deps.commits === false ? null : deps.github,
    merged,
    external,
    deps.commitCache
  );
  const githubReads = {
    ok: runs.ok + commits.ok,
    failed: runs.failed + commits.failed,
  };
  const rows = withCommitFacts(merged, deps.commitCache);
  return {
    generatedAt: new Date(deps.now()).toISOString(),
    sources: {
      coordinator: coordinator.state,
      github: !deps.github
        ? 'unconfigured'
        : githubReads.ok + githubReads.failed === 0
          ? 'ok'
          : summarize(githubReads.ok, githubReads.failed),
      cloudflare: cloudflare.state,
    },
    sourceErrors: cloudflare.errors.length
      ? { cloudflare: cloudflare.errors.slice(0, 5).join(', ') }
      : {},
    unrecorded:
      cloudflare.state === 'unconfigured'
        ? 0
        : countUnrecorded(rows, deps.now()),
    commitsPending: commits.pending,
    rows,
  };
}
