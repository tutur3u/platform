// Publishers admit a main SHA only when Security Checks, TypeScript Type
// Check, Oxc Check and Test are all green there, so a main push must never
// cancel an active gate run. GitHub replaces a pending run in a shared
// concurrency group even with cancel-in-progress: false, so Security Checks,
// Type Check and Oxc Check, and every job and reusable workflow a gate runs,
// need a per-SHA group or a queue: max lock. Test costs about 61 job-minutes a
// run, so its first main-push attempt takes one of three fixed lanes instead:
// at most three runs execute and three wait, and a newer push replaces only
// its own lane's pending run (the release tip keeper reruns those). Reruns
// always leave the lanes. Pull-request supersession stays unchanged.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  evaluateExpression,
  renderTemplate,
} = require('./github-expression-test-helper');
const {
  events,
  mainLaneGates: mainLanes,
  pushesMain,
  releaseEvidencePerSha,
  releaseGateWorkflows,
  workflows,
} = require('./protected-workflow-concurrency-helpers');

const options = { allowedContexts: ['github', 'inputs', 'vars'] };

function mainPush(file, overrides = {}) {
  return {
    workflow: workflows[file].name,
    workflow_ref: `tutur3u/platform/.github/workflows/${file}@refs/heads/main`,
    repository: 'tutur3u/platform',
    event_name: 'push',
    ref: 'refs/heads/main',
    ref_name: 'main',
    sha: 'a'.repeat(40),
    run_id: 11,
    run_number: 11,
    run_attempt: 1,
    event: {},
    ...overrides,
  };
}

function concurrencyRun(policy, github) {
  if (policy === undefined) return null;
  const scope = { github, inputs: {}, vars: {} };
  if (typeof policy === 'string') {
    return { group: renderTemplate(policy, scope, options), cancel: false };
  }
  return {
    group: renderTemplate(String(policy.group), scope, options),
    cancel: evaluateExpression(
      String(policy['cancel-in-progress'] ?? false),
      scope,
      options
    ),
    queue: policy.queue,
  };
}

function localCallee(uses) {
  const match = /^\.\/\.github\/workflows\/([^@]+)$/u.exec(uses ?? '');
  return match ? match[1] : null;
}

// Every concurrency policy a gate's main push can meet: the workflow itself,
// each of its jobs, and every local reusable workflow those jobs call.
function policiesFor(file, policies = workflows, seen = new Set()) {
  if (seen.has(file)) return [];
  seen.add(file);
  const workflow = policies[file];
  assert.ok(workflow, `missing workflow ${file}`);
  const out = [];
  if (workflow.concurrency !== undefined)
    out.push([`${file} workflow`, workflow.concurrency]);
  for (const [id, job] of Object.entries(workflow.jobs ?? {})) {
    if (job.concurrency !== undefined)
      out.push([`${file} job ${id}`, job.concurrency]);
    const callee = localCallee(job.uses);
    if (callee) out.push(...policiesFor(callee, policies, seen));
  }
  return out;
}

