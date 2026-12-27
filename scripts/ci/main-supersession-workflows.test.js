const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const {
  evaluateExpression,
  renderTemplate,
} = require('./github-expression-test-helper');
const {
  context,
  events,
  extraBoundedMainWorkflows,
  gatedMainSupersession,
  mainBoundedQueue,
  mainSupersession,
  pushesMain,
  releaseEvidencePerSha,
  isMainLaneGate,
  render,
  workflows,
} = require('./protected-workflow-concurrency-helpers');
const exemptions = require('./main-supersession-exemptions.json');
const { listenerPolicies } = require('./workflow-run-listener-policies');

const workflowRoot = path.resolve(__dirname, '../../.github/workflows');
const protectedCallers = {
  'ai-cloudflare.yaml': 'serving-workers-production.yaml',
  'chat-cloudflare.yaml': 'satellite-workers-production.yaml',
  'cms-cloudflare.yaml': 'satellite-workers-production.yaml',
  'cms-renderer-cloudflare.yaml': 'satellite-workers-production.yaml',
  'external-cloudflare.yaml': 'satellite-workers-production.yaml',
  'contacts-cloudflare.yaml': 'serving-workers-production.yaml',
  'forms-cloudflare.yaml': 'satellite-workers-production.yaml',
  'git-cloudflare.yaml': 'serving-workers-production.yaml',
  'infrastructure-cloudflare.yaml': 'serving-workers-production.yaml',
  'inventory-cloudflare.yaml': 'satellite-workers-production.yaml',
  'learn-cloudflare.yaml': 'serving-workers-production.yaml',
  'lms-cloudflare.yaml': 'serving-workers-production.yaml',
  'mail-calendar-tasks-builds.yaml': 'tasks-cloudflare.yaml',
  'marketing-cloudflare.yaml': 'satellite-workers-production.yaml',
  'nova-cloudflare.yaml': 'serving-workers-production.yaml',
  'pay-cloudflare.yaml': 'satellite-workers-production.yaml',
  'playground-cloudflare.yaml': 'satellite-workers-production.yaml',
  'rewise-cloudflare.yaml': 'satellite-workers-production.yaml',
  'research-cloudflare.yaml': 'serving-workers-production.yaml',
  'shortener-cloudflare.yaml': 'satellite-workers-production.yaml',
  'storefront-cloudflare.yaml': 'satellite-workers-production.yaml',
  'teach-cloudflare.yaml': 'serving-workers-production.yaml',
  'tools-cloudflare.yaml': 'serving-workers-production.yaml',
  'track-cloudflare.yaml': 'serving-workers-production.yaml',
  'wiki-cloudflare.yaml': 'serving-workers-production.yaml',
  'workspace-cloudflare.yaml': 'satellite-workers-production.yaml',
};

function concurrencyRun(policy, github, vars = {}) {
  // https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency
  const options = { allowedContexts: ['github', 'inputs', 'vars'] };
  const scope = { github, inputs: {}, vars };
  return {
    group: renderTemplate(policy.group, scope, options),
    cancel: evaluateExpression(policy['cancel-in-progress'], scope, options),
  };
}

function mainGroupFor(file) {
  return `main-ci-${file.replace(/\.ya?ml$/u, '')}`;
}

