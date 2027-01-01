const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const workflow = readWorkflow('main-queue-audit.yaml', { raw: true });
const [step] = workflow.jobs.audit.steps;
const script = new vm.Script('(async () => {' + step.with.script + '})()');
const before = 'a'.repeat(40);
const first = 'b'.repeat(40);
const after = 'c'.repeat(40);
const head = 'd'.repeat(40);
const tree = 'e'.repeat(40);
const full_name = 'tutur3u/platform';
const repository = { id: 42, full_name };
const ref = 'refs/heads/main';
const success = { status: 'completed', conclusion: 'success' };

test('audit runs only inline on a hosted main push with read permissions', () => {
  assert.deepEqual(workflow.on, { push: { branches: ['main'] } });
  assert.deepEqual(workflow.permissions, {
    actions: 'read',
    checks: 'read',
    contents: 'read',
    'pull-requests': 'read',
  });
  assert.deepEqual(Object.keys(workflow.jobs), ['audit']);
  assert.equal(workflow.jobs.audit['runs-on'], 'ubuntu-latest');
  assert.equal(workflow.jobs.audit.steps.length, 1);
  assert.match(step.uses, /^actions\/github-script@[a-f0-9]{40}$/);
  const { concurrency, ...definition } = workflow;
  assert.deepEqual(concurrency, {
    group:
      'main-queue-audit-${{ github.event_name }}-${{ github.sha }}-${{ github.run_id }}-${{ github.run_attempt }}',
    'cancel-in-progress': false,
  });
  assert.doesNotMatch(
    // These literal alternatives identify protected files in the path policy.
    JSON.stringify(definition)
      .replace('workspace-secrets)', '')
      .replace('|secrets?|', '')
      .replace('|checkouts?|', ''),
    /\$\{\{|checkout|artifact|secrets/
  );
});

function fixture(clock = {}) {
  const payload = {
    before,
    after,
    ref,
    repository,
    created: false,
    deleted: false,
    forced: false,
    commits: [{ id: first }, { id: after }],
    sender: { id: 118344674, type: 'Bot', login: 'github-merge-queue[bot]' },
  };
  const prs = [first, after].map((id, i) => ({
    number: i + 1,
    base: { repo: repository, ref: 'main' },
    head: { sha: String(i + 1).repeat(40) },
    merge_commit_sha: id,
    created_at: '2026-01-01T00:00:00Z',
    merged_at: '2026-01-03T00:00:00Z',
  }));
  const runs = ['turbo-unit-tests.yaml', 'type-check.yaml'].map((file, i) => ({
    ...success,
    id: i + 1,
    check_suite_id: i + 10,
    run_attempt: 1,
    created_at: '2026-01-01T01:00:00Z',
    event: 'merge_group',
    path: '.github/workflows/' + file,
    repository,
    head_repository: repository,
    head_sha: head,
    head_branch: 'gh-readonly-queue/main/pr-2-' + before,
    pull_requests: [],
  }));
  const checks = ['Test', 'Types'].map((label, i) => ({
    ...success,
    id: i + 20,
    name: 'Queue verdict: ' + label,
    app: { id: 15368 },
    head_sha: head,
    check_suite: { id: i + 10 },
    completed_at: '2026-01-02T00:00:00Z',
  }));
  const jobs = checks.map((check, i) => ({
    ...success,
    name: check.name,
    run_id: i + 1,
    head_sha: head,
    check_run_url:
      'https://api.github.com/repos/' + full_name + '/check-runs/' + check.id,
  }));
  const commits = new Map(
    [
      [first, before],
      [after, first],
      [head, first],
    ].map(([sha, parent]) => [
      sha,
      {
        sha,
        message: sha === first ? 'first (#1)' : 'last (#2)',
        parents: [{ sha: parent }],
        tree: { sha: sha === first ? first : tree },
      },
    ])
  );
  const page = (field, rows) => ({
    data: { total_count: rows.length, [field]: rows },
  });
  const rest = {
    git: { getCommit: ({ commit_sha }) => ({ data: commits.get(commit_sha) }) },
    repos: {
      listPullRequestsAssociatedWithCommit: ({ commit_sha }) => ({
        data: prs.filter((p) => p.merge_commit_sha === commit_sha),
      }),
      getContent: () => ({ data: { type: 'file', sha: before } }),
    },
    actions: {
      listWorkflowRuns: ({ workflow_id, branch, event }) =>
        page(
          'workflow_runs',
          runs.filter(
            (r) =>
              r.path.endsWith('/' + workflow_id) &&
              (event !== 'merge_group' || r.head_branch === branch)
          )
        ),
      listJobsForWorkflowRunAttempt: ({ run_id }) =>
        page('jobs', [jobs[run_id - 1]]),
    },
    checks: {
      listForSuite: ({ check_suite_id }) =>
        page(
          'check_runs',
          checks.filter((c) => c.check_suite.id === check_suite_id)
        ),
    },
  };
  return {
    payload,
    runs,
    checks,
    jobs,
    commits,
    rest,
    audit: () =>
      script.runInNewContext({
        ...clock,
        context: {
          payload,
          sha: after,
          runId: 100,
          repo: { owner: 'tutur3u', repo: 'platform' },
        },
        github: { rest },
        core: { info() {} },
      }),
  };
}

test('grouped squash uses the final tree despite distinct commit IDs', async () => {
  await fixture().audit();
});

// The landed attempt keeps runs 1 and 2. The other attempt has the same branch
// and tree on another commit, and no jobs, so choosing it cannot pass.
function queuedTwice(other = {}, order = 'push') {
  const f = fixture();
  const attempt = f.runs.map((run) => ({
    ...run,
    id: run.id + 2,
    check_suite_id: run.check_suite_id + 2,
    ...other,
  }));
  for (const row of [...f.runs, ...f.checks, ...f.jobs]) row.head_sha = after;
  f.runs[order](...attempt);
  return f;
}

for (const order of ['push', 'unshift']) {
  for (const [reason, other] of [
    ['also green', {}],
    ['red', { conclusion: 'failure' }],
    ['cancelled', { conclusion: 'cancelled' }],
    ['unfinished', { status: 'in_progress', conclusion: null }],
  ]) {
    test(
      'queued twice: the landed attempt counts, other one ' +
        reason +
        ' (' +
        order +
        ')',
      async () => {
        await queuedTwice(other, order).audit();
      }
    );
  }
}

test('queued twice with different trees uses the landed attempt', async () => {
  const f = queuedTwice();
  f.commits.get(head).tree.sha = before;
  await f.audit();
});

for (const [reason, change, diagnostic] of [
  [
    'red landed attempt',
    (f) => Object.assign(f.runs[0], { conclusion: 'failure' }),
    /Unsuccessful queue run/,
  ],
  [
    'rerun of the landed attempt',
    (f) => Object.assign(f.runs[0], { run_attempt: 2 }),
    /Invalid queue run/,
  ],
  [
    'foreign run on the landed commit',
    (f) =>
      Object.assign(f.runs[0], {
        head_repository: { id: 9, full_name: 'other/platform' },
      }),
    /Invalid queue run/,
  ],
  [
    'landed attempt without its Types run',
    (f) => f.runs.splice(1, 1),
    /Different queue candidates/,
  ],
  [
    'two runs on the landed commit',
    (f) => f.runs.push({ ...f.runs[0], id: 45 }),
    /ambiguous queue run/,
  ],
  [
    'no attempt on the landed commit',
    (f) => {
      const other = 'f'.repeat(40);
      f.commits.set(other, { ...f.commits.get(head), sha: other });
      for (const run of f.runs.slice(0, 2)) run.head_sha = other;
    },
    /ambiguous queue run/,
  ],
]) {
  test('queued twice, other attempt green: rejects ' + reason, async () => {
    const f = queuedTwice();
    change(f);
    await assert.rejects(f.audit(), diagnostic);
  });
}

function directLanding() {
  const f = fixture();
  const branch = 'land/' + before + '-' + after;
  const writer = { id: 81307469, type: 'User', login: 'vhpx' };
  f.payload.sender = { ...writer };
  f.payload.repository = {
    ...repository,
    pushed_at: Date.parse('2026-01-03T00:00:00Z') / 1000,
  };
  f.rest.repos.compareCommitsWithBasehead = ({ basehead }) => {
    const [base, id] = basehead.split('...');
    assert.equal(f.commits.get(id).parents[0].sha, base);
    return {
      data: {
        status: 'ahead',
        ahead_by: 1,
        behind_by: 0,
        base_commit: { sha: base },
        merge_base_commit: { sha: base },
        total_commits: 1,
        commits: [{ sha: id }],
        files: [{ filename: 'apps/web/home.tsx', status: 'modified' }],
      },
    };
  };
  const auditRun = {
    id: 100,
    repository,
    event: 'push',
    head_branch: 'main',
    head_sha: after,
    path: '.github/workflows/main-queue-audit.yaml',
    created_at: '2026-01-03T00:00:05Z',
  };
  f.rest.actions.getWorkflowRun = ({ run_id }) => {
    assert.equal(run_id, auditRun.id);
    return { data: auditRun };
  };
  const list = f.rest.actions.listWorkflowRuns;
  f.rest.actions.listWorkflowRuns = (params) => {
    assert.equal(params.branch, branch);
    assert.equal(params.event, 'push');
    assert.equal(params.head_sha, after);
    return list(params);
  };
  f.rest.repos.listPullRequestsAssociatedWithCommit = () =>
    assert.fail('Direct landings must stand on their own evidence');
  for (const [i, run] of f.runs.entries()) {
    Object.assign(run, {
      actor: { ...writer },
      event: 'push',
      head_branch: branch,
      head_sha: after,
      updated_at: '2026-01-02T00:00:03Z',
    });
    f.checks[i].head_sha = after;
    f.jobs[i].head_sha = after;
    f.jobs[i].completed_at = f.checks[i].completed_at;
  }
  return { ...f, auditRun };
}

test('audit and local writer gate identical paths', () => {
  const guard = readFileSync(
    resolve(__dirname, '../../packages/sdk/src/cli/git-guard-landing.mjs'),
    'utf8'
  );
  const policy = /const gated =\s*(\/[^;]+\/iu);/u;
  const source = guard.match(policy)?.[1];
  assert.ok(source);
  assert.equal(step.with.script.match(policy)?.[1], source);
});

for (const [reason, override] of [
  ['missing file list', { files: undefined }],
  ['empty commit', { files: [] }],
  ['truncation flag', { truncated: true }],
  ['wrong count', { total_commits: 2 }],
  ['wrong base', { base_commit: { sha: head } }],
  ['wrong head', { commits: [{ sha: head }] }],
  ['missing commit', { commits: [] }],
  ['divergent range', { status: 'diverged' }],
  ['file cap', { files: Array(300).fill({ filename: 'a', status: 'added' }) }],
]) {
  test('direct landing rejects comparison with ' + reason, async () => {
    const f = directLanding();
    const compare = f.rest.repos.compareCommitsWithBasehead;
    f.rest.repos.compareCommitsWithBasehead = (params) => ({
      data: { ...compare(params).data, ...override },
    });
    await assert.rejects(f.audit(), /Incomplete landing comparison/);
  });
}

for (const file of [
  { filename: 'scripts/ci/plan.js', status: 'added' },
  { filename: '.github/actions/ci/action.yml', status: 'modified' },
  { filename: 'package.json', status: 'removed' },
  { filename: 'bun.lock', status: 'modified' },
  { filename: 'apps/web/auth/login.tsx', status: 'added' },
  { filename: 'docs/note.md', status: 'renamed', previous_filename: 'a.sql' },
  { filename: 'docs/note.md', status: 'renamed' },
  { status: 'removed' },
]) {
  test(
    'direct landing checks intermediate paths ' + JSON.stringify(file),
    async () => {
      const f = directLanding();
      const compare = f.rest.repos.compareCommitsWithBasehead;
      f.rest.repos.compareCommitsWithBasehead = (params) => {
        const result = compare(params);
        if (params.basehead === before + '...' + first)
          result.data.files = [file];
        return result;
      };
      await assert.rejects(f.audit(), /Gated or missing landing path/);
    }
  );
}

test('accepts a linear batch with both prior verdicts on the exact head', async () => {
  const f = directLanding();
  await f.audit();
  f.payload.repository.pushed_at = '2026-01-03T00:00:00Z';
  f.payload.commits.shift();
  f.commits.get(after).parents = [{ sha: before }];
  await f.audit();
});

for (const file of [
  'turbo-unit-tests.yaml',
  'type-check.yaml',
  'ci-plan.yaml',
  'main-queue-audit.yaml',
]) {
  test('direct landing rejects a changed ' + file, async () => {
    const f = directLanding();
    f.rest.repos.getContent = ({ path, ref }) => ({
      data: {
        type: 'file',
        sha:
          path === '.github/workflows/' + file && ref === after
            ? after
            : before,
      },
    });
    await assert.rejects(f.audit(), /Workflow changed/);
  });
}

for (const [reason, change, diagnostic] of [
  ['no evidence', (f) => f.runs.splice(0), /ambiguous landing run for turbo/],
  ['no Types', (f) => f.runs.pop(), /ambiguous landing run for type-check/],
  ['no Test verdict', (f) => f.checks.shift(), /duplicate Queue verdict: Test/],
  ['no Types verdict', (f) => f.checks.pop(), /duplicate Queue verdict: Types/],
  ['duplicate run', (f) => f.runs.push(f.runs[0]), /ambiguous landing/],
  ['truncated batch', (f) => f.payload.commits.shift(), /Broken push/],
  [
    'oversized batch',
    (f) => f.payload.commits.unshift(...Array(9).fill({ id: first })),
    /oversized/,
  ],
  [
    'merge commit',
    (f) => f.commits.get(after).parents.push({ sha: before }),
    /Expected squash history/,
  ],
  [
    'force push',
    (f) => Object.assign(f.payload, { forced: true }),
    /Unsupported push/,
  ],
  [
    'different sender with the same name',
    (f) => Object.assign(f.payload.sender, { id: 7 }),
    /Queue sender/,
  ],
  [
    'different main audit head',
    (f) => Object.assign(f.auditRun, { head_sha: first }),
    /Invalid main audit/,
  ],
  [
    'missing push time',
    (f) => Object.assign(f.payload.repository, { pushed_at: null }),
    /Missing main push time/,
  ],
  [
    'run completed after the main push',
    (f) => Object.assign(f.runs[0], { updated_at: '2026-01-03T00:00:02Z' }),
    /Unproven landing run/,
  ],
  [
    'completion after original audit creation',
    (f) => Object.assign(f.auditRun, { created_at: '2026-01-01T00:00:00Z' }),
    /Unproven landing run/,
  ],
  [
    'skipped verdict in a green workflow',
    (f) => Object.assign(f.checks[1], { conclusion: 'skipped' }),
    /Unproven Queue/,
  ],
  [
    'wrong job link',
    (f) => Object.assign(f.jobs[0], { check_run_url: f.jobs[1].check_run_url }),
    /Unproven Queue/,
  ],
  [
    'late verdict',
    (f) => Object.assign(f.checks[1], { completed_at: '2026-01-04T00:00:00Z' }),
    /Unproven Queue/,
  ],
  [
    'incomplete job',
    (f) => Object.assign(f.jobs[0], { status: 'in_progress' }),
    /Invalid landing job time/,
  ],
  [
    'shared suite',
    (f) =>
      Object.assign(f.runs[0], { check_suite_id: f.runs[1].check_suite_id }),
    /Duplicate landing/,
  ],
]) {
  test('direct landing rejects ' + reason, async () => {
    const f = directLanding();
    change(f);
    await assert.rejects(f.audit(), diagnostic);
  });
}

for (const change of [
  { actor: { id: 81307469, type: 'User', login: 'another' } },
  { head_repository: { ...repository, id: 99 } },
  { event: 'pull_request' },
  { head_branch: 'main' },
  { head_branch: 'land/' + first + '-' + after },
  { head_sha: head },
  { run_attempt: 2 },
  { status: 'in_progress' },
  { conclusion: 'failure' },
]) {
  test(
    'direct landing rejects mismatched ' +
      Object.keys(change)[0] +
      ' ' +
      JSON.stringify(change),
    async () => {
      const f = directLanding();
      Object.assign(f.runs[0], change);
      await assert.rejects(f.audit(), /Unproven landing run/);
    }
  );
}

function separateGroups(clock) {
  const f = fixture(clock);
  for (let i = 0; i < 2; i++) {
    const run = f.runs[i];
    run.head_branch = 'gh-readonly-queue/main/pr-2-' + first;
    f.runs.push({
      ...run,
      id: run.id + 2,
      head_sha: first,
      head_branch: 'gh-readonly-queue/main/pr-1-' + before,
      check_suite_id: run.check_suite_id + 2,
    });
    const check = f.checks[i];
    f.checks.push({
      ...check,
      id: check.id + 2,
      head_sha: first,
      check_suite: { id: check.check_suite.id + 2 },
    });
    f.jobs.push({
      ...f.jobs[i],
      run_id: run.id + 2,
      head_sha: first,
      check_run_url:
        'https://api.github.com/repos/' +
        full_name +
        '/check-runs/' +
        (check.id + 2),
    });
  }
  return f;
}

test('one push can land two independently verified queue groups', async () => {
  const f = separateGroups();
  f.checks.push({
    ...f.checks[1],
    id: 99,
    check_suite: { id: 98 },
    conclusion: 'skipped',
  });
  await f.audit();
});

test('a passing last group cannot cover missing earlier proof', async () => {
  const f = separateGroups();
  f.runs.pop();
  await assert.rejects(f.audit(), /ambiguous queue run for type-check/);
});

test('another suite cannot supply a missing queue verdict', async () => {
  const f = fixture();
  f.checks[1].check_suite.id = 98;
  await assert.rejects(f.audit(), /duplicate Queue verdict: Types/);
});

test('matching final tree cannot hide a changed intermediate squash', async () => {
  const f = fixture();
  const other = 'f'.repeat(40);
  f.commits.set(other, {
    ...f.commits.get(first),
    sha: other,
    tree: { sha: tree },
  });
  f.commits.get(head).parents[0].sha = other;
  await assert.rejects(f.audit(), /Landed tree differs/);
});

for (const [reason, change, diagnostic] of [
  [
    'direct merge',
    (f) => {
      f.payload.sender.type = 'User';
    },
    /Queue sender/,
  ],
  ['truncated push', (f) => f.payload.commits.shift(), /Broken push/],
  [
    'wrong base',
    (f) => {
      f.runs[0].head_branch += 'x';
    },
    /ambiguous queue/,
  ],
  [
    'ambiguous candidate',
    (f) => f.runs.push({ ...f.runs[0], id: 45 }),
    /ambiguous queue/,
  ],
  [
    'wrong parent',
    (f) => {
      f.commits.get(first).parents[0].sha = after;
    },
    /Broken push/,
  ],
  [
    'unrelated queue base',
    (f) => {
      const unrelated = 'f'.repeat(40);
      f.commits.set(unrelated, {
        ...f.commits.get(first),
        sha: unrelated,
        parents: [{ sha: after }],
      });
      f.commits.get(head).parents[0].sha = unrelated;
    },
    /Wrong queue base/,
  ],
  [
    'wrong squash hint',
    (f) => {
      f.commits.get(head).message = 'other (#8)';
    },
    /squash title/,
  ],
  [
    'PR run',
    (f) => {
      f.runs[0].event = 'pull_request';
    },
    /Invalid queue/,
  ],
  [
    'split heads',
    (f) => {
      f.runs[1].head_sha = after;
    },
    /Different queue/,
  ],
  ['missing check', (f) => f.checks.pop(), /duplicate Queue/],
  ['duplicate check', (f) => f.checks.push(f.checks[0]), /duplicate Queue/],
  [
    'wrong app',
    (f) => {
      f.checks[1].app.id++;
    },
    /Unproven/,
  ],
  [
    'wrong run',
    (f) => {
      f.jobs[0].run_id++;
    },
    /Unproven/,
  ],
  [
    'failed verdict',
    (f) => {
      f.checks[1].conclusion = 'failure';
    },
    /Unproven/,
  ],
  [
    'partial page',
    (f) => {
      f.rest.checks.listForSuite = () => ({
        data: { total_count: 101, check_runs: f.checks },
      });
    },
    /Incomplete/,
  ],
  [
    'different tree',
    (f) => {
      f.commits.get(after).tree.sha = first;
    },
    /ambiguous queue/,
  ],
]) {
  test('rejects ' + reason, async () => {
    const f = fixture();
    change(f);
    await assert.rejects(f.audit(), diagnostic);
  });
}

function finishingRun(states, make = fixture) {
  let now = 0;
  const delays = [];
  let expire;
  let watchdog = false;
  const f = make({
    // Refreshes arm a watchdog after creating a controller. Polls just sleep.
    AbortController: class extends AbortController {
      constructor() {
        super();
        watchdog = true;
      }
    },
    clearTimeout() {
      expire = undefined;
    },
    Date: class extends Date {
      static now() {
        return now;
      }
    },
    setTimeout(resolve, ms) {
      if (watchdog) {
        watchdog = false;
        expire = () => {
          now += ms;
          resolve();
        };
        return;
      }
      delays.push(ms);
      now += ms;
      resolve();
    },
  });
  const original = { ...f.runs[0] };
  Object.assign(f.runs[0], { status: 'queued', conclusion: null });
  f.rest.actions.getWorkflowRun = ({ run_id }) => {
    if (run_id !== original.id) return { data: f.runs[run_id - 1] };
    return {
      data: {
        ...original,
        ...(states.length ? states.shift() : original),
      },
    };
  };
  return { ...f, delays, expire: () => expire() };
}

test('waits for a late successful first attempt', async () => {
  const f = finishingRun([
    { status: 'in_progress', conclusion: null },
    success,
  ]);
  await f.audit();
  assert.deepEqual(f.delays, [20000, 20000]);
});
test('late failure is terminal even if a later response would be green', async () => {
  const f = finishingRun([{ conclusion: 'failure' }, success]);
  await assert.rejects(f.audit(), /Unsuccessful queue run/);
  assert.deepEqual(f.delays, [20000]);
});
test('a completed failure never waits for a pending sibling', async () => {
  const f = finishingRun([]);
  f.runs[1].conclusion = 'failure';
  await assert.rejects(f.audit(), /Unsuccessful queue run/);
  assert.deepEqual(f.delays, []);
});
test('allows prompt completion and revalidation at 580 seconds', async () => {
  const f = finishingRun([
    ...Array(28).fill({ status: 'in_progress', conclusion: null }),
    success,
  ]);
  await f.audit();
  assert.deepEqual(f.delays, Array(29).fill(20000));
});
test('never finishing fails at the shared ten minute deadline', async () => {
  const f = finishingRun(
    Array(30).fill({ status: 'in_progress', conclusion: null })
  );
  await assert.rejects(f.audit(), /Queue completion timed out/);
  assert.deepEqual(f.delays, Array(30).fill(20000));
  assert.ok(workflow.jobs.audit['timeout-minutes'] > 10);
});
test('a new attempt or another suite cannot replace the selected run', async () => {
  for (const change of [
    { run_attempt: 2 },
    { id: 42 },
    { check_suite_id: 42 },
    { head_sha: after },
    { head_branch: 'another' },
    { event: 'push' },
    { path: 'wrong' },
  ]) {
    const f = finishingRun([change]);
    await assert.rejects(f.audit(), /Invalid queue run identity/);
    assert.deepEqual(f.delays, [20000]);
  }
});

test('a stalled refresh is aborted at the shared deadline', async () => {
  const f = finishingRun([]);
  let signal;
  f.rest.actions.getWorkflowRun = ({ request }) => {
    signal = request.signal;
    f.expire();
    return new Promise(() => {});
  };
  await assert.rejects(f.audit(), /Queue completion timed out/);
  assert.equal(signal.aborted, true);
});
test('an initially green sibling must still be on its first attempt', async () => {
  const f = finishingRun([success]);
  const get = f.rest.actions.getWorkflowRun;
  f.rest.actions.getWorkflowRun = (args) =>
    args.run_id === 2 ? { data: { ...f.runs[1], run_attempt: 2 } } : get(args);
  await assert.rejects(f.audit(), /Invalid queue run identity/);
});
test('recheck an early finisher after waiting for a second group', async () => {
  const f = finishingRun([success, { run_attempt: 2 }], separateGroups);
  const get = f.rest.actions.getWorkflowRun;
  const other = { ...f.runs[2] };
  Object.assign(f.runs[2], { status: 'in_progress', conclusion: null });
  let count = 0;
  f.rest.actions.getWorkflowRun = (args) =>
    args.run_id === 3 ? { data: ++count === 1 ? f.runs[2] : other } : get(args);
  await assert.rejects(f.audit(), /Invalid queue run identity/);
  assert.deepEqual(f.delays, [20000, 20000]);
});

function pagedQueue(count, mutate = () => {}) {
  const f = fixture();
  const list = f.rest.actions.listWorkflowRuns;
  const miss = '9'.repeat(40);
  f.commits.set(miss, { sha: miss, tree: { sha: before } });
  let calls = 0;
  f.rest.actions.listWorkflowRuns = (params) => {
    const { branch, page, per_page, workflow_id } = params;
    assert.equal(params.event, 'merge_group');
    assert.equal(per_page, 100);
    assert.ok(
      [before, first].some(
        (base) => branch === 'gh-readonly-queue/main/pr-2-' + base
      )
    );
    if (
      branch !== f.runs[0].head_branch ||
      workflow_id !== 'turbo-unit-tests.yaml'
    )
      return list(params);
    const offset = (page - 1) * per_page;
    const rows = Array.from(
      { length: Math.min(per_page, count - offset) },
      (_, i) =>
        offset + i === count - 1
          ? { ...f.runs[0] }
          : { ...f.runs[0], id: 1000 + offset + i, head_sha: miss }
    );
    const response = {
      data: { total_count: count, workflow_runs: rows },
      headers: {},
    };
    mutate(response, page, ++calls);
    return response;
  };
  return f;
}

for (const n of [99, 100, 101, 251, 500]) {
  test(
    'finds the only matching tree at the end of ' + n + ' runs',
    async () => {
      await pagedQueue(n).audit();
    }
  );
}
test('accepts a queue run that finishes between the two listings', async () => {
  let unfinished = 0;
  await pagedQueue(99, ({ data }, page, call) => {
    if (call !== 1) return;
    unfinished++;
    Object.assign(data.workflow_runs[98], {
      status: 'in_progress',
      conclusion: null,
    });
  }).audit();
  assert.equal(unfinished, 1);
});
for (const [reason, n, mutate, diagnostic] of [
  ['no match', 0, undefined, /ambiguous queue/],
  ['over limit', 501, undefined, /Incomplete queue/],
  [
    'count drift',
    101,
    ({ data }, p) => {
      if (p === 2) data.total_count++;
    },
    /Incomplete queue/,
  ],
  [
    'short page',
    101,
    ({ data }) => data.workflow_runs.pop(),
    /Incomplete queue/,
  ],
  [
    'extra page',
    100,
    ({ headers }) => {
      headers.link = '<next>; rel="next"';
    },
    /Incomplete queue/,
  ],
  [
    'duplicate ID',
    101,
    ({ data }, p) => {
      if (p === 2) data.workflow_runs[0].id = 1000;
    },
    /duplicate run/,
  ],
  [
    'two matches',
    101,
    ({ data }, p) => {
      if (p === 1) data.workflow_runs[0].head_sha = head;
    },
    /ambiguous queue/,
  ],
  [
    'same count replacement',
    101,
    ({ data }, p, call) => {
      if (call === 3) data.workflow_runs[0].id = 777;
    },
    /listing changed/,
  ],
  [
    'wrong branch',
    99,
    ({ data }) => {
      data.workflow_runs[0].head_branch = 'main';
    },
    /Invalid queue branch/,
  ],
]) {
  test('refuses queue pagination: ' + reason, async () => {
    await assert.rejects(pagedQueue(n, mutate).audit(), diagnostic);
  });
}
