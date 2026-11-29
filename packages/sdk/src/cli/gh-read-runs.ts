import type { CachedResult, CiCache } from './ci-cache';
import {
  cachedGithubGet,
  fetchRun,
  type RunsPage,
  runsTtl,
  type WorkflowRun,
} from './ci-github';
import { githubOrigin } from './ci-github-cache';
import { cachedPages, resourceTtl } from './gh-read-api';
import { commonHelp, ghRepo, GhReadUsage, parseGhFlags } from './gh-read-args';

const zeroTime = '0001-01-01T00:00:00Z';
const viewFailure = new Set([
  'action_required',
  'failure',
  'startup_failure',
  'timed_out',
]);

const runFields = {
  attempt: 'run_attempt',
  conclusion: 'conclusion',
  createdAt: 'created_at',
  databaseId: 'id',
  displayTitle: 'display_title',
  event: 'event',
  headBranch: 'head_branch',
  headSha: 'head_sha',
  name: 'name',
  number: 'run_number',
  startedAt: 'run_started_at',
  status: 'status',
  updatedAt: 'updated_at',
  url: 'html_url',
  workflowDatabaseId: 'workflow_id',
  workflowName: 'name',
} satisfies Record<string, keyof WorkflowRun>;

const common = { '-R': 'repo', '--repo': 'repo' };
const format = { '--json': 'json', '-q': 'jq', '--jq': 'jq' };
const listArgs = {
  ...common,
  ...format,
  '-L': 'limit',
  '--limit': 'limit',
  '-w': 'workflow',
  '--workflow': 'workflow',
  '-b': 'branch',
  '--branch': 'branch',
  '-c': 'commit',
  '--commit': 'commit',
  '--created': 'created',
  '-e': 'event',
  '--event': 'event',
  '-s': 'status',
  '--status': 'status',
  '-u': 'user',
  '--user': 'user',
};

export function planRunRead(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv
) {
  if (
    command !== 'list' &&
    command !== 'ls' &&
    command !== 'view' &&
    command !== 'watch'
  )
    return undefined;
  const mode = command === 'ls' ? 'list' : command;
  const flags =
    mode === 'watch'
      ? parseGhFlags(
          args,
          { ...common, '-i': 'interval', '--interval': 'interval' },
          { ...commonHelp, '--exit-status': 'exit', '--compact': 'compact' }
        )
      : mode === 'list'
        ? parseGhFlags(args, listArgs, {
            ...commonHelp,
            '-a': 'all',
            '--all': 'all',
          })
        : parseGhFlags(
            args,
            { ...common, ...format, '-a': 'attempt', '--attempt': 'attempt' },
            { ...commonHelp, '--exit-status': 'exit' }
          );
  if (flags.switches.has('help')) return undefined;
  const numeric = /^[0-9]+$/u;
  const id = flags.positionals[0] ?? '';
  const attempt = flags.one('attempt');
  const interval = flags.one('interval');
  const jq = flags.one('jq');
  const fields = flags
    .one('json')
    ?.split(',')
    .map((key) => key.trim());
  const limit = Number(flags.one('limit') ?? 20);
  if (mode === 'watch' && flags.switches.has('compact')) {
    throw new GhReadUsage(
      'gh run watch uses ttr ci wait, which reports a run summary. Remove --compact.'
    );
  }
  if (
    flags.invalid ||
    (mode === 'list'
      ? flags.positionals.length !== 0
      : flags.positionals.length !== 1 || !numeric.test(id)) ||
    (attempt !== undefined &&
      (!numeric.test(attempt) || Number(attempt) < 1)) ||
    (interval !== undefined &&
      (!numeric.test(interval) || !Number.isSafeInteger(Number(interval)))) ||
    (jq !== undefined && !fields) ||
    (fields &&
      fields.some(
        (key) =>
          !Object.hasOwn(runFields, key) && !(mode === 'view' && key === 'jobs')
      )) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 1000
  ) {
    throw new GhReadUsage(
      mode === 'watch'
        ? 'Use gh run watch <run-id> [-R OWNER/REPO] [--exit-status] [--interval SECONDS], or ttr ci wait.'
        : 'Use gh run list [filters] or gh run view <run-id> [--attempt N] with --json and optional --jq. Interactive selection, logs, job selection, templates and browser flags are unsupported for cached reads. List limit is 1–1000.'
    );
  }
  const { repo, host } = ghRepo(flags.one('repo'), env);
  const origin = githubOrigin(host);
  const root = `${origin}/repos/${repo}/actions`;
  const query = new URLSearchParams();
  for (const [flag, key] of [
    ['branch', 'branch'],
    ['commit', 'head_sha'],
    ['created', 'created'],
    ['event', 'event'],
    ['status', 'status'],
    ['user', 'actor'],
  ] as const) {
    const value = flags.one(flag);
    if (value !== undefined) query.set(key, value);
  }
  return {
    mode,
    host,
    origin,
    repo,
    root,
    id,
    attempt,
    interval,
    fields,
    jq,
    limit,
    query,
    workflow: flags.one('workflow'),
    all: flags.switches.has('all'),
    exit: flags.switches.has('exit'),
  };
}