function assertMainBoundedQueue(file, policy, first, workflow) {
  const next = { ...first, sha: 'b'.repeat(40), run_id: 12 };
  const expectedMainGroup = mainGroupFor(file);
  for (const github of [first, next, { ...next, sha: first.sha }]) {
    const run = concurrencyRun(policy, github);
    assert.equal(run.cancel, false, file);
    assert.equal(run.group, expectedMainGroup, file);
  }
  const rerun = concurrencyRun(policy, { ...first, run_attempt: 2 });
  assert.equal(rerun.cancel, false, file);
  assert.notEqual(rerun.group, expectedMainGroup, file);
  assert.ok(rerun.group.endsWith(`-${first.sha}-${first.run_id}-2`), file);
  assert.doesNotMatch(String(policy.group), /PROMOTION_PIN_SHAS/u, file);
  assert.doesNotMatch(
    String(policy['cancel-in-progress']),
    /PROMOTION_PIN_SHAS/u,
    file
  );
  for (const ref of [
    'refs/heads/production',
    'refs/heads/release-please--branches--production',
  ]) {
    const protectedRun = concurrencyRun(policy, { ...first, ref });
    assert.equal(protectedRun.cancel, false, file);
    assert.notEqual(protectedRun.group, expectedMainGroup, file);
    assert.notEqual(
      concurrencyRun(policy, { ...next, ref }).group,
      protectedRun.group,
      file
    );
  }
  if (file !== 'mail-e2e-report-only.yaml') {
    for (const ref of ['refs/heads/fix/example', 'refs/heads/main-spoof']) {
      const branch = { ...first, ref };
      const branchNext = { ...next, ref };
      const run = concurrencyRun(policy, branch);
      assert.equal(run.cancel, true, `${file} ${ref}`);
      assert.equal(
        run.group,
        concurrencyRun(policy, branchNext).group,
        `${file} ${ref}`
      );
      assert.notEqual(run.group, expectedMainGroup, `${file} ${ref}`);
    }
  }
  if (workflow && Object.hasOwn(events(workflow), 'pull_request')) {
    const pr = {
      ...context('refs/pull/42/merge', 'a'.repeat(40), 11, 'pull_request', 42),
      workflow: workflow.name,
      workflow_ref: `tutur3u/platform/.github/workflows/${file}@refs/pull/42/merge`,
    };
    const prNext = { ...pr, sha: 'b'.repeat(40), run_id: 12 };
    const prRun = concurrencyRun(policy, pr);
    assert.equal(prRun.cancel, true, `${file} pull_request`);
    assert.equal(
      prRun.group,
      concurrencyRun(policy, prNext).group,
      `${file} pull_request`
    );
    assert.notEqual(prRun.group, expectedMainGroup, `${file} pull_request`);
  }
}

test('the concurrency contract rejects contexts unavailable at workflow level', () => {
  const github = context('refs/heads/main');
  for (const unavailable of ['env', 'secrets', 'needs', 'matrix', 'steps']) {
    assert.throws(
      () =>
        concurrencyRun(
          {
            group: `ci-\${{ ${unavailable}.PIN }}`,
            'cancel-in-progress': false,
          },
          github
        ),
      /Unavailable context/u
    );
  }
  assert.throws(
    () =>
      concurrencyRun(
        {
          group: "${{ github.ref === 'refs/heads/main' }}",
          'cancel-in-progress': false,
        },
        github
      ),
    SyntaxError
  );
});

function assertMainPerSha(file, policy, first, workflow) {
  const next = { ...first, sha: 'b'.repeat(40), run_id: 12 };
  const firstRun = concurrencyRun(policy, first);
  const nextRun = concurrencyRun(policy, next);
  for (const [github, run] of [
    [first, firstRun],
    [next, nextRun],
    [
      { ...next, sha: first.sha },
      concurrencyRun(policy, { ...next, sha: first.sha }),
    ],
    [
      { ...first, run_attempt: 2 },
      concurrencyRun(policy, { ...first, run_attempt: 2 }),
    ],
  ]) {
    assert.equal(run.cancel, false, file);
    assert.ok(
      run.group.endsWith(
        `-${github.sha}-${github.run_id}-${github.run_attempt}`
      ),
      file
    );
  }
  assert.notEqual(firstRun.group, nextRun.group, file);
  assert.doesNotMatch(String(policy.group), /PROMOTION_PIN_SHAS/u, file);
  assert.doesNotMatch(
    String(policy['cancel-in-progress']),
    /PROMOTION_PIN_SHAS/u,
    file
  );
  if (workflow && Object.hasOwn(events(workflow), 'pull_request')) {
    const pr = {
      ...context('refs/pull/42/merge', 'a'.repeat(40), 11, 'pull_request', 42),
      workflow: workflow.name,
      workflow_ref: `tutur3u/platform/.github/workflows/${file}@refs/pull/42/merge`,
    };
    const prRun = concurrencyRun(policy, pr);
    assert.equal(prRun.cancel, true, `${file} pull_request`);
    assert.equal(
      prRun.group,
      concurrencyRun(policy, { ...pr, sha: 'b'.repeat(40), run_id: 12 }).group,
      `${file} pull_request`
    );
  }
}

