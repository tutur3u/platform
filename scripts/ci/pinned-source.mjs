// Run from trusted dispatch tooling. Callers keep the exclusive app claim
// across the final live read, publish and destination readback.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { requireMigrationTree } from './pinned-migrations.mjs';

const repo = 'tutur3u/platform';
const sha = /^[a-f0-9]{40}$/u;
const gates = [
  'security-checks.yaml',
  'type-check.yaml',
  'oxc-check.yaml',
  'turbo-unit-tests.yaml',
];
const validSha = (value) => typeof value === 'string' && sha.test(value);
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const token = (value) =>
  typeof value === 'string' &&
  /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,199}$/u.test(value);

function check(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { code });
}
function guarded(code, run) {
  try {
    return run();
  } catch {
    check(false, code);
  }
}
function cli(args) {
  return JSON.parse(
    execFileSync('gh', [...args, '--hostname', 'github.com'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 20000,
      maxBuffer: 16 * 1024 * 1024,
    })
  );
}

// The GitHub list may interleave second parents. Follow parent zero only.
// Pin each page to a commit so that a concurrent push cannot reorder it.
function history(source, dispatch, read) {
  const ref = read('git/ref/heads/main');
  check(
    ref.ref === 'refs/heads/main' && ref.object.type === 'commit',
    'PIN_HISTORY'
  );
  const mainHead = ref.object.sha;
  check(validSha(mainHead), 'PIN_HISTORY');
  let current = mainHead;
  let dispatched = false;
  let rows = new Map();
  for (let i = 0; i < 256; i++) {
    if (!rows.has(current)) {
      const batch = read('commits?sha=' + current + '&per_page=100');
      check(Array.isArray(batch) && batch[0]?.sha === current, 'PIN_HISTORY');
      rows = new Map(batch.map((row) => [row.sha, row]));
    }
    const row = rows.get(current);
    if (current === dispatch) dispatched = true;
    if (current === source) {
      check(dispatched, 'PIN_HISTORY');
      return { mainHead, date: row.commit.committer.date };
    }
    current = row.parents[0]?.sha;
    check(validSha(current), 'PIN_HISTORY');
  }
  check(false, 'PIN_HISTORY');
}

function evidence(file, source, read) {
  const page = read(
    'actions/workflows/' +
      file +
      '/runs?event=push&branch=main&head_sha=' +
      source +
      '&per_page=100'
  );
  const rows = page.workflow_runs;
  check(
    Array.isArray(rows) &&
      rows.length > 0 &&
      rows.length === page.total_count &&
      rows.length < 100,
    'PIN_GATE'
  );
  for (const run of rows) {
    check(
      run.repository?.full_name === repo &&
        run.head_repository?.full_name === repo &&
        run.head_sha === source &&
        run.event === 'push' &&
        run.head_branch === 'main' &&
        run.path === '.github/workflows/' + file &&
        positive(run.id) &&
        positive(run.run_number) &&
        positive(run.run_attempt),
      'PIN_GATE'
    );
  }
  rows.sort(
    (a, b) => b.run_number - a.run_number || b.run_attempt - a.run_attempt
  );
  const [run, next] = rows;
  check(
    run.status === 'completed' &&
      run.conclusion === 'success' &&
      (!next ||
        next.run_number !== run.run_number ||
        next.run_attempt !== run.run_attempt),
    'PIN_GATE'
  );
  const listing = read(
    'actions/runs/' +
      run.id +
      '/attempts/' +
      run.run_attempt +
      '/jobs?per_page=100'
  );
  const jobs = listing.jobs;
  check(
    Array.isArray(jobs) &&
      jobs.length === listing.total_count &&
      jobs.length < 100,
    'PIN_GATE'
  );
  const required = {
    'security-checks.yaml': ['Secret scan'],
    'type-check.yaml': ['Type Check'],
    'oxc-check.yaml': ['Oxfmt Format Check', 'Oxlint Lint Check'],
    'turbo-unit-tests.yaml': ['Root script tests (24)', 'Unit Tests (24)'],
  };
  const steps = {
    'Secret scan': 'Scan for secrets',
    'Type Check': 'Run type check',
    'Oxfmt Format Check': 'Check Oxc formatting',
    'Oxlint Lint Check': 'Check Oxc linting',
    'Root script tests (24)': 'Require all root script shards from one plan',
    'Unit Tests (24)': 'Require every unit-test shard',
  };
  for (const name of required[file]) {
    const matches = jobs.filter((job) => job.name === name);
    // Main and untrusted Types jobs share a name. Exactly one executes.
    const [job] = matches.filter((j) => j.conclusion !== 'skipped');
    check(
      matches.length === (name === 'Type Check' ? 2 : 1) &&
        matches.every(
          (j) =>
            j === job ||
            (j.status === 'completed' &&
              j.conclusion === 'skipped' &&
              j.steps.length === 0)
        ) &&
        job !== undefined &&
        job.run_id === run.id &&
        job.head_sha === source &&
        job.run_attempt === run.run_attempt &&
        job.status === 'completed' &&
        job.conclusion === 'success' &&
        job.steps?.some(
          (step) => step.conclusion === 'success' && step.name === steps[name]
        ),
      'PIN_GATE'
    );
  }
  return { runId: run.id, attempt: run.run_attempt };
}

