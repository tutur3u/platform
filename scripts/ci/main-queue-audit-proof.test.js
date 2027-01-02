const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const test = require('node:test');
const {
  after,
  before,
  first,
  fixture,
  full_name,
  step,
} = require('./main-queue-audit-fixture');
const landing = require('./fixtures/queue-workflow-8984/landing.json');

const TEST = '.github/workflows/turbo-unit-tests.yaml';
const TYPES = '.github/workflows/type-check.yaml';
const AUDIT = '.github/workflows/main-queue-audit.yaml';
const SHARDS = 'scripts/ci/public-test-shard.js';
const CACHE = '.github/actions/run-with-turbo-remote-cache/action.yaml';
const PAGE = 'apps/web/src/page.tsx';
const id = (letter) => letter.repeat(40);
const trusted = '7'.repeat(40);

// A complete proof by main at `trusted` for one pull request.
function prove(f, { number, head }, files, at = '2026-01-02T12:00:00Z') {
  const runId = 9000 + number;
  const writer = { id: 81307469, type: 'User', login: 'vhpx' };
  const repository = { id: 536896722, full_name };
  const run = {
    id: runId,
    workflow_id: 700,
    check_suite_id: runId + 1,
    display_title: 'Queue workflow proof: #' + number + ' ' + head,
    path: '.github/workflows/queue-workflow-proof.yaml',
    event: 'workflow_dispatch',
    head_branch: 'main',
    head_sha: trusted,
    repository,
    head_repository: repository,
    actor: { ...writer },
    triggering_actor: { ...writer },
    run_attempt: 1,
    status: 'completed',
    conclusion: 'success',
    created_at: at,
    updated_at: at,
  };
  const job = {
    name: 'Check the changed queue files',
    run_id: runId,
    run_attempt: 1,
    head_sha: trusted,
    status: 'completed',
    conclusion: 'success',
    check_run_url:
      'https://api.github.com/repos/' +
      full_name +
      '/check-runs/' +
      (runId + 2),
    steps: [
      { name: 'Compare the pull request with main', conclusion: 'success' },
    ],
  };
  const check = {
    id: runId + 2,
    name: job.name,
    app: { id: 15368 },
    head_sha: trusted,
    check_suite: { id: run.check_suite_id },
    status: 'completed',
    conclusion: 'success',
    completed_at: at,
  };
  f.proof.runs.push(run);
  f.proof.jobs.push(job);
  f.proof.checks.push(check);
  f.files.set(trusted, files);
  return { run, job, check };
}

// The protected files, runs and checks of #8984 as GitHub recorded them. The
// proof and two unchanged files are invented, and the other files of #8984 are
// left out. So this shows a landing like #8984, not that it could have landed:
// see "refuses #8984 as it landed" here and in queue-workflow-proof.test.mjs.
function replay() {
  const f = fixture();
  const { pr, commit } = landing;
  const [{ sha: base }] = commit.parents;
  f.prs.splice(0, 2, structuredClone(pr));
  f.commits.clear();
  f.commits.set(commit.sha, structuredClone(commit));
  f.runs.splice(0, 2, ...structuredClone(landing.runs));
  f.checks.splice(0, 2, ...structuredClone(landing.checks));
  f.jobs.splice(0, 2, ...structuredClone(landing.jobs));
  f.rest.actions.listJobsForWorkflowRunAttempt = ({ run_id }) => {
    const jobs = f.jobs.filter((job) => job.run_id === run_id);
    return { data: { total_count: jobs.length, jobs } };
  };
  Object.assign(f.payload, {
    before: base,
    after: commit.sha,
    commits: [{ id: commit.sha }],
  });
  for (const [sha, files] of Object.entries(landing.files))
    f.files.set(sha, { ...files, [SHARDS]: id('5'), [CACHE]: id('5') });
  f.proof.fork = base;
  f.rest.repos.getContent = ({ path, ref }) => ({
    data: { type: 'file', sha: landing.files[ref][path] },
  });
  const proven = () =>
    prove(
      f,
      { number: pr.number, head: pr.head.sha },
      { ...f.files.get(base) },
      '2027-01-01T10:35:00Z'
    );
  return { ...f, base, landed: commit.sha, source: pr.head.sha, proven };
}

const error = async (work) => {
  try {
    await work();
    return undefined;
  } catch ({ message }) {
    return message;
  }
};
// Gives the same case to the audit and to the gate. They must say the same.
async function judge(f) {
  const { workflowProof } = await import('./queue-workflow-gate.mjs');
  const audit = await error(f.audit);
  const times = landing.checks.map((check) => Date.parse(check.completed_at));
  const gate = await error(() =>
    workflowProof({
      read: async (path) => f.answer(path),
      base: f.base,
      head: f.landed,
      source: f.source,
      pull: landing.pr.number,
      before: Math.min(...times),
      stage: 'queue',
    })
  );
  assert.equal(gate, audit);
  return audit;
}
const refused = async (f, reason) =>
  assert.match((await judge(f)) ?? 'green', reason);