type Plan = NonNullable<ReturnType<typeof planRunRead>>;
type Report = (result: CachedResult) => void;
type Workflow = { id: number; name: string; state: string; path?: string };
type Job = {
  id: number;
  status: string;
  conclusion?: string;
  name: string;
  started_at: string;
  completed_at?: string;
  html_url: string;
  steps?: (Omit<Job, 'id' | 'html_url' | 'steps'> & { number: number })[];
};

function exportJob(job: Job) {
  return {
    databaseId: job.id,
    name: job.name,
    status: job.status,
    conclusion: job.conclusion ?? '',
    startedAt: job.started_at ?? zeroTime,
    completedAt: job.completed_at ?? zeroTime,
    url: job.html_url,
    steps: (job.steps ?? []).map((step) => ({
      name: step.name,
      number: step.number,
      status: step.status,
      conclusion: step.conclusion ?? '',
      startedAt: step.started_at ?? zeroTime,
      completedAt: step.completed_at ?? zeroTime,
    })),
  };
}

function exportRun(
  run: WorkflowRun,
  fields: string[],
  jobs: Job[] = [],
  workflowName?: string
) {
  return Object.fromEntries(
    fields.map((field) => [
      field,
      field === 'jobs'
        ? jobs.map(exportJob)
        : field === 'workflowName'
          ? (workflowName ?? run.name ?? '')
          : (run[runFields[field as keyof typeof runFields]] ??
            (['attempt', 'number', 'databaseId', 'workflowDatabaseId'].includes(
              field
            )
              ? 0
              : ['createdAt', 'updatedAt', 'startedAt'].includes(field)
                ? zeroTime
                : '')),
    ])
  );
}

function readWorkflow(plan: Plan, cache: CiCache, id: string) {
  return cachedGithubGet<Workflow>(
    cache,
    `${plan.root}/workflows/${encodeURIComponent(id)}`,
    () => 120_000
  );
}

async function* listWorkflows(plan: Plan, cache: CiCache, report: Report) {
  for await (const page of cachedPages<{ workflows?: Workflow[] }>(
    cache,
    `${plan.root}/workflows?per_page=100`,
    () => 120_000,
    true
  )) {
    report(page);
    yield* page.body.workflows ?? [];
  }
}

async function workflowName(
  plan: Plan,
  cache: CiCache,
  report: Report,
  id: number
) {
  try {
    const result = await readWorkflow(plan, cache, String(id));
    report(result);
    return result.body.name;
  } catch (error) {
    if ((error as Error).message === 'GitHub request failed: HTTP 404')
      return '';
    throw error;
  }
}