export function requirePinnedSource({ app, source, dispatch, gh = cli }) {
  check(token(app) && validSha(source) && validSha(dispatch), 'PIN_INPUT');
  const read = (path) => gh(['api', 'repos/' + repo + '/' + path]);
  const { mainHead, date } = guarded('PIN_HISTORY', () =>
    history(source, dispatch, read)
  );
  const age = Date.now() - Date.parse(date);
  check(age >= 0 && age <= 7 * 86400000, 'PIN_AGE');
  const results = guarded('PIN_GATE', () =>
    Object.fromEntries(
      gates.map((file) => [file, evidence(file, source, read)])
    )
  );
  check(
    new Set(Object.values(results).map((g) => g.runId)).size === 4,
    'PIN_GATE'
  );
  const migrationTree = guarded('PIN_DB', () =>
    requireMigrationTree({ source, gh })
  );
  check(validSha(migrationTree), 'PIN_DB');
  return {
    ok: true,
    app,
    source,
    dispatch,
    mainHead,
    gates: results,
    migrationTree,
  };
}

// The publisher authenticates the lease and digest from its existing trusted
// control plane. An arbitrary input object is never a substitute for that read.
export function requirePinnedPublish({
  app,
  source,
  dispatch,
  gh = cli,
  claim,
  live,
  artifact,
  digest,
  toolVersions,
}) {
  check(
    claim?.app === app && claim?.source === source && token(claim?.id),
    'PIN_CLAIM'
  );
  check(
    Buffer.isBuffer(artifact) &&
      artifact.length > 0 &&
      createHash('sha256').update(artifact).digest('hex') === digest,
    'PIN_HASH'
  );
  check(
    toolVersions &&
      Object.getPrototypeOf(toolVersions) === Object.prototype &&
      Object.keys(toolVersions).length > 0 &&
      Object.entries(toolVersions).every(([k, v]) => token(k) && token(v)),
    'PIN_TOOL'
  );
  check(validSha(live) && live !== source, 'PIN_LIVE');
  const receipt = requirePinnedSource({ app, source, dispatch, gh });
  const relation = guarded('PIN_LIVE', () =>
    gh([
      'api',
      'repos/' + repo + '/compare/' + live + '...' + source + '?per_page=1',
    ])
  );
  check(
    relation?.status === 'ahead' &&
      relation.base_commit?.sha === live &&
      relation.merge_base_commit?.sha === live &&
      positive(relation.ahead_by) &&
      relation.behind_by === 0,
    'PIN_LIVE'
  );
  return {
    ...receipt,
    liveBefore: live,
    digest,
    toolVersions: { ...toolVersions },
    claimId: claim.id,
  };
}

export function confirmPinnedRelease({ receipt, live }) {
  check(
    receipt?.ok === true &&
      validSha(live) &&
      live === receipt.source &&
      validSha(receipt.liveBefore) &&
      live !== receipt.liveBefore &&
      token(receipt.claimId) &&
      /^[a-f0-9]{64}$/u.test(receipt.digest),
    'PIN_RECEIPT'
  );
  return { ...receipt, liveAfter: live };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const args = process.argv.slice(2);
    const input = {};
    check(args.length === 6, 'PIN_INPUT');
    for (let i = 0; i < args.length; i += 2) {
      check(['--app', '--source', '--dispatch'].includes(args[i]), 'PIN_INPUT');
      input[args[i].slice(2)] = args[i + 1];
    }
    console.log(JSON.stringify(requirePinnedSource(input)));
  } catch (error) {
    console.log(JSON.stringify({ ok: false, code: error.code ?? 'PIN_INPUT' }));
    process.exitCode = 1;
  }
}
