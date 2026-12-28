import { appendFileSync } from 'node:fs';

/**
 * Gates for a Meet release dispatched on `main` (standalone `release=true`).
 *
 * A `production`-ref release arrives through the Planner, which already holds
 * the exact promotion range, migration ordering and CodeQL coverage. A main
 * dispatch skips those holds, so admission re-establishes each one from
 * GitHub evidence and fails closed when any of it is missing or unreadable:
 *
 * - EP-2: a completed, successful CodeQL analysis on the exact source, or on
 *   an ancestor whose diff to the source touches only allowlisted
 *   non-executable files.
 * - EP-3: the source carries no migration that production has not confirmed.
 *   Production confirmation is the deployment marker that the gated
 *   `supabase-production.yaml` migration job records after it applies
 *   migrations, read with the same predicate as
 *   `findLastSuccessfulDeploymentSha` in `github-deployment-markers.ts`.
 * - EP-4: the source is an ancestor of origin/main (checked by the caller).
 *
 * Every receipt is printed in the run summary so the environment reviewer can
 * check them before approving the deployment.
 */
export const SHA = /^[a-f0-9]{40}$/;
export const REPOSITORY = 'tutur3u/platform';
const API = `https://api.github.com/repos/${REPOSITORY}`;

export const CODEQL_WORKFLOW = 'codeql.yml';
// The repository's production migration marker: the deployment that
// supabase-production.yaml records through record-deployment-marker.ts.
export const MIGRATION_MARKER = {
  environment: 'supabase-production',
  workflowName: 'supabase-production.yaml',
  refName: 'production',
  markerKind: 'deployment',
};
export const MIGRATION_PATHSPEC = ':(glob)**/supabase/migrations/**';
// Git's id for the empty tree: a diff from it lists every file of a commit.
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
// A CodeQL run on an ancestor only counts within this many commits.
export const MAX_CODEQL_ANCESTOR_DISTANCE = 200;
// At most this many ancestor candidates have their run's jobs read.
const MAX_ANCESTOR_JOB_READS = 5;
// Candidates whose diff is examined; a read is spent only on an allowlisted diff.
const MAX_ANCESTOR_CANDIDATES = 20;
const MAX_CANDIDATE_RUNS = 100;
const MAX_LISTED_FILES = 10;

/**
 * Files whose change cannot alter what CodeQL scans or what a Worker executes:
 * generated route registries (JSON data) and prose. Everything else, including
 * every other JSON file, forces the exact-source analysis. Keep this small.
 */
export const NON_EXECUTABLE_FILES = [
  'apps/gateway/src/api-path-families.generated.json',
  'apps/gateway/src/web-routes.generated.json',
  'apps/marketing/src/lib/seo/public-routes.generated.json',
  'apps/web/src/lib/seo/public-routes.generated.json',
  'apps/workspace/src/lib/seo/public-routes.generated.json',
];
const SEGMENT = '[A-Za-z0-9._-]+';
export const NON_EXECUTABLE_PATTERNS = [
  new RegExp(`^apps/docs(?:/${SEGMENT})*/${SEGMENT}\\.mdx?$`),
  new RegExp(`^docs-internal(?:/${SEGMENT})*/${SEGMENT}\\.mdx?$`),
  new RegExp(`^docs(?:/${SEGMENT})*/${SEGMENT}\\.mdx?$`),
  new RegExp(`^${SEGMENT}\\.mdx?$`),
];

export function stop(code, detail) {
  throw Object.assign(new Error(code), {
    guardCode: code,
    ...(detail === undefined ? {} : { detail }),
  });
}

/**
 * The newest run of a workflow on the exact source: a main push or dispatch,
 * or a dispatch on the source's release-candidate ref, which keeps evidence
 * for a pinned commit whose superseding main runs were cancelled.
 */
export function latestWorkflowRun(payload, source, currentRun) {
  if (!Array.isArray(payload?.workflow_runs)) stop('MEET_RELEASE_CI_RESPONSE');
  return payload.workflow_runs
    .filter(
      (run) =>
        run.head_sha === source &&
        String(run.id) !== String(currentRun) &&
        run.repository?.full_name === REPOSITORY &&
        run.head_repository?.full_name === REPOSITORY &&
        ((run.head_branch === 'main' &&
          ['push', 'workflow_dispatch'].includes(run.event)) ||
          (run.head_branch === `release-candidate/${source}` &&
            run.event === 'workflow_dispatch'))
    )
    .sort(
      (a, b) => b.run_number - a.run_number || b.run_attempt - a.run_attempt
    )[0];
}

