const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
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
  // Paths and blobs at each commit, for changes of a protected file. Without an
  // entry, every commit has the same files.
  const files = new Map();
  const proof = {
    runs: [],
    jobs: [],
    checks: [],
    truncated: false,
    definition: {
      id: 700,
      path: '.github/workflows/queue-workflow-proof.yaml',
    },
    compared: 'ahead',
    fork: before,
  };
  // Like Git, equal folders have equal names.
  const trees = new Map();
  const write = (paths) => {
    const names = new Map();
    for (const [path, blob] of Object.entries(paths)) {
      const [name, ...rest] = path.split('/');
      if (!rest.length) names.set(name, blob);
      else names.set(name, { ...names.get(name), [rest.join('/')]: blob });
    }
    const rows = [...names]
      .sort()
      .map(([path, value]) =>
        typeof value === 'string'
          ? { path, mode: '100644', type: 'blob', sha: value }
          : { path, mode: '040000', type: 'tree', sha: write(value) }
      );
    const name = createHash('sha1').update(JSON.stringify(rows)).digest('hex');
    trees.set(name, rows);
    return name;
  };
  const answer = (path) => {
    const url = new URL('https://api.test/' + path);
    const [root, kind, id, list] = url.pathname.slice(1).split('/');
    if (root === 'git') {
      const name = trees.has(id)
        ? id
        : write({ ...files.get('*'), ...files.get(id) });
      return { truncated: proof.truncated, tree: trees.get(name) };
    }
    if (root === 'compare')
      return kind.endsWith('...main')
        ? { status: proof.compared }
        : { merge_base_commit: { sha: proof.fork } };
    if (kind === 'workflows') {
      if (!list) return proof.definition;
      const page = Number(url.searchParams.get('page'));
      return {
        total_count: proof.runs.length,
        workflow_runs: proof.runs.slice((page - 1) * 100, page * 100),
      };
    }
    if (kind === 'runs') {
      const jobs = proof.jobs.filter((job) => job.run_id === Number(id));
      return { total_count: jobs.length, jobs };
    }
    return proof.checks.find((check) => check.id === Number(kind));
  };
  const request = (route) => {
    const prefix = 'GET /repos/' + full_name + '/';
    assert.ok(route.startsWith(prefix));
    return { data: structuredClone(answer(route.slice(prefix.length))) };
  };
  return {
    answer: (path) => structuredClone(answer(path)),
    files,
    proof,
    prs,
    payload,
    runs,
    checks,
    jobs,
    commits,
    rest,
    audit: (source = script) =>
      source.runInNewContext({
        URL,
        ...clock,
        context: {
          payload,
          sha: payload.after,
          runId: 100,
          repo: { owner: 'tutur3u', repo: 'platform' },
        },
        github: { rest, request },
        core: { info() {} },
      }),
  };
}

module.exports = {
  after,
  before,
  first,
  fixture,
  full_name,
  head,
  repository,
  script,
  step,
  success,
  tree,
  workflow,
};
