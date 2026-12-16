import assert from 'node:assert/strict';
import test from 'node:test';
import { qualifyBeta } from './beta-release.mjs';
import { REPOSITORY, REQUIRED_WORKFLOWS } from './release-candidate-core.mjs';

const source = 'a'.repeat(40);
const other = 'b'.repeat(40);
const ok = { status: 'completed', conclusion: 'success' };
const step = (name) => ({ name, ...ok });
const checks = {
  'main-fast-checks.yaml': [step('Main Fast Checks')],
  'security-checks.yaml': [step('Secret scan')],
  'required-account-mfa-contract.yaml': [step('contract')],
  'cron-control-cloudflare.yaml': [step('validate')],
  'type-check.yaml': [
    { ...step('Type Check'), steps: [step('Run type check')] },
  ],
  'oxc-check.yaml': [step('Oxlint Lint Check'), step('Oxfmt Format Check')],
  'turbo-unit-tests.yaml': [
    {
      ...step('Root script tests (24)'),
      steps: [step('Run complete root script suite')],
    },
    ...[0, 1, 2, 3].map((n) => step(`Unit test shard (${n})`)),
    step('Unit Tests (24)'),
    step('Run tests and collect coverage'),
  ],
  'codeql.yml': [
    step('Resolve CodeQL scope'),
    {
      ...step('Analyze (actions)'),
      steps: [
        step('Perform CodeQL analysis'),
        step('Fail on new high or critical results'),
      ],
    },
  ],
};

function fixture() {
  const env = {
    GITHUB_REPOSITORY: REPOSITORY,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_SHA: source,
    EXPECTED_SHA: source,
  };
  const target = { ref: 'refs/heads/main', object: { sha: source } };
  const runs = REQUIRED_WORKFLOWS.map((file, index) => ({
    ...ok,
    id: index + 1,
    path: '.github/workflows/' + file,
    head_sha: source,
    head_branch: 'main',
    event: 'push',
    repository: { full_name: REPOSITORY },
    head_repository: { full_name: REPOSITORY },
    run_attempt: 1,
  }));
  const jobs = {};
  for (const [index, file] of REQUIRED_WORKFLOWS.entries()) {
    jobs[file] = structuredClone(checks[file]).map((job) => ({
      ...job,
      run_id: runs[index].id,
      head_sha: source,
      run_attempt: 1,
    }));
  }
  let compareResponse = null;
  const gh = ([method, path]) => {
    assert.equal(method, 'api');
    const base = 'repos/' + REPOSITORY;
    if (path === base + '/git/ref/heads/main') return target;
    if (path.startsWith(base + '/compare/')) {
      if (compareResponse) return compareResponse(path);
      return {
        status: 'diverged',
        ahead_by: 1,
        behind_by: 1,
        total_commits: 1,
        base_commit: { sha: source },
        merge_base_commit: { sha: '0'.repeat(40) },
        commits: [],
      };
    }
    if (
      path ===
      base + `/actions/runs?branch=main&head_sha=${source}&per_page=100&page=1`
    )
      return { total_count: runs.length, workflow_runs: runs };
    const id = /\/runs\/(\d+)\/attempts\/1\/jobs\?per_page=100$/u.exec(
      path
    )?.[1];
    assert.ok(id, 'Unexpected API request ' + path);
    const list = jobs[REQUIRED_WORKFLOWS[Number(id) - 1]];
    return { total_count: list.length, jobs: list };
  };
  return {
    env,
    head: source,
    gh,
    runs,
    target,
    jobs,
    setCompare(fn) {
      compareResponse = fn;
    },
  };
}

test('the same exact main and passing attempts survive an approval delay', () => {
  const data = fixture();
  const { digest } = qualifyBeta(data);
  assert.match(digest, /^[a-f0-9]{64}$/u);
  data.recheck = true;
  assert.throws(() => qualifyBeta(data), /attempts changed/);
  data.env.BETA_EVIDENCE = digest;
  assert.equal(qualifyBeta(data).digest, digest);
  data.runs[0].run_attempt++;
  assert.throws(() => qualifyBeta(data), /attempts changed/);
  data.runs[0].run_attempt--;
  data.target.object.sha = other;
  assert.throws(
    () => qualifyBeta(data),
    /not reachable from refs\/heads\/main/
  );
  data.setCompare(() => ({
    status: 'ahead',
    ahead_by: 1,
    behind_by: 0,
    total_commits: 1,
    base_commit: { sha: source },
    merge_base_commit: { sha: source },
    commits: [],
  }));
  assert.equal(qualifyBeta(data).digest, digest);
});