const printable = (value) =>
  String(value)
    .replace(/[^A-Za-z0-9._/@()[\] -]/gu, '?')
    .slice(0, 200);

/**
 * Parses `git diff --raw -z --no-renames` into entries. Anything that is not
 * the documented shape is an error: the result decides what may ship.
 */
export function parseRawDiff(output) {
  if (typeof output !== 'string') stop('MEET_RELEASE_DIFF_UNPARSEABLE');
  const tokens = output.split('\0');
  if (tokens.at(-1) !== '') stop('MEET_RELEASE_DIFF_UNPARSEABLE');
  tokens.pop();
  const entries = [];
  for (let index = 0; index < tokens.length; index += 2) {
    const match =
      /^:([0-7]{6}) ([0-7]{6}) [0-9a-f]{40} [0-9a-f]{40} ([A-Z])$/u.exec(
        tokens[index]
      );
    const path = tokens[index + 1];
    if (!match || !path) stop('MEET_RELEASE_DIFF_UNPARSEABLE');
    entries.push({
      srcMode: match[1],
      dstMode: match[2],
      status: match[3],
      path,
    });
  }
  return entries;
}

/**
 * True when a diff entry is an add, modify or delete of a regular file on the
 * non-executable allowlist. Type changes, symlinks, submodules and renames
 * (disabled in the diff) never qualify.
 */
export function isNonExecutableChange(entry) {
  if (!['A', 'M', 'D'].includes(entry.status)) return false;
  if (
    entry.path
      .split('/')
      .some((segment) => ['.', '..', '.git'].includes(segment))
  )
    return false;
  const modes = {
    A: ['000000', '100644'],
    M: ['100644', '100644'],
    D: ['100644', '000000'],
  }[entry.status];
  if (entry.srcMode !== modes[0] || entry.dstMode !== modes[1]) return false;
  return (
    NON_EXECUTABLE_FILES.includes(entry.path) ||
    NON_EXECUTABLE_PATTERNS.some((pattern) => pattern.test(entry.path))
  );
}

/**
 * The environment for the gates' git commands: the caller's, without the
 * settings that change how git reads a path pattern.
 */
export const gitEnvironment = (env = process.env) =>
  Object.fromEntries(
    Object.entries(env).filter(
      ([name]) => !/^GIT_(?:LITERAL|GLOB|NOGLOB|ICASE)_PATHSPECS$/u.test(name)
    )
  );

const rawDiff = (git, from, to, pathspec) =>
  parseRawDiff(
    git([
      'diff',
      '--raw',
      '--no-abbrev',
      '-z',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      from,
      to,
      ...(pathspec ? ['--', pathspec] : []),
    ])
  );

const listed = (entries) => ({
  count: entries.length,
  files: entries
    .slice(0, MAX_LISTED_FILES)
    .map((entry) => printable(entry.path)),
});

const CODEQL_LANGUAGES = new Set([
  'actions',
  'javascript-typescript',
  'python',
]);
const succeeded = (entry) =>
  entry?.status === 'completed' && entry.conclusion === 'success';

/**
 * True only when the run's analysis really ran on `run`'s commit: the scope
 * job and at least one `Analyze (<language>)` job succeeded, and each of those
 * jobs completed both `Perform CodeQL analysis` and the severity gate `Fail on
 * new high or critical results` (the Planner's coverage rule). A run whose
 * scope selected nothing skips every analysis and concludes green without
 * scanning, so it proves nothing about the source.
 */