function assertThreeGateCoexistence(testWf, securityWf, typeCheckWf) {
  const mk = (file, wf, sha, run_id) => ({
    ...context('refs/heads/main', sha, run_id),
    workflow: wf.name,
    workflow_ref: `tutur3u/platform/.github/workflows/${file}@refs/heads/main`,
  });
  const sha1 = 'a'.repeat(40);
  const sha2 = 'b'.repeat(40);
  // Consecutive Test pushes take different lanes, so a newer push never
  // replaces the previous push's pending run.
  const t1 = concurrencyRun(
    testWf.concurrency,
    mk('turbo-unit-tests.yaml', testWf, sha1, 1)
  );
  const t2 = concurrencyRun(
    testWf.concurrency,
    mk('turbo-unit-tests.yaml', testWf, sha2, 2)
  );
  assert.equal(t1.cancel, false, 'Test must not cancel active main runs');
  assert.equal(t2.cancel, false, 'Test must not cancel active main runs');
  assert.notEqual(
    t1.group,
    t2.group,
    'Test must spread main pushes over lanes'
  );
  // Security Checks and Type Check stay unfiltered on push and keep per-SHA non-cancelling groups,
  // so every main commit that finishes Test also gets Security and Type Check runs.
  for (const [file, wf] of [
    ['security-checks.yaml', securityWf],
    ['type-check.yaml', typeCheckWf],
  ]) {
    const push = events(wf).push;
    assert.ok(pushesMain(wf), `${file} must trigger on main pushes`);
    assert.equal(
      push?.paths,
      undefined,
      `${file} must not path-filter main pushes`
    );
    assert.equal(
      push?.['paths-ignore'],
      undefined,
      `${file} must not path-ignore main pushes`
    );
    const r1 = concurrencyRun(wf.concurrency, mk(file, wf, sha1, 1));
    const r2 = concurrencyRun(wf.concurrency, mk(file, wf, sha2, 2));
    assert.equal(r1.cancel, false, `${file} must not cancel on main`);
    assert.equal(r2.cancel, false, `${file} must not cancel on main`);
    assert.notEqual(
      r1.group,
      r2.group,
      `${file} must keep distinct per-SHA main groups`
    );
  }
}

// release-gates-main-push.test.js holds the lane gates' main contract.
for (const file of mainSupersession.filter((name) => !isMainLaneGate(name))) {
  const mode = releaseEvidencePerSha.has(file)
    ? 'keeps per-SHA non-cancelling main runs'
    : 'uses a bounded per-workflow main queue without cancelling active runs';
  test(`${file} ${mode}`, () => {
    const workflow = workflows[file];
    const first = {
      ...context('refs/heads/main', 'a'.repeat(40), 11),
      workflow: workflow.name,
      workflow_ref: `tutur3u/platform/.github/workflows/${file}@refs/heads/main`,
    };
    if (releaseEvidencePerSha.has(file)) {
      assertMainPerSha(file, workflow.concurrency, first, workflow);
    } else {
      assertMainBoundedQueue(file, workflow.concurrency, first, workflow);
    }
  });
}

test('three-gate coexistence: every main SHA finishing Test also gets Security and Type Check runs', () => {
  assertThreeGateCoexistence(
    workflows['turbo-unit-tests.yaml'],
    workflows['security-checks.yaml'],
    workflows['type-check.yaml']
  );
  // Negative controls: sharing a main group or narrowing triggers breaks coexistence.
  assert.throws(() =>
    assertThreeGateCoexistence(
      workflows['turbo-unit-tests.yaml'],
      {
        ...workflows['security-checks.yaml'],
        concurrency: {
          group: 'main-ci-security-checks',
          'cancel-in-progress': false,
        },
      },
      workflows['type-check.yaml']
    )
  );
  assert.throws(() =>
    assertThreeGateCoexistence(
      workflows['turbo-unit-tests.yaml'],
      workflows['security-checks.yaml'],
      {
        ...workflows['type-check.yaml'],
        on: { push: { branches: ['main'], paths: ['apps/**'] } },
      }
    )
  );
});

