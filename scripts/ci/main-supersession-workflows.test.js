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
  mainSupersession,
  pushesMain,
  render,
  workflows,
} = require('./protected-workflow-concurrency-helpers');
const exemptions = require('./main-supersession-exemptions.json');

const workflowRoot = path.resolve(__dirname, '../../.github/workflows');
const protectedCallers = {
  'chat-cloudflare.yaml': 'satellite-workers-production.yaml',
  'cms-cloudflare.yaml': 'satellite-workers-production.yaml',
  'forms-cloudflare.yaml': 'satellite-workers-production.yaml',
  'inventory-cloudflare.yaml': 'satellite-workers-production.yaml',
  'learn-cloudflare.yaml': 'serving-workers-production.yaml',
  'lms-cloudflare.yaml': 'serving-workers-production.yaml',
  'mail-calendar-tasks-builds.yaml': 'tasks-cloudflare.yaml',
  'marketing-cloudflare.yaml': 'satellite-workers-production.yaml',
  'nova-cloudflare.yaml': 'serving-workers-production.yaml',
  'pay-cloudflare.yaml': 'satellite-workers-production.yaml',
  'rewise-cloudflare.yaml': 'satellite-workers-production.yaml',
  'shortener-cloudflare.yaml': 'satellite-workers-production.yaml',
  'storefront-cloudflare.yaml': 'satellite-workers-production.yaml',
  'teach-cloudflare.yaml': 'serving-workers-production.yaml',
  'tools-cloudflare.yaml': 'serving-workers-production.yaml',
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

function assertMainPreservation(file, policy, first) {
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
  for (const ref of [
    'refs/heads/production',
    'refs/heads/release-please--branches--production',
  ]) {
    const protectedRun = concurrencyRun(policy, { ...first, ref });
    assert.equal(protectedRun.cancel, false, file);
    assert.notEqual(
      concurrencyRun(policy, { ...next, ref }).group,
      protectedRun.group,
      file
    );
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

for (const file of mainSupersession) {
  test(`${file} preserves every main push without PROMOTION_PIN_SHAS`, () => {
    const workflow = workflows[file];
    assertMainPreservation(file, workflow.concurrency, {
      ...context('refs/heads/main', 'a'.repeat(40), 11),
      workflow: workflow.name,
      workflow_ref: `tutur3u/platform/.github/workflows/${file}@refs/heads/main`,
    });
  });
}

test('generated native callers preserve every main push without PROMOTION_PIN_SHAS', async () => {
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
  assertMainPreservation(`generated ${file}`, policy, {
    ...context('refs/heads/main', 'a'.repeat(40), 11),
    workflow_ref: `tutur3u/platform/.github/workflows/${file}@refs/heads/main`,
  });
  const called = {
    ...context('refs/heads/main', 'a'.repeat(40), 11),
    workflow_ref:
      'tutur3u/platform/.github/workflows/other.yaml@refs/heads/main',
  };
  assert.equal(concurrencyRun(policy, called).cancel, false);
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
    [...mainSupersession, ...Object.keys(exemptions)].sort(),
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

// Pure CI checks in scripts/ci/main-supersession.json: every main push keeps
// its own sha/run_id/attempt group with cancel-in-progress false, while
// production, generated release branches, reruns and dispatches keep their own
// runs. PR supersession remains active on pull_request events.
test('listed main CI preserves every main push and evidence run', () => {
  for (const file of mainSupersession) {
    const workflow = workflows[file];
    assert.ok(workflow, file);
    const { group, 'cancel-in-progress': cancel } = workflow.concurrency;
    const first = { ...context('refs/heads/main'), workflow: workflow.name };
    const later = { ...first, sha: 'later', run_id: 2 };
    assert.notEqual(render(group, first), render(group, later), file);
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

test('main supersession admits no publication permissions or environments', () => {
  for (const file of mainSupersession) {
    let source = fs.readFileSync(path.join(workflowRoot, file), 'utf8');
    assert.doesNotMatch(source, /^\s+environment:/m, file);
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
      assert.equal(listens, false, `${other} runs after ${file}`);
    }
  }
});