export function codeqlExecuted(run, payload) {
  const jobs = payload?.jobs;
  if (!Array.isArray(jobs)) stop('MEET_RELEASE_CI_RESPONSE');
  if (payload.total_count !== jobs.length) return false;
  const bound = (job) =>
    job.run_id === run.id &&
    job.head_sha === run.head_sha &&
    (job.run_attempt === undefined || job.run_attempt === run.run_attempt);
  const scope = jobs.filter((job) => job.name === 'Resolve CodeQL scope');
  if (scope.length !== 1 || !bound(scope[0]) || !succeeded(scope[0]))
    return false;
  const analyzed = new Set();
  for (const job of jobs) {
    const language = /^Analyze \(([^()]+)\)$/u.exec(job.name ?? '')?.[1];
    if (language === undefined) continue;
    if (!CODEQL_LANGUAGES.has(language) || analyzed.has(language)) return false;
    if (!bound(job) || !succeeded(job)) return false;
    const steps = Array.isArray(job.steps) ? job.steps : [];
    for (const name of [
      'Perform CodeQL analysis',
      'Fail on new high or critical results',
    ]) {
      const matching = steps.filter((step) => step.name === name);
      if (matching.length !== 1 || !succeeded(matching[0])) return false;
    }
    analyzed.add(language);
  }
  // A full-scope run (main, manually dispatched) analyses every language; the
  // diff-scoped runs of other refs legitimately analyse fewer.
  const fullScope =
    run.head_branch === 'main' && run.event === 'workflow_dispatch';
  return fullScope
    ? analyzed.size === CODEQL_LANGUAGES.size
    : analyzed.size > 0;
}

const runsUrl = (query) =>
  `${API}/actions/workflows/${CODEQL_WORKFLOW}/runs?${query}`;
const jobsUrl = (run) =>
  `${API}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`;

async function exactCodeql({ source, runId, readJson }) {
  const run = latestWorkflowRun(
    await readJson(runsUrl(`head_sha=${source}&per_page=100`)),
    source,
    runId
  );
  if (!run) return undefined;
  if (run.status !== 'completed') stop('MEET_RELEASE_CODEQL_INCOMPLETE');
  if (run.conclusion !== 'success') stop('MEET_RELEASE_CODEQL_FAILED');
  if (!codeqlExecuted(run, await readJson(jobsUrl(run)))) return undefined;
  return { id: run.id, attempt: run.run_attempt };
}

/**
 * EP-2. Returns the receipt of the CodeQL evidence for `source`.
 */
export async function admitCodeql({
  source,
  runId,
  git,
  readJson,
  maxDistance = MAX_CODEQL_ANCESTOR_DISTANCE,
}) {
  const exact = await exactCodeql({ source, runId, readJson });
  if (exact) return { mode: 'exact', source, run: exact };

  const page = await readJson(
    runsUrl(`branch=main&status=success&per_page=${MAX_CANDIDATE_RUNS}`)
  );
  if (!Array.isArray(page?.workflow_runs)) stop('MEET_RELEASE_CI_RESPONSE');
  const seen = new Set();
  const candidates = [];
  for (const run of page.workflow_runs) {
    const sha = run?.head_sha;
    if (
      !SHA.test(sha ?? '') ||
      sha === source ||
      seen.has(sha) ||
      // Same provenance as latestWorkflowRun: this repository's main pushes
      // and dispatches only (not schedules, fork or pull request runs).
      run.repository?.full_name !== REPOSITORY ||
      run.head_repository?.full_name !== REPOSITORY ||
      run.head_branch !== 'main' ||
      !['push', 'workflow_dispatch'].includes(run.event)
    )
      continue;
    seen.add(sha);
    try {
      // A run for a commit this checkout does not hold is no evidence.
      git(['cat-file', '-e', `${sha}^{commit}`]);
    } catch {
      continue;
    }
    try {
      git(['merge-base', '--is-ancestor', sha, source]);
    } catch (error) {
      if (error.status === 1) continue;
      throw error;
    }
    const distance = Number(git(['rev-list', '--count', `${sha}..${source}`]));
    if (
      Number.isSafeInteger(distance) &&
      distance > 0 &&
      distance <= maxDistance
    )
      candidates.push({ sha, distance });
  }
  candidates.sort((a, b) => a.distance - b.distance);
  let refused;
  let reads = 0;
  for (const { sha, distance } of candidates.slice(
    0,
    MAX_ANCESTOR_CANDIDATES
  )) {
    if (reads >= MAX_ANCESTOR_JOB_READS) break;
    const entries = rawDiff(git, sha, source);
    const blocking = entries.filter((entry) => !isNonExecutableChange(entry));
    if (blocking.length > 0) {
      refused ??= { ancestor: sha, distance, executable: listed(blocking) };
      continue;
    }
    let ancestor;
    reads += 1;
    try {
      ancestor = await exactCodeql({ source: sha, runId, readJson });
    } catch (error) {
      // An ancestor whose newest run failed or is unfinished is not evidence.
      if (
        ![
          'MEET_RELEASE_CODEQL_FAILED',
          'MEET_RELEASE_CODEQL_INCOMPLETE',
        ].includes(error.guardCode)
      )
        throw error;
      continue;
    }
    if (!ancestor) continue;
    return {
      mode: 'ancestor',
      source,
      ancestor: sha,
      distance,
      run: ancestor,
      changed: listed(entries),
    };
  }
  return stop('MEET_RELEASE_CODEQL_MISSING', refused);
}