test('every bounded workflow owns a distinct main-ci-<workflow> concurrency group and path filter', () => {
  const seen = new Map();
  for (const file of mainBoundedQueue) {
    const workflow = workflows[file];
    const group = concurrencyRun(workflow.concurrency, {
      ...context('refs/heads/main', 'a'.repeat(40), 11),
      workflow: workflow.name,
      workflow_ref: `tutur3u/platform/.github/workflows/${file}@refs/heads/main`,
    }).group;
    assert.equal(group, mainGroupFor(file), file);
    assert.equal(
      seen.has(group),
      false,
      `${file} collides with ${seen.get(group)}`
    );
    seen.set(group, file);
    const push = events(workflow).push ?? {};
    if (file === 'main-fast-checks.yaml') {
      // The scope job selects checks per push; every main push qualifies.
      assert.equal(push.paths, undefined);
      assert.equal(push['paths-ignore'], undefined);
    } else {
      assert.ok(
        Array.isArray(push.paths) && push.paths.length > 0,
        `${file} must declare push.paths`
      );
      assert.ok(
        push.paths.some(
          (pattern) =>
            pattern === `.github/workflows/${file}` ||
            pattern === '.github/workflows/**'
        ),
        `${file} push.paths must fail open on workflow edits`
      );
    }
  }
});

test('CodeQL coalesces pending main pushes without breaking planner evidence, and report-only E2E runs off-peak without main pushes', () => {
  const codeql = workflows['codeql.yml'];
  assert.deepEqual(events(codeql).push?.branches, ['main']);
  const codeqlFirst = concurrencyRun(codeql.concurrency, {
    ...context('refs/heads/main', 'a'.repeat(40), 11),
    workflow: codeql.name,
  });
  const codeqlNext = concurrencyRun(codeql.concurrency, {
    ...context('refs/heads/main', 'b'.repeat(40), 12),
    workflow: codeql.name,
  });
  assert.equal(codeqlFirst.group, 'main-ci-codeql');
  assert.equal(codeqlNext.group, 'main-ci-codeql');
  assert.equal(codeqlFirst.cancel, false);
  assert.equal(codeqlNext.cancel, false);
  const reportOnly = Object.keys(workflows).filter((file) =>
    file.endsWith('-report-only.yaml')
  );
  assert.ok(reportOnly.length >= 5);
  for (const file of reportOnly) {
    const workflow = workflows[file];
    assert.equal(
      pushesMain(workflow),
      false,
      `${file} must not trigger on main pushes`
    );
    const schedules = events(workflow).schedule ?? [];
    assert.ok(schedules.length > 0, `${file} must have an off-peak schedule`);
    for (const entry of schedules) {
      const hourUtc = Number(String(entry.cron).trim().split(/\s+/u)[1]);
      assert.ok(
        Number.isInteger(hourUtc) && hourUtc >= 18 && hourUtc <= 22,
        `${file} schedule ${entry.cron} must run off-peak (18-22 UTC / 01-05 ICT)`
      );
    }
    for (const job of Object.values(workflow.jobs ?? {})) {
      for (const step of job.steps ?? []) {
        if (String(step.uses ?? '').startsWith('actions/cache/save@')) {
          assert.match(
            String(step.if ?? ''),
            /github\.event_name == 'schedule'/u,
            `${file} cache-save step must permit scheduled runs`
          );
        }
      }
    }
  }
});