// First attempts take exactly `lanes` groups, consecutive pushes spread over
// them, and reruns, other refs and other events never join one.
function assertMainLanes(file, policy, lanes) {
  const pushes = Array.from({ length: 30 }, (_, i) =>
    mainPush(file, {
      sha: (i % 16).toString(16).repeat(40),
      run_id: 100 + i,
      run_number: 100 + i,
    })
  );
  const runs = pushes.map((github) => concurrencyRun(policy, github));
  for (const [i, run] of runs.entries()) {
    assert.equal(run.cancel, false, `${file} cancels a main gate run`);
    assert.doesNotMatch(run.group, /^main-ci-/u, file);
    assert.ok(!run.group.includes(pushes[i].sha), `${file} lane names a SHA`);
  }
  const groups = new Set(runs.map((run) => run.group));
  assert.equal(groups.size, lanes, `${file} must keep ${lanes} main lanes`);
  // Lanes follow the last digit of the run number, so only a push that
  // starts a new decade (…9 to …0) shares the previous push's lane.
  for (let i = 1; i < runs.length; i += 1) {
    if (pushes[i].run_number % 10 === 0) continue;
    assert.notEqual(runs[i].group, runs[i - 1].group, `${file} run ${i}`);
  }
  const outside = [
    mainPush(file, { run_attempt: 2 }),
    mainPush(file, { sha: 'b'.repeat(40), run_id: 12, run_attempt: 2 }),
    mainPush(file, { run_number: 12, run_attempt: 3 }),
    mainPush(file, { ref: 'refs/heads/production', ref_name: 'production' }),
    mainPush(file, { ref: 'refs/heads/fix/x', ref_name: 'fix/x' }),
    mainPush(file, { event_name: 'workflow_dispatch' }),
    mainPush(file, { event_name: 'merge_group' }),
  ].map((github) => concurrencyRun(policy, github));
  for (const run of outside)
    assert.ok(!groups.has(run.group), `${file} ${run.group} joins a lane`);
  for (const run of outside.slice(0, 3))
    assert.equal(run.cancel, false, `${file} cancels a main rerun`);
  assert.equal(
    new Set(outside.slice(0, 3).map((run) => run.group)).size,
    3,
    `${file} reruns share a group`
  );
}

function assertGateNeverCancelsOnMain(file, policies = workflows) {
  const workflow = policies[file];
  assert.ok(pushesMain(workflow), `${file} must run on main pushes`);
  const first = mainPush(file);
  const next = mainPush(file, { sha: 'b'.repeat(40), run_id: 12 });
  const sameShaNewRun = mainPush(file, { run_id: 13 });
  const rerun = mainPush(file, { run_attempt: 2 });
  const rerunNext = mainPush(file, {
    sha: 'b'.repeat(40),
    run_id: 12,
    run_attempt: 2,
  });
  const lanes = mainLanes[file] ?? 0;
  const top = concurrencyRun(workflow.concurrency, first);
  assert.ok(top, `${file} needs workflow-level concurrency`);
  if (lanes) {
    assertMainLanes(file, workflow.concurrency, lanes);
  } else {
    assert.doesNotMatch(top.group, /^main-ci-/u, file);
    assert.ok(
      top.group.includes(first.sha),
      `${file} main push group must name its SHA`
    );
  }
  // Two pushes, a second run at the same SHA, and reruns of either never
  // share a group with each other or with the first attempt of the same SHA.
  for (const [label, policy] of policiesFor(file, policies)) {
    if (lanes && policy === workflow.concurrency) continue;
    const runs = [first, next, sameShaNewRun, rerun, rerunNext].map((github) =>
      concurrencyRun(policy, github)
    );
    for (const run of runs)
      assert.equal(run.cancel, false, `${label} cancels a main gate run`);
    if (new Set(runs.map((run) => run.group)).size !== runs.length) {
      // A shared lock is safe only when it queues every run instead of
      // replacing the pending one.
      assert.equal(
        policy.queue,
        'max',
        `${label} lets another main run replace a pending gate run`
      );
    }
  }
}

function assertPullRequestSupersession(file) {
  const workflow = workflows[file];
  if (!Object.hasOwn(events(workflow), 'pull_request')) return;
  const pr = mainPush(file, {
    event_name: 'pull_request',
    ref: 'refs/pull/42/merge',
    ref_name: '42/merge',
    workflow_ref: `tutur3u/platform/.github/workflows/${file}@refs/pull/42/merge`,
    event: {
      pull_request: {
        number: 42,
        draft: false,
        labels: [{ name: 'ready-for-ci' }],
      },
    },
  });
  const first = concurrencyRun(workflow.concurrency, pr);
  const next = concurrencyRun(workflow.concurrency, {
    ...pr,
    sha: 'b'.repeat(40),
    run_id: 12,
  });
  assert.equal(first.cancel, true, `${file} pull requests still supersede`);
  assert.equal(first.group, next.group, `${file} pull requests share a group`);
}