/**
 * The newest production migration marker whose newest status is a success,
 * with the predicate of `findLastSuccessfulDeploymentSha` (explicit
 * deployment markers for supabase-production.yaml on the production ref).
 */
export async function productionMigrationMarker(readJson) {
  const deployments = await readJson(
    `${API}/deployments?environment=${MIGRATION_MARKER.environment}&per_page=100`
  );
  if (!Array.isArray(deployments)) stop('MEET_RELEASE_CI_RESPONSE');
  for (const deployment of deployments) {
    let payload = deployment?.payload;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        continue;
      }
    }
    if (
      payload?.workflowName !== MIGRATION_MARKER.workflowName ||
      payload.markerKind !== MIGRATION_MARKER.markerKind ||
      payload.refName !== MIGRATION_MARKER.refName ||
      !SHA.test(deployment.sha ?? '') ||
      !Number.isSafeInteger(deployment.id)
    )
      continue;
    const statuses = await readJson(
      `${API}/deployments/${deployment.id}/statuses`
    );
    if (!Array.isArray(statuses) || statuses[0]?.state !== 'success') continue;
    // The newest success is the marker. It must carry the producer's
    // provenance; a lookalike stops the release rather than falling through
    // to an older marker.
    await verifyMarkerProvenance(deployment, statuses[0], payload, readJson);
    return { id: deployment.id, sha: deployment.sha };
  }
  return stop('MEET_RELEASE_MIGRATION_MARKER_MISSING');
}

const TRUSTED_MARKER_CREATOR = {
  login: 'github-actions[bot]',
  id: 41898282,
  type: 'Bot',
};
const MARKER_WINDOW_MS = 120_000;
const MARKER_STEPS = [
  'Deploy migrations to production',
  'Record successful production migration marker',
];

/**
 * `record-deployment-marker.ts` creates the marker with the workflow token,
 * naming the supabase-production.yaml run that produced it. Check that the
 * deployment is shaped like the recorder's and that the named run executed
 * both the migration and the recording step successfully.
 */