const accepted = async (f) => assert.equal(await judge(f), undefined);

test('a landing like #8984: red without a proof, green with one', async () => {
  const f = replay();
  const message = await judge(f);
  assert.match(
    message,
    /^Workflow changed in queue candidate: \.github\/workflows\/turbo-unit-tests\.yaml, .*its proof is missing/
  );
  assert.ok(message.endsWith('proof.mjs 8984 ' + f.source + ' "<reader>"'));
  f.proven();
  await accepted(f);
});

test('refuses #8984 as it landed, because Git combined a page with main', async () => {
  const page = 'apps/docs/build/devops/github-actions-runbook.mdx';
  const f = replay();
  const fork = '36cfef38b458770a10c7f576b43d9fb140ab3125';
  f.files.set(fork, {
    ...f.files.get(f.base),
    [page]: '307826e947bbe120e4daa1da2e86f15140f7a66b',
  });
  f.proof.fork = fork;
  f.files.get(f.base)[page] = '74e342e6d3943c7d1ca104d21b7c8d494e04d8f4';
  f.files.get(f.source)[page] = '367e9d6a5816d9b66dd5d18c4461cb5929820da9';
  f.files.get(f.landed)[page] = 'fd03fadba141fc4ed2cdc24aaadeaf816d9550d6';
  f.proven();
  await refused(
    f,
    /covers other contents of apps\/docs\/build\/devops\/github-actions-runbook\.mdx/
  );
});

for (const [reason, change, diagnostic] of [
  ['another workflow', ({ run }) => (run.path = TEST), /wrong origin/],
  [
    'a run of another workflow ID',
    ({ run }) => (run.workflow_id = 701),
    /wrong origin/,
  ],
  ['another event', ({ run }) => (run.event = 'push'), /wrong origin/],
  ['another branch', ({ run }) => (run.head_branch = 'evil'), /wrong origin/],
  [
    'another repository',
    ({ run }) => (run.head_repository = { full_name: 'other/platform' }),
    /wrong origin/,
  ],
  ['another actor', ({ run }) => (run.actor.id = 7), /wrong origin/],
  [
    'a bot with the same ID',
    ({ run }) => (run.triggering_actor.type = 'Bot'),
    /wrong origin/,
  ],
  ['a rerun', ({ run }) => (run.run_attempt = 2), /wrong origin/],
  [
    'an unreadable commit',
    ({ run }) => (run.head_sha = 'main'),
    /wrong origin/,
  ],
  [
    'another head commit',
    ({ run }) => (run.display_title = run.display_title.slice(0, -1) + 'e'),
    /proof is missing/,
  ],
  [
    'another pull request',
    ({ run }) =>
      (run.display_title = run.display_title.replace('#8984', '#8985')),
    /proof is missing/,
  ],
  [
    'a failed proof',
    ({ run }) => (run.conclusion = 'failure'),
    /its proof failed/,
  ],
  [
    'an unfinished proof',
    ({ run }) => (run.status = 'in_progress'),
    /still running/,
  ],
  [
    'a proof after the merge',
    ({ run }) => (run.updated_at = '2027-01-01T11:00:22Z'),
    /too old or too late/,
  ],
  [
    'a proof of two months ago',
    ({ run }) => (run.created_at = '2026-11-01T00:00:00Z'),
    /too old or too late/,
  ],
  [
    'a skipped job',
    ({ job }) => (job.conclusion = 'skipped'),
    /did not finish/,
  ],
  [
    'a job of a second attempt',
    ({ job }) => (job.run_attempt = 2),
    /did not finish/,
  ],
  ['another job', ({ job }) => (job.name = 'Something'), /did not finish/],
  [
    'a job of another commit',
    ({ job }) => (job.head_sha = id('e')),
    /did not finish/,
  ],
  [
    'a skipped comparison',
    ({ job }) => (job.steps[0].conclusion = 'skipped'),
    /did not finish/,
  ],
  [
    'a renamed comparison',
    ({ job }) => (job.steps[0].name = 'Other'),
    /did not finish/,
  ],
  [
    'another app',
    ({ check }) => (check.app.id = 1),
    /check of its proof has the wrong origin, result or time/,
  ],
  [
    'a check of another name',
    ({ check }) => (check.name = 'Something'),
    /check of its proof has the wrong origin, result or time/,
  ],
  [
    'a check of another commit',
    ({ check }) => (check.head_sha = id('e')),
    /check of its proof has the wrong origin, result or time/,
  ],
  [
    'another check suite',
    ({ check }) => (check.check_suite.id = 1),
    /check of its proof has the wrong origin, result or time/,
  ],
  [
    'a check after the merge',
    ({ check }) => (check.completed_at = '2027-01-01T11:00:22Z'),
    /check of its proof has the wrong origin, result or time/,
  ],
  [
    'a proof after the first verdict',
    ({ run }) => {
      run.created_at = landing.pr.merged_at;
      run.updated_at = landing.pr.merged_at;
    },
    /proof is missing/,
  ],
  [
    'a failed check',
    ({ check }) => (check.conclusion = 'failure'),
    /check of its proof has the wrong origin, result or time/,
  ],
  [
    'an unfinished check',
    ({ check }) => (check.status = 'in_progress'),
    /check of its proof has the wrong origin, result or time/,
  ],
  [
    'a job that names another check',
    ({ job }) => (job.check_run_url += '?x'),
    /check of its proof has the wrong origin, result or time/,
  ],
])
  test('audit and gate refuse ' + reason, async () => {
    const f = replay();
    change(f.proven());
    await refused(f, diagnostic);
  });