test('the release gates are exactly the four publisher-admission workflows', () => {
  assert.deepEqual([...releaseGateWorkflows].sort(), [
    'oxc-check.yaml',
    'security-checks.yaml',
    'turbo-unit-tests.yaml',
    'type-check.yaml',
  ]);
  for (const file of releaseGateWorkflows) {
    assert.notEqual(
      releaseEvidencePerSha.has(file),
      Object.hasOwn(mainLanes, file),
      file
    );
  }
});

test('only Test uses main lanes, and only three', () => {
  assert.deepEqual(mainLanes, { 'turbo-unit-tests.yaml': 3 });
});

for (const file of releaseGateWorkflows) {
  const contract = mainLanes[file]
    ? `caps first main pushes at ${mainLanes[file]} lanes and never cancels`
    : 'never cancels or replaces a run on a main push';
  test(`${file} ${contract}`, () => {
    assertGateNeverCancelsOnMain(file);
  });
  test(`${file} keeps pull-request supersession`, () => {
    assertPullRequestSupersession(file);
  });
}

test('Test admits every landing path including docs and mobile, preserving PR coverage', () => {
  const on = events(workflows['turbo-unit-tests.yaml']);
  assert.ok(on.push.branches.includes('land/**'));
  assert.equal(on.push['paths-ignore'], undefined);
  assert.equal(on.push.paths, undefined);
  assert.equal(on.pull_request?.paths, undefined);
  assert.equal(on.pull_request?.['paths-ignore'], undefined);
  assert.equal(on.merge_group?.paths, undefined);
  for (const file of ['security-checks.yaml', 'type-check.yaml']) {
    const push = events(workflows[file]).push;
    assert.equal(push?.paths, undefined, file);
    assert.equal(push?.['paths-ignore'], undefined, file);
  }
});