async function selectWorkflow(plan: Plan, cache: CiCache, report: Report) {
  const workflow = plan.workflow;
  if (!workflow) return undefined;
  if (/^\d+$|\.ya?ml$/iu.test(workflow) && !workflow.includes('/')) {
    const result = await readWorkflow(plan, cache, workflow);
    report(result);
    if (plan.all || result.body.state === 'active') return result.body;
  } else {
    const match: Workflow[] = [];
    for await (const entry of listWorkflows(plan, cache, report)) {
      if (
        (plan.all || entry.state === 'active') &&
        entry.name.toLowerCase() === workflow.toLowerCase()
      )
        match.push(entry);
    }
    if (match.length === 1) return match[0];
  }
  throw new GhReadUsage(
    'Could not select one workflow. Use its ID or filename, and --all for disabled workflows.'
  );
}

export async function listRuns(plan: Plan, cache: CiCache, report: Report) {
  const workflow = await selectWorkflow(plan, cache, report);
  const endpoint = workflow
    ? `${plan.root}/workflows/${workflow.id}/runs`
    : `${plan.root}/runs`;
  plan.query.set('per_page', String(Math.min(plan.limit, 100)));
  const runs: WorkflowRun[] = [];
  for await (const page of cachedPages<RunsPage>(
    cache,
    `${endpoint}?${plan.query}`,
    runsTtl,
    true
  )) {
    report(page);
    runs.push(...(page.body.workflow_runs ?? []));
    if (runs.length >= plan.limit) break;
  }
  const limited = runs.slice(0, plan.limit);
  const names = new Map<number, string>();
  if (!workflow && (!plan.fields || plan.fields.includes('workflowName'))) {
    const ids = new Set(
      limited.flatMap((run) => (run.workflow_id ? [run.workflow_id] : []))
    );
    if (ids.size > 0) {
      for await (const entry of listWorkflows(plan, cache, report)) {
        if (ids.delete(entry.id)) names.set(entry.id, entry.name);
        if (!ids.size) break;
      }
      for (const id of ids)
        names.set(id, await workflowName(plan, cache, report, id));
    }
  }
  const nameFor = (run: WorkflowRun) =>
    workflow?.name ?? names.get(run.workflow_id ?? 0);

  const body = plan.fields
    ? limited.map((run) => exportRun(run, plan.fields!, [], nameFor(run)))
    : limited
        .map((run) =>
          [
            run.status,
            run.conclusion,
            run.display_title ?? run.name,
            nameFor(run) ?? run.name,
            run.head_branch,
            run.event,
            run.id,
            run.created_at,
          ].join('\t')
        )
        .join('\n');
  return { body, code: 0 };
}

export async function viewRun(plan: Plan, cache: CiCache, report: Report) {
  const result = await fetchRun(
    cache,
    plan.origin,
    plan.repo,
    plan.id,
    plan.attempt
  );
  report(result);
  const run = result.body;
  if (
    plan.attempt &&
    run.html_url &&
    !run.html_url.endsWith(`/attempts/${plan.attempt}`)
  ) {
    run.html_url = `${run.html_url}/attempts/${plan.attempt}`;
  }
  const name =
    run.workflow_id && (!plan.fields || plan.fields.includes('workflowName'))
      ? await workflowName(plan, cache, report, run.workflow_id)
      : undefined;
  const jobs: Job[] = [];
  if (plan.fields?.includes('jobs') || !plan.fields) {
    const suffix = plan.attempt ? `/attempts/${plan.attempt}` : '';
    const path = `/repos/${plan.repo}/actions/runs/${plan.id}${suffix}/jobs`;
    for await (const page of cachedPages<{ jobs?: Job[] }>(
      cache,
      `${plan.origin}${path}?per_page=100`,
      resourceTtl(path),
      true
    )) {
      report(page);
      jobs.push(...(page.body.jobs ?? []));
    }
  }
  const body = plan.fields
    ? exportRun(run, plan.fields, jobs, name)
    : [
        [run.conclusion ?? run.status, run.name, run.head_branch, run.id].join(
          '\t'
        ),
        ...jobs.map((job) =>
          [job.conclusion ?? job.status, job.name, job.id].join('\t')
        ),
        run.html_url,
      ]
        .filter(Boolean)
        .join('\n');
  return {
    body,
    code:
      !plan.fields &&
      plan.exit &&
      run.status === 'completed' &&
      viewFailure.has(run.conclusion ?? '')
        ? 1
        : 0,
  };
}