test('generated native callers use a bounded per-workflow main queue without PROMOTION_PIN_SHAS', async () => {
  const { callerWorkflow } =
    await import('../start-bridge-codemod/ci-templates.mjs');
  const yaml = callerWorkflow({
    app: 'infrastructure',
    rootHost: 'tuturuuu.com',
    packageName: '@tuturuuu/admin',
    closure: [],
    formatPaths: [],
    hasTestScript: true,
  });
  const policy = {
    group: yaml.match(/^  group: (.+)$/mu)[1],
    'cancel-in-progress': yaml.match(/^  cancel-in-progress: (.+)$/mu)[1],
  };
  const file = 'infrastructure-cloudflare.yaml';
  assert.deepEqual(policy, workflows[file].concurrency);
  assertMainBoundedQueue(
    file,
    policy,
    {
      ...context('refs/heads/main', 'a'.repeat(40), 11),
      workflow: workflows[file].name,
      workflow_ref: `tutur3u/platform/.github/workflows/${file}@refs/heads/main`,
    },
    workflows[file]
  );
  const called = {
    ...context('refs/heads/main', 'a'.repeat(40), 11),
    workflow: workflows[file].name,
    workflow_ref:
      'tutur3u/platform/.github/workflows/other.yaml@refs/heads/main',
  };
  assert.equal(concurrencyRun(policy, called).cancel, false);
  assert.notEqual(concurrencyRun(policy, called).group, mainGroupFor(file));
  assert.notEqual(
    concurrencyRun(policy, called).group,
    concurrencyRun(policy, { ...called, run_id: 12 }).group
  );
});

test('every main-push workflow has exactly one documented disposition', () => {
  const actual = Object.keys(workflows).filter((file) =>
    pushesMain(workflows[file])
  );
  for (const [file, reason] of Object.entries(exemptions)) {
    assert.ok(typeof reason === 'string' && reason.trim(), file);
  }
  assert.deepEqual(
    [
      ...mainSupersession,
      ...gatedMainSupersession,
      ...Object.keys(exemptions),
    ].sort(),
    actual.sort()
  );
});

test('main-push inventory resolves branch filters and includes path-filtered runs', () => {
  for (const [on, expected] of [
    ['push', true],
    [['push', 'workflow_dispatch'], true],
    [{ push: { paths: ['scripts/**'] } }, true],
    [{ push: { branches: ['*', '!main'] } }, false],
    [{ push: { branches: ['*', '!main', 'ma*'] } }, true],
    [{ push: { branches: ['main', '!ma*'] } }, false],
    [{ push: { 'branches-ignore': ['prod*'] } }, true],
    [{ push: { 'branches-ignore': ['ma*'] } }, false],
    [{ push: { branches: ['mai+n'] } }, true],
    [{ push: { tags: ['v*'] } }, false],
    [{ push: { branches: ['production'] } }, false],
    [{ workflow_dispatch: null }, false],
  ]) {
    assert.equal(pushesMain({ on }), expected, JSON.stringify(on));
  }
});

test('Security Checks shares one cumulative base across all push scans', () => {
  const { jobs } = workflows['security-checks.yaml'];
  assert.equal(jobs.scope.permissions.actions, 'read');
  assert.equal(
    jobs.scope.outputs.main_base,
    '${{ steps.main_changes.outputs.base_sha }}'
  );
  const main = jobs.scope.steps.find((step) => step.id === 'main_changes');
  assert.equal(main.env.PUSH_BASE, '${{ github.event.before }}');
  assert.equal(
    main.env.SECURITY_TRUSTED_BASE_OVERRIDE,
    '${{ vars.SECURITY_TRUSTED_BASE_OVERRIDE }}'
  );
  assert.equal(
    [
      ...fs
        .readFileSync(path.join(workflowRoot, 'security-checks.yaml'), 'utf8')
        .matchAll(/vars\.SECURITY_TRUSTED_BASE_OVERRIDE\b/gu),
    ].length,
    1
  );
  assert.match(main.if, /github\.event_name == 'push'.*refs\/heads\/main/u);
  assert.match(
    main.run,
    /git show "\$PUSH_BASE:scripts\/ci\/main-supersession\.mjs"/u
  );
  assert.match(main.run, /process\.exit\(1\)/u);
  assert.match(
    main.run,
    /git diff --name-only --no-renames "\$base" "\$GITHUB_SHA"/u
  );
  for (const id of ['definer-guard', 'secrets', 'dependency-audit']) {
    assert.equal(jobs[id].needs, 'scope', id);
    const step = jobs[id].steps.find((step) => step.env?.BASE_SHA);
    assert.match(
      step.env.BASE_SHA,
      /\bneeds\.scope\.outputs\.main_base\b/u,
      id
    );
  }
});