test('the main-push contract rejects shared or cancelling gate policies', () => {
  const withPolicy = (file, mutate) => {
    const copy = structuredClone(workflows);
    mutate(copy[file]);
    return copy;
  };
  // A shared main group lets a newer push replace the pending run.
  assert.throws(() =>
    assertGateNeverCancelsOnMain(
      'oxc-check.yaml',
      withPolicy('oxc-check.yaml', (workflow) => {
        workflow.concurrency.group = `\${{ (github.event_name == 'push' && github.ref == 'refs/heads/main' && github.run_attempt == 1) && 'main-ci-oxc-check' || github.sha }}`;
      })
    )
  );
  const testLanes = (group) =>
    withPolicy('turbo-unit-tests.yaml', (workflow) => {
      workflow.concurrency.group = group;
    });
  const lane = `(endsWith(github.run_number, '1') || endsWith(github.run_number, '4') || endsWith(github.run_number, '7')) && 'b' || (endsWith(github.run_number, '2') || endsWith(github.run_number, '5') || endsWith(github.run_number, '8')) && 'c' || 'a'`;
  const firstMain = `github.event_name == 'push' && github.ref == 'refs/heads/main' && github.run_attempt == 1`;
  const perRun = `format('{0}-{1}-{2}', github.sha, github.run_id, github.run_attempt)`;
  // The lanes as written pass, so each mutation below is what fails.
  assertGateNeverCancelsOnMain(
    'turbo-unit-tests.yaml',
    testLanes(
      `\${{ (${firstMain}) && format('t-lane-{0}', ${lane}) || ${perRun} }}`
    )
  );
  for (const group of [
    // One shared lane.
    `\${{ (${firstMain}) && 'main-ci-turbo-unit-tests' || ${perRun} }}`,
    // A group per SHA, which queues every push.
    `\${{ (${firstMain}) && github.sha || ${perRun} }}`,
    // Two lanes.
    `\${{ (${firstMain}) && format('t-lane-{0}', endsWith(github.run_number, '1') && 'b' || 'a') || ${perRun} }}`,
    // Four lanes.
    `\${{ (${firstMain}) && format('t-lane-{0}', endsWith(github.run_number, '9') && 'd' || ${lane}) || ${perRun} }}`,
    // Reruns join the lanes.
    `\${{ (github.event_name == 'push' && github.ref == 'refs/heads/main') && format('t-lane-{0}', ${lane}) || ${perRun} }}`,
    // Every push joins the lanes.
    `\${{ (github.event_name == 'push' && github.run_attempt == 1) && format('t-lane-{0}', ${lane}) || ${perRun} }}`,
    // Lanes without spreading consecutive pushes.
    `\${{ (${firstMain}) && format('t-lane-{0}', (endsWith(github.run_number, '1') || endsWith(github.run_number, '2') || endsWith(github.run_number, '3')) && 'b' || (endsWith(github.run_number, '4') || endsWith(github.run_number, '5') || endsWith(github.run_number, '6')) && 'c' || 'a') || ${perRun} }}`,
  ]) {
    assert.throws(
      () =>
        assertGateNeverCancelsOnMain('turbo-unit-tests.yaml', testLanes(group)),
      undefined,
      group
    );
  }
  // Cancelling a lane's active run on main.
  assert.throws(() =>
    assertGateNeverCancelsOnMain(
      'turbo-unit-tests.yaml',
      withPolicy('turbo-unit-tests.yaml', (workflow) => {
        workflow.concurrency['cancel-in-progress'] = true;
      })
    )
  );
  // Cancelling on main stops the active run.
  assert.throws(() =>
    assertGateNeverCancelsOnMain(
      'oxc-check.yaml',
      withPolicy('oxc-check.yaml', (workflow) => {
        workflow.concurrency['cancel-in-progress'] = true;
      })
    )
  );
  // A rerun sharing one group would replace another SHA's pending rerun.
  assert.throws(() =>
    assertGateNeverCancelsOnMain(
      'oxc-check.yaml',
      withPolicy('oxc-check.yaml', (workflow) => {
        workflow.concurrency.group = `\${{ github.run_attempt > 1 && 'oxc-rerun' || github.sha }}`;
      })
    )
  );
  // A job group without the run id lets a rerun replace the first attempt.
  assert.throws(() =>
    assertGateNeverCancelsOnMain(
      'oxc-check.yaml',
      withPolicy('oxc-check.yaml', (workflow) => {
        workflow.concurrency.group = `\${{ format('oxc-check-{0}-{1}', github.event_name, github.sha) }}`;
      })
    )
  );
  // A group without the run id lets a second run at the same SHA replace the
  // pending one.
  assert.throws(() =>
    assertGateNeverCancelsOnMain(
      'oxc-check.yaml',
      withPolicy('oxc-check.yaml', (workflow) => {
        workflow.concurrency.group = `\${{ format('oxc-check-{0}-{1}-{2}', github.event_name, github.sha, github.run_attempt) }}`;
      })
    )
  );
  // A shared job-level lock without queue: max replaces the pending job.
  assert.throws(() =>
    assertGateNeverCancelsOnMain(
      'type-check.yaml',
      withPolicy('type-check.yaml', (workflow) => {
        workflow.jobs['type-check'].concurrency = {
          group: 'type-check-main',
          'cancel-in-progress': false,
        };
      })
    )
  );
  // A shared group in a called reusable workflow is caught too.
  assert.throws(() =>
    assertGateNeverCancelsOnMain(
      'turbo-unit-tests.yaml',
      withPolicy('ci-plan.yaml', (workflow) => {
        workflow.concurrency = {
          group: 'ci-plan-main',
          'cancel-in-progress': false,
        };
      })
    )
  );
});
