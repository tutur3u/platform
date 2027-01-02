// Run from trusted dispatch tooling. Callers keep the exclusive app claim
// across the final live read, publish and destination readback.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { requireMigrationTree } from './pinned-migrations.mjs';
import { testEvidence } from './queue-test-proof.mjs';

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
// Qualification requires live GitHub responses. The local gh wrapper caches
// relative workflow and job URLs. Use the canonical API URL for these GETs
// and refuse stale fallback diagnostics, including on a zero exit.
export function freshReleaseRead(args, run = spawnSync) {
  const [method, path] = args;
  check(
    args.length === 2 &&
      method === 'api' &&
      typeof path === 'string' &&
      path.startsWith('repos/' + repo + '/') &&
      !path.includes('../') &&
      !/[\\#\s]/u.test(path),
    'PIN_INPUT'
  );
  const result = run(
    'gh',
    ['api', 'https://api.github.com/' + path, '--hostname', 'github.com'],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 20000,
      maxBuffer: 16 * 1024 * 1024,
    }
  );
  check(
    result.status === 0 && !result.error && !result.stderr?.trim(),
    'PIN_GATE'
  );
  return JSON.parse(result.stdout);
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
  const [latest, next] = rows;
  check(
    !next ||
      next.run_number !== latest.run_number ||
      next.run_attempt !== latest.run_attempt,
    'PIN_GATE'
  );
  const own = read(
    'actions/runs/' +
      latest.id +
      '/attempts/' +
      latest.run_attempt +
      '/jobs?per_page=100'
  );
  const { run, payload: listing } = testEvidence(latest, own, read);
  check(run.status === 'completed' && run.conclusion === 'success', 'PIN_GATE');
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
    const executed = job?.steps?.filter((step) => step.name === steps[name]);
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
        executed?.length === 1 &&
        executed[0].status === 'completed' &&
        executed[0].conclusion === 'success',
      'PIN_GATE'
    );
  }
  return { runId: run.id, attempt: run.run_attempt };
}

export function requirePinnedSource({
  app,
  source,
  dispatch,
  gh = freshReleaseRead,
}) {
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
    requireMigrationTree({ app, source, gh })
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
  gh = freshReleaseRead,
  claim,
  live,
  artifact,
  digest,
  toolVersions,
  readCurrent,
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
  const claimId = claim.id;
  const versions = { ...toolVersions };
  return readProof(readCurrent, 'PIN_CLAIM', (current) => {
    check(
      current?.claim?.app === app &&
        current.claim.source === source &&
        current.claim.id === claimId,
      'PIN_CLAIM'
    );
    check(current.live === live, 'PIN_LIVE');
    return {
      ...receipt,
      liveBefore: live,
      digest,
      toolVersions: versions,
      claimId,
    };
  });
}

// Remote adapters can await provider reads. Synchronous readers retain their
// original return type. A missing or failed read can never yield a receipt.
function readProof(read, code, verify) {
  check(typeof read === 'function', code);
  const value = guarded(code, read);
  return value && typeof value.then === 'function'
    ? Promise.resolve(value).then(verify, () => check(false, code))
    : verify(value);
}

export function confirmPinnedRelease({
  receipt,
  live,
  readDestination,
  deploymentId,
}) {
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
  const snapshot = { ...receipt };
  check(token(snapshot.app), 'PIN_RECEIPT');
  return readProof(readDestination, 'PIN_RECEIPT', (observed) => {
    check(
      observed?.app === snapshot.app && observed.source === live,
      'PIN_RECEIPT'
    );
    if (deploymentId !== undefined) {
      check(
        token(deploymentId) && observed.deploymentId === deploymentId,
        'PIN_RECEIPT'
      );
    }
    if (deploymentId === undefined || observed.digest !== undefined)
      check(observed.digest === snapshot.digest, 'PIN_RECEIPT');
    return {
      ...snapshot,
      liveAfter: live,
      ...(deploymentId === undefined ? {} : { deploymentId }),
    };
  });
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