// Pure CI checks in scripts/ci/main-supersession.json (gated publishers are
// covered by main-push-latest-wins.test.js): main pushes share one
// per-workflow non-cancelling group (at most one running and one pending run),
// while production, generated release branches, reruns, dispatches and caller
// invocations keep isolated runs. PR supersession remains active on pull_request.
test('listed main CI bounds main pushes per workflow while isolating evidence runs', () => {
  for (const file of mainSupersession) {
    const workflow = workflows[file];
    assert.ok(workflow, file);
    const { group, 'cancel-in-progress': cancel } = workflow.concurrency;
    const first = { ...context('refs/heads/main'), workflow: workflow.name };
    const later = { ...first, sha: 'later', run_id: 2, run_number: 2 };
    if (releaseEvidencePerSha.has(file) || isMainLaneGate(file)) {
      assert.notEqual(render(group, first), render(group, later), file);
    } else {
      assert.equal(render(group, first), mainGroupFor(file), file);
      assert.equal(render(group, first), render(group, later), file);
    }
    assert.equal(render(cancel, first), false, file);
    assert.equal(render(cancel, later), false, file);
    for (const ref of [
      'refs/heads/production',
      'refs/heads/release-please--branches--production',
    ]) {
      const kept = { ...first, ref };
      assert.equal(render(cancel, kept), false, file);
      assert.notEqual(
        render(group, kept),
        render(group, { ...kept, sha: 'later', run_id: 2 }),
        file
      );
    }
    assert.ok(
      Object.hasOwn(events(workflow), 'workflow_dispatch'),
      `${file} needs workflow_dispatch for release-candidate evidence`
    );
    for (const extra of [
      {
        ref: 'refs/heads/release-candidate/abc',
        event_name: 'workflow_dispatch',
      },
      { event_name: 'workflow_dispatch' },
      { event_name: 'schedule' },
      { run_attempt: 2 },
      ...(protectedCallers[file]
        ? [
            {
              workflow_ref: `tutur3u/platform/.github/workflows/${protectedCallers[file]}@refs/heads/main`,
            },
          ]
        : []),
    ]) {
      const kept = { ...first, ...extra };
      assert.equal(
        render(cancel, kept),
        false,
        `${file} ${JSON.stringify(extra)}`
      );
      assert.notEqual(render(group, kept), render(group, later), file);
      assert.notEqual(
        render(group, kept),
        render(group, { ...kept, run_id: 3 }),
        file
      );
    }
  }
});

test('main supersession restricts environments to read-only main cache jobs', () => {
  for (const file of mainSupersession) {
    let source = fs.readFileSync(path.join(workflowRoot, file), 'utf8');
    for (const [id, job] of Object.entries(workflows[file].jobs)) {
      if (!Object.hasOwn(job, 'environment')) continue;
      assert.ok(
        [
          'turbo-unit-tests.yaml',
          'type-check.yaml',
          'app-builds-affected.yaml',
        ].includes(file),
        file
      );
      assert.ok(['publish-snapshots', 'recover-snapshots'].includes(id), id);
      assert.equal(job.environment, 'turbo-cache-main');
      assert.deepEqual(job.permissions, { contents: 'read' });
      assert.equal(job['runs-on'], 'ubuntu-latest');
      assert.ok(job.if.includes("github.ref == 'refs/heads/main'"));
      assert.ok(job.if.includes("github.repository == 'tutur3u/platform'"));
      assert.ok(job.if.includes("github.event_name == 'workflow_dispatch'"));
    }
    // i18n comments only on PRs. CodeQL writes findings only in register mode,
    // which is reserved for schedules and dispatches.
    if (file === 'main-fast-checks.yaml')
      source = source.replace(/^      pull-requests: write$/m, '');
    if (file === 'security-checks.yaml')
      source = source.replace(/^      security-events: write$/m, '');
    assert.doesNotMatch(source, /:\s*write\b/, file);
  }
});