test('audit and gate refuse a doubled or incomplete list of proofs', async () => {
  const f = replay();
  const { run } = f.proven();
  f.proof.runs.push({ ...run, id: 1 });
  await refused(f, /more than one proof for this commit on the same main/);

  const many = replay();
  many.proven();
  const other = { ...many.proof.runs[0], display_title: 'other' };
  many.proof.runs.unshift(...Array(150).fill(other));
  await accepted(many);
  many.proof.runs.unshift(...Array(400).fill(other));
  await refused(many, /list of proofs is incomplete/);
});

test('the gate stops before a limit of the audit can be reached', async () => {
  const { workflowProof } = await import('./queue-workflow-gate.mjs');
  const f = replay();
  const { run } = f.proven();
  const ask = (stage) =>
    error(() =>
      workflowProof({
        read: async (path) => f.answer(path),
        base: f.base,
        head: f.landed,
        source: f.source,
        pull: landing.pr.number,
        before: Date.parse(run.created_at) + 29.5 * 86_400_000,
        stage,
      })
    );
  assert.equal(await ask('landed'), undefined);
  assert.match(await ask('queue'), /too old/);
  run.created_at = new Date(Date.parse(run.created_at) + 86_400_000).toJSON();
  run.updated_at = run.created_at;
  f.proof.runs.push(...Array(420).fill({ ...run, display_title: 'other' }));
  assert.equal(await ask('landed'), undefined);
  assert.match(await ask('queue'), /list of proofs is incomplete/);
});

test('only the newest proof counts, in either direction', async () => {
  const older = '8'.repeat(40);
  const earlier = (f, change) => {
    const { run } = f.proven();
    f.proof.runs.push({ ...run, id: run.id - 1, head_sha: older, ...change });
  };
  const renewed = replay();
  earlier(renewed, { conclusion: 'failure' });
  await accepted(renewed);
  const failed = replay();
  earlier(failed, { id: 99_999, conclusion: 'failure' });
  await refused(failed, /its proof failed/);
});