test('only an explicit dispatch pinned to current main can qualify', () => {
  for (const change of [
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_EVENT_NAME: 'schedule' },
    { GITHUB_REPOSITORY: 'someone/platform' },
    { GITHUB_SHA: other },
    ...[
      'refs/heads/production',
      'refs/heads/topic',
      'refs/heads/Main',
      'refs/tags/main',
      'refs/pull/123/merge',
    ].map((GITHUB_REF) => ({ GITHUB_REF })),
    ...[
      undefined,
      '',
      'main',
      source.slice(0, 7),
      source.toUpperCase(),
      source + '\n',
      other,
    ].map((EXPECTED_SHA) => ({ EXPECTED_SHA })),
  ]) {
    const data = fixture();
    Object.assign(data.env, change);
    assert.throws(() => qualifyBeta(data));
  }
  const data = fixture();
  assert.throws(() => qualifyBeta({ ...data, head: other }), /Checkout/);
  data.target.object.sha = other;
  assert.throws(
    () => qualifyBeta(data),
    /not reachable from refs\/heads\/main/
  );
});

test('missing, untrusted, skipped and superseded validation is never green', () => {
  for (const [index, file] of REQUIRED_WORKFLOWS.entries()) {
    for (const change of [
      { head_sha: other },
      { head_branch: 'production' },
      { head_repository: { full_name: 'fork/platform' } },
      { event: 'pull_request' },
      { status: 'in_progress' },
      { conclusion: 'neutral' },
      { conclusion: 'skipped' },
      { path: '.github/workflows/unrelated.yaml' },
    ]) {
      const data = fixture();
      Object.assign(data.runs[index], change);
      assert.throws(() => qualifyBeta(data), /Missing or unsuccessful/);
    }
    const missing = fixture();
    missing.runs.splice(index, 1);
    assert.throws(() => qualifyBeta(missing), /Missing or unsuccessful/);
    const newer = fixture();
    newer.runs.push({ ...newer.runs[index], id: 800, conclusion: 'failure' });
    assert.throws(() => qualifyBeta(newer), /Missing or unsuccessful/);
    for (const change of [
      { run_attempt: 2 },
      { run_id: 999 },
      { head_sha: other },
      { conclusion: 'skipped' },
    ]) {
      const data = fixture();
      Object.assign(data.jobs[file][0], change);
      assert.throws(() => qualifyBeta(data), file);
    }
  }
});

test('both CodeQL execution and the severity gate must pass on this attempt', () => {
  for (const index of [0, 1]) {
    const data = fixture();
    data.jobs['codeql.yml'][1].steps[index].conclusion = 'skipped';
    assert.throws(() => qualifyBeta(data), /CodeQL/);
  }
  const data = fixture();
  data.jobs['codeql.yml'].pop();
  assert.throws(() => qualifyBeta(data), /CodeQL/);
});

test('incomplete responses and changes during evidence collection fail closed', () => {
  for (const failure of ['inventory', 'attempt', 'tip', 'rerun']) {
    const data = fixture();
    let inventories = 0;
    const gh = (args) => {
      const response = data.gh(args);
      if (response.workflow_runs) {
        inventories++;
        if (failure === 'inventory') response.total_count++;
        if (failure === 'rerun' && inventories === 2)
          data.runs[0].run_attempt++;
      }
      if (response.jobs && failure === 'attempt') response.total_count++;
      if (response.jobs && failure === 'tip') data.target.object.sha = other;
      return response;
    };
    assert.throws(() => qualifyBeta({ ...data, gh }));
  }
});

test('a manually dispatched CodeQL scan must cover every language', () => {
  const data = fixture();
  data.runs[REQUIRED_WORKFLOWS.indexOf('codeql.yml')].event =
    'workflow_dispatch';
  const jobs = data.jobs['codeql.yml'];
  for (const language of ['javascript-typescript', 'python']) {
    assert.throws(() => qualifyBeta(data), /CodeQL/);
    jobs.push({ ...jobs[1], name: 'Analyze (' + language + ')' });
  }
  assert.doesNotThrow(() => qualifyBeta(data));
});

test('manual security evidence includes the successful findings register', () => {
  const data = fixture();
  const file = 'security-checks.yaml';
  data.runs[REQUIRED_WORKFLOWS.indexOf(file)].event = 'workflow_dispatch';
  assert.throws(() => qualifyBeta(data), /Findings register/);
  const register = { ...data.jobs[file][0], name: 'Findings register' };
  data.jobs[file].push(register);
  assert.doesNotThrow(() => qualifyBeta(data));
  register.conclusion = 'skipped';
  assert.throws(() => qualifyBeta(data), /Findings register/);
});