// Deploy, publish and migration runs keep one run per SHA. A listed workflow
// must not gain a way to publish, directly or through another workflow.
test('main supersession lists no workflow with a publication path', () => {
  const others = fs
    .readdirSync(workflowRoot)
    .filter((name) => /\.ya?ml$/.test(name));
  for (const file of mainSupersession) {
    const source = fs.readFileSync(path.join(workflowRoot, file), 'utf8');
    // Publishing needs a provider credential; without one a run cannot deploy.
    assert.doesNotMatch(source, /secrets\.(CLOUDFLARE|CF_)/, file);
    assert.doesNotMatch(source, /^\s+secrets:\s*inherit\b/m, file);
    for (const other of others) {
      assert.equal(
        fs
          .readFileSync(path.join(workflowRoot, other), 'utf8')
          .includes(`uses: ./.github/workflows/${file}`),
        other === protectedCallers[file],
        `${other} caller policy for ${file}`
      );
    }
    const { name } = workflows[file];
    for (const [other, workflow] of Object.entries(workflows)) {
      const listens =
        events(workflow).workflow_run?.workflows?.includes(name) ?? false;
      if (other === 'main-follow-driver.yaml' && listens) {
        // main-follow-driver.yaml is the pull-model main-follow wake consumer;
        // it never holds Cloudflare credentials, enforces push+main+repo gates,
        // and isolates tag/dispatch inside the main-only release-tagger env.
        const driverSrc = fs.readFileSync(
          path.join(workflowRoot, other),
          'utf8'
        );
        assert.doesNotMatch(driverSrc, /secrets\.(CLOUDFLARE|CF_)/, other);
        assert.match(driverSrc, /workflow_run\.event == 'push'/, other);
        assert.match(
          driverSrc,
          /head_repository\.full_name == github\.repository/,
          other
        );
        assert.match(driverSrc, /environment:\s*release-tagger/, other);
        continue;
      }
      const policy = listens && listenerPolicies[other];
      if (policy) {
        policy(
          workflow,
          fs.readFileSync(path.join(workflowRoot, other), 'utf8')
        );
        continue;
      }
      assert.equal(listens, false, `${other} runs after ${file}`);
    }
  }
});

test('non-evidence E2E, package and mobile build workflows bound main pushes under main-ci-<slug>', () => {
  assert.deepEqual(extraBoundedMainWorkflows, [
    'e2e-tests.yaml',
    'external-internal-packages.yaml',
    'mobile-build-android.yaml',
    'mobile-build-linux.yaml',
  ]);
  for (const file of extraBoundedMainWorkflows) {
    const workflow = workflows[file];
    assert.ok(workflow, file);
    const first = {
      ...context('refs/heads/main', 'a'.repeat(40), 11),
      workflow: workflow.name,
      workflow_ref: `tutur3u/platform/.github/workflows/${file}@refs/heads/main`,
    };
    assertMainBoundedQueue(file, workflow.concurrency, first, workflow);
    if (Object.hasOwn(events(workflow), 'workflow_dispatch')) {
      const dispatch = concurrencyRun(workflow.concurrency, {
        ...first,
        event_name: 'workflow_dispatch',
      });
      assert.equal(dispatch.cancel, false, file);
      assert.notEqual(dispatch.group, mainGroupFor(file), file);
    }
    if (Object.hasOwn(events(workflow), 'pull_request')) {
      const unadmittedRerun = concurrencyRun(workflow.concurrency, {
        ...context(
          'refs/pull/42/merge',
          'a'.repeat(40),
          11,
          'pull_request',
          42
        ),
        workflow: workflow.name,
        run_attempt: 2,
      });
      assert.equal(unadmittedRerun.cancel, false, file);
      assert.ok(unadmittedRerun.group.endsWith('-unadmitted'), file);
    }
  }
});