test('audit and gate refuse a workflow or commit that is not from main', async () => {
  const moved = replay();
  moved.proven();
  moved.proof.definition.path = TEST;
  await refused(moved, /wrong origin/);
  for (const status of ['diverged', 'behind', undefined]) {
    const f = replay();
    f.proven();
    f.proof.compared = status;
    await refused(f, /ran on a commit outside main/);
  }
  const unknown = replay();
  unknown.proven();
  unknown.proof.fork = undefined;
  await refused(unknown, /does not show where #8984 started/);
});

test('a proof ends when main executes other files', async () => {
  for (const path of [
    TYPES,
    SHARDS,
    CACHE,
    'scripts/new.js',
    'packages/sdk/src/index.ts',
    'apps/web/vitest.config.ts',
    'bun.lock',
  ]) {
    const f = replay();
    f.proven();
    f.files.get(trusted)[path] = id('1');
    await refused(
      f,
      new RegExp(
        'main has changed ' + path + ' since the proof.*Without a new push'
      )
    );
  }
  // The product is not part of what runs the checks.
  const product = replay();
  product.proven();
  product.files.get(trusted)[PAGE] = id('1');
  await accepted(product);
  const many = replay();
  many.proven();
  for (let i = 0; i < 9; i++) many.files.get(trusted)['a' + i] = id('1');
  await refused(many, /main has changed a0, a1, a2, a3, a4 and 4 more since/);
});

test('only the contents that were read can land', async () => {
  // Git combined a shared action or a page from both sides.
  for (const path of [CACHE, PAGE, TEST]) {
    const f = replay();
    f.proven();
    f.files.get(f.source)[path] = id('2');
    f.files.get(f.landed)[path] = id('3');
    await refused(
      f,
      new RegExp('covers other contents of ' + path + '.*Rebase #8984')
    );
  }
  // The same change of an action on both sides was read.
  const same = replay();
  same.proven();
  same.files.get(same.source)[CACHE] = id('2');
  same.files.get(same.landed)[CACHE] = id('2');
  await accepted(same);
  // Git moved a new file after main renamed its folder.
  const moved = replay();
  moved.proven();
  moved.files.get(moved.landed)['apps/web/lib/new.ts'] = id('2');
  await refused(moved, /proof does not cover apps\/web\/lib\/new\.ts/);
  // A deleted file came back.
  const back = replay();
  for (const sha of [back.base, back.landed])
    back.files.get(sha)[PAGE] = id('4');
  back.proven();
  await refused(back, /covers other contents of apps\/web\/src\/page\.tsx/);
});

// Two pull requests in one group. The first one lands `first`, the second one
// lands `after` on top of it.
function group(change) {
  const f = fixture();
  const base = { [TEST]: id('1'), [TYPES]: id('1'), [AUDIT]: id('1') };
  f.checks.forEach((check) => (check.completed_at = '2026-01-02T13:00:00Z'));
  const one = { ...base, ...change.one };
  const two = { ...one, ...change.two };
  f.files.set(before, base);
  f.files.set(first, one);
  f.files.set(after, two);
  f.files.set(f.prs[0].head.sha, one);
  f.files.set(f.prs[1].head.sha, { ...base, ...change.two });
  const proven = (n) =>
    prove(f, { number: n, head: f.prs[n - 1].head.sha }, base);
  return { ...f, proven };
}

test('in a group only the pull request with the change needs a proof', async () => {
  const f = group({ one: { [TEST]: id('2') } });
  await assert.rejects(f.audit(), /proof\.mjs 1 /);
  f.proven(1);
  await f.audit();

  const last = group({ two: { [TYPES]: id('2') } });
  await assert.rejects(last.audit(), /proof\.mjs 2 /);
  last.proven(2);
  await last.audit();
});

test('the proof of one pull request does not cover another one', async () => {
  const f = group({ one: { [TEST]: id('2') }, two: { [TYPES]: id('2') } });
  f.proven(1);
  await assert.rejects(f.audit(), /proof\.mjs 2 /);
  // The second proof compared with a main without the first change.
  f.proven(2);
  await assert.rejects(
    f.audit(),
    /main has changed .*turbo-unit-tests\.yaml since the proof/
  );
});

test('a later revert in the group does not hide a change', async () => {
  const f = group({ one: { [TEST]: id('2') }, two: { [TEST]: id('1') } });
  await assert.rejects(f.audit(), /its proof is missing/);
});

test('a change of the audit itself needs a proof', async () => {
  const f = group({ two: { [AUDIT]: id('2') } });
  await assert.rejects(
    f.audit(),
    /candidate: \.github\/workflows\/main-queue-audit\.yaml/
  );
  f.proven(2);
  await f.audit();
});

test('an added or removed protected file needs a proof', async () => {
  const f = group({ one: { 'scripts/ci/queue-workflow-gate.mjs': id('2') } });
  await assert.rejects(
    f.audit(),
    /queue-workflow-gate\.mjs.*its proof is missing/
  );
});

test('without a protected change no proof is read', async () => {
  const f = group({ one: { 'scripts/ci/other.js': id('2') } });
  f.proof.runs.push({ display_title: 'broken' });
  await f.audit();
  f.files.set('*', { [TEST]: id('4') });
  await f.audit();
});

test('an incomplete list of files is refused', async () => {
  const f = group({});
  f.proof.truncated = true;
  await assert.rejects(f.audit(), /Incomplete file listing/);
});

test('audit and gate share one check, one list of files and one boundary', async () => {
  const flat = (text) => text.replace(/\s+/g, ' ');
  const gate = readFileSync(
    resolve(__dirname, 'queue-workflow-gate.mjs'),
    'utf8'
  );
  const start = gate.indexOf('async function workflowProof');
  const shared = gate.slice(start, gate.indexOf('\n}\n', start) + 2);
  assert.ok(shared.length > 4000);
  assert.ok(flat(step.with.script).includes(flat(shared)));
  const { PRODUCT, PROTECTED } = await import('./queue-workflow-rules.mjs');
  const list = /const protectedFiles = \[([^\]]+)\]/.exec(step.with.script)[1];
  assert.deepEqual(
    [...list.matchAll(/'([^']+)'/g)].map((match) => match[1]),
    PROTECTED
  );
  assert.ok(step.with.script.includes('const product =\n  ' + PRODUCT + ';'));
});