async function verifyMarkerProvenance(deployment, status, payload, readJson) {
  const refuse = (reason) =>
    stop('MEET_RELEASE_MIGRATION_MARKER_UNTRUSTED', {
      marker: deployment.sha,
      deployment: deployment.id,
      reason,
    });
  const trusted = (actor) =>
    actor?.login === TRUSTED_MARKER_CREATOR.login &&
    actor?.id === TRUSTED_MARKER_CREATOR.id &&
    actor?.type === TRUSTED_MARKER_CREATOR.type;
  if (!trusted(deployment.creator) || !trusted(status?.creator))
    refuse('creator');
  if (
    deployment.environment !== MIGRATION_MARKER.environment ||
    deployment.ref !== deployment.sha ||
    payload.sha !== deployment.sha
  )
    refuse('identity');
  const digits = /^[1-9][0-9]*$/u;
  if (
    typeof payload.runId !== 'string' ||
    typeof payload.runAttempt !== 'string' ||
    !digits.test(payload.runId) ||
    !digits.test(payload.runAttempt)
  )
    refuse('run');
  const run = Number(payload.runId);
  const attempt = Number(payload.runAttempt);
  if (!Number.isSafeInteger(run) || !Number.isSafeInteger(attempt))
    refuse('run');
  if (
    status.environment !== MIGRATION_MARKER.environment ||
    status.log_url !== `https://github.com/${REPOSITORY}/actions/runs/${run}`
  )
    refuse('status');
  const runInfo = await readJson(`${API}/actions/runs/${run}`);
  // The marker keeps its production label when dispatched from main.
  // Bind this producer to the exact commit and original attempt while
  // retaining the historical completion and production dispatch paths.
  const workflowPath = `.github/workflows/${MIGRATION_MARKER.workflowName}`;
  const trigger =
    (runInfo?.event === 'workflow_run' &&
      ['main', 'production'].includes(runInfo.head_branch) &&
      [workflowPath, `${workflowPath}@refs/heads/main`].includes(
        runInfo.path
      )) ||
    (runInfo?.event === 'workflow_dispatch' &&
      runInfo.head_branch === 'main' &&
      payload.ref === 'refs/heads/main' &&
      runInfo.head_sha === deployment.sha &&
      runInfo.run_attempt === 1 &&
      attempt === 1 &&
      [workflowPath, `${workflowPath}@refs/heads/main`].includes(
        runInfo.path
      )) ||
    (runInfo?.event === 'workflow_dispatch' &&
      runInfo.head_branch === 'production' &&
      [workflowPath, `${workflowPath}@refs/heads/production`].includes(
        runInfo.path
      ));
  if (
    runInfo?.id !== run ||
    !trigger ||
    runInfo.repository?.full_name !== REPOSITORY ||
    runInfo.head_repository?.full_name !== REPOSITORY
  )
    refuse('run');
  const jobs = await readJson(
    `${API}/actions/runs/${run}/attempts/${attempt}/jobs?per_page=100`
  );
  const executed = Array.isArray(jobs?.jobs)
    ? jobs.jobs.filter((job) => job.name === 'Migrate production database')
    : [];
  if (
    jobs?.total_count !== jobs?.jobs?.length ||
    executed.length !== 1 ||
    executed[0].run_id !== run ||
    executed[0].run_attempt !== attempt
  )
    refuse('steps');
  const steps = MARKER_STEPS.map((name) => {
    const matching = (executed[0].steps ?? []).filter(
      (step) => step.name === name
    );
    return matching.length === 1 && succeeded(matching[0])
      ? matching[0]
      : undefined;
  });
  if (steps.some((step) => step === undefined)) refuse('steps');
  // The recorder creates the deployment and its status inside its own step,
  // so a marker created or re-stated outside that window is not its output.
  const recorder = steps[steps.length - 1];
  const from = Date.parse(recorder.started_at) - MARKER_WINDOW_MS;
  const until = Date.parse(recorder.completed_at) + MARKER_WINDOW_MS;
  for (const stamp of [deployment.created_at, status.created_at]) {
    const at = Date.parse(stamp);
    if (
      !Number.isFinite(from) ||
      !Number.isFinite(until) ||
      !(at >= from) ||
      !(at <= until)
    )
      refuse('window');
  }
}

/**
 * EP-3. Meet code must not reach production ahead of its schema: the source
 * may carry no migration beyond the last confirmed production application.
 */
export async function admitMigrations({ source, git, readJson }) {
  const marker = await productionMigrationMarker(readJson);
  try {
    git(['cat-file', '-e', `${marker.sha}^{commit}`]);
  } catch {
    stop('MEET_RELEASE_MIGRATION_MARKER_UNKNOWN', { marker: marker.sha });
  }
  // Nothing pending counts only when the pattern finds the source's files.
  const admitted = (relation) => {
    if (rawDiff(git, EMPTY_TREE, source, MIGRATION_PATHSPEC).length === 0)
      stop('MEET_RELEASE_MIGRATIONS_UNLISTED', { marker: marker.sha });
    return { marker, relation, pending: 0 };
  };
  const ancestor = (older, newer) => {
    try {
      git(['merge-base', '--is-ancestor', older, newer]);
      return true;
    } catch (error) {
      if (error.status === 1) return false;
      throw error;
    }
  };
  if (!ancestor(marker.sha, source)) {
    if (!ancestor(source, marker.sha))
      stop('MEET_RELEASE_MIGRATION_DIVERGENT', { marker: marker.sha });
    // A source behind the marker was covered by the marker's application as
    // long as the marker still carries the source's migrations: a migration
    // that was edited or deleted after the source was never applied as the
    // source expects it. Migrations added after the source are harmless.
    const changed = rawDiff(git, source, marker.sha, MIGRATION_PATHSPEC).filter(
      (entry) => entry.status !== 'A'
    );
    if (changed.length > 0)
      stop('MEET_RELEASE_MIGRATIONS_PENDING', {
        marker: marker.sha,
        pending: listed(changed),
      });
    return admitted('source-behind-marker');
  }
  const pending = rawDiff(git, marker.sha, source, MIGRATION_PATHSPEC);
  if (pending.length > 0)
    stop('MEET_RELEASE_MIGRATIONS_PENDING', {
      marker: marker.sha,
      pending: listed(pending),
    });
  return admitted('marker-is-ancestor');
}

