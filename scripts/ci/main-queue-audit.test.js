const assert = require('node:assert/strict');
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
    JSON.stringify(definition),
    /\$\{\{|checkout|artifact|secrets/
  );
});

function fixture() {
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
      listWorkflowRuns: ({ workflow_id }) =>
        page(
          'workflow_runs',
          runs.filter((r) => r.path.endsWith('/' + workflow_id))
        ),
      listJobsForWorkflowRunAttempt: ({ run_id }) =>
        page('jobs', [jobs[run_id - 1]]),
    },
    checks: { listForRef: () => page('check_runs', checks) },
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
        context: {
          payload,
          sha: after,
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
      f.rest.checks.listForRef = () => ({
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