/**
 * Runs EP-2 and EP-3 for a main release. `gates` is filled as each gate
 * passes so a later stop still reports the earlier receipts.
 */
export async function admitMainRelease({
  source,
  runId,
  git,
  readJson,
  gates,
  setPhase,
}) {
  setPhase('codeql');
  gates.codeql = await admitCodeql({ source, runId, git, readJson });
  setPhase('migrations');
  gates.migrations = await admitMigrations({ source, git, readJson });
  return gates;
}

// A gate fails only in its own phase; later gates were never reached.
const verdict = (gates, key, { guardCode, phase }) => {
  if (gates[key]) return 'PASS';
  return guardCode !== 'MEET_RELEASE_ADMITTED' && phase === key
    ? 'FAIL'
    : 'not reached';
};

export function summaryMarkdown({
  source,
  guardCode,
  phase,
  detail,
  gates = {},
}) {
  const outcome = { guardCode, phase };
  const failure = guardCode !== 'MEET_RELEASE_ADMITTED';
  const codeql = gates.codeql;
  const migrations = gates.migrations;
  const rows = [
    [
      'EP-4 source is on main',
      verdict(gates, 'ancestry', outcome),
      gates.ancestry
        ? `\`${gates.ancestry.source}\` is an ancestor of origin/main \`${gates.ancestry.originMain}\``
        : '',
    ],
    [
      'EP-2 CodeQL',
      verdict(gates, 'codeql', outcome),
      !codeql
        ? ''
        : codeql.mode === 'exact'
          ? `exact source, run ${codeql.run.id} attempt ${codeql.run.attempt}`
          : `ancestor \`${codeql.ancestor}\` (${codeql.distance} commits back), run ${codeql.run.id} attempt ${codeql.run.attempt}; ${codeql.changed.count === 0 ? 'the trees are identical' : `only non-executable files differ: ${codeql.changed.files.map((file) => `\`${file}\``).join(', ')}${codeql.changed.count > codeql.changed.files.length ? ` and ${codeql.changed.count - codeql.changed.files.length} more` : ''}`}`,
    ],
    [
      'EP-3 migrations confirmed in production',
      verdict(gates, 'migrations', outcome),
      !migrations
        ? ''
        : `production marker \`${migrations.marker.sha}\` (deployment ${migrations.marker.id}); ${migrations.relation === 'source-behind-marker' ? 'source is behind the marker' : 'no migration file differs between the marker and the source'}`,
    ],
  ];
  const lines = [
    '### Meet main release gates',
    '',
    `Source \`${SHA.test(source ?? '') ? source : printable(source ?? 'unknown')}\`.`,
    '',
    '| Gate | Result | Evidence |',
    '| --- | --- | --- |',
    ...rows.map(
      ([gate, result, evidence]) => `| ${gate} | ${result} | ${evidence} |`
    ),
    '',
    failure
      ? `Stopped: \`${guardCode}\` during \`${phase}\`. Do not approve the environment deployment.${detail ? `\n\n\`\`\`json\n${JSON.stringify(detail, null, 2)}\n\`\`\`` : ''}`
      : 'All main release gates passed. The reviewer approves only this run after reading the receipts above.',
    '',
  ];
  return lines.join('\n');
}

export function writeSummary(env, payload) {
  if (!env.GITHUB_STEP_SUMMARY) return;
  appendFileSync(env.GITHUB_STEP_SUMMARY, summaryMarkdown(payload));
}
