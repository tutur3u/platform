const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { repoRoot } = require('./workflow-config-test-helpers.js');
const {
  evaluateExpression,
  renderTemplate,
} = require('./github-expression-test-helper.js');
const {
  context,
  queuedMainBaselines,
  render,
  workflows,
} = require('./protected-workflow-concurrency-helpers.js');

test('checked-in CodeQL is the only CodeQL configuration and scans every change', () => {
  const workflow = fs.readFileSync(
    path.join(repoRoot, '.github', 'workflows', 'codeql.yml'),
    'utf8'
  );

  // Default setup is not configured; this workflow owns PR, push and the daily
  // scheduled scan (scheduled through security-checks.yaml, the only timer).
  // Protected push triggers stay active so vercel-production's codeql-coverage
  // gate, beta-release, meet-standalone-release and codeql-push-scope keep
  // valid main scan evidence.
  assert.match(workflow, /\n {2}workflow_dispatch:\n/);
  assert.match(workflow, /\n {2}pull_request:\n/);
  assert.match(
    workflow,
    /\n {2}push:\n {4}branches:\n {6}- main\n {2}[a-z_]+:/
  );
  assert.match(workflow, /\n {2}workflow_call:\n/);
  assert.doesNotMatch(workflow, /\n {2}schedule:/);
  assert.doesNotMatch(workflow, /pull_request_target:/);
  assert.match(workflow, /queries: security-extended/);
  // No ci-check switchboard: its selectors run from the PR checkout and could
  // skip the scan (REV-6456-9); the scope job uses base-commit selectors.
  assert.doesNotMatch(workflow, /^ {2}check-ci:/m);
  assert.doesNotMatch(workflow, /ci-check\.yml/);
  assert.match(
    workflow,
    /node "\$gate" "\$RUNNER_TEMP\/codeql-sarif" "\$CATEGORY"/
  );

  const config = fs.readFileSync(path.join(repoRoot, 'tuturuuu.ts'), 'utf8');
  assert.doesNotMatch(config, /['"]codeql\.yml['"]\s*:/);
  const switchboard = fs.readFileSync(
    path.join(repoRoot, 'tuturuuu.ci.ts'),
    'utf8'
  );
  assert.doesNotMatch(switchboard, /'codeql\.yml'/);
  assert.doesNotMatch(switchboard, /'security-checks\.yaml'/);
});

test('CodeQL coalesces pending main pushes without cancelling active runs while isolating production, reruns and dispatches', () => {
  const policy = workflows['codeql.yml'].concurrency;
  const first = {
    ...context('refs/heads/main', 'a'.repeat(40), 11),
    workflow: 'CodeQL Manual Fallback',
  };
  const second = {
    ...context('refs/heads/main', 'b'.repeat(40), 22),
    workflow: 'CodeQL Manual Fallback',
  };
  assert.equal(render(policy.group, first), 'main-ci-codeql');
  assert.equal(render(policy.group, second), 'main-ci-codeql');
  assert.equal(queuedMainBaselines.has('codeql.yml'), false);
  assert.equal(render(policy['cancel-in-progress'], first), false);
  assert.equal(render(policy['cancel-in-progress'], second), false);
  const production = { ...first, ref: 'refs/heads/production' };
  assert.notEqual(render(policy.group, production), 'main-ci-codeql');
  assert.notEqual(
    render(policy.group, production),
    render(policy.group, { ...production, sha: 'b'.repeat(40), run_id: 22 })
  );
  assert.equal(render(policy['cancel-in-progress'], production), false);
  const pull = {
    ...context('refs/pull/7/merge', 'c'.repeat(40), 3, 'pull_request', 7),
    workflow: 'CodeQL Manual Fallback',
  };
  assert.equal(render(policy['cancel-in-progress'], pull), true);
  assert.notEqual(render(policy.group, pull), render(policy.group, first));
  // Reruns, dispatches and reusable calls keep their own immutable slot.
  const rerun = { ...first, run_attempt: 2 };
  assert.notEqual(render(policy.group, rerun), render(policy.group, first));
  assert.equal(render(policy['cancel-in-progress'], rerun), false);
  const dispatch = {
    ...context('refs/heads/main', 'c'.repeat(40), 33, 'workflow_dispatch'),
    workflow: 'CodeQL Manual Fallback',
  };
  assert.notEqual(render(policy.group, dispatch), render(policy.group, first));
  const called = { ...first, workflow: 'Security Checks' };
  assert.notEqual(render(policy.group, called), 'main-ci-codeql');
});

test('every protected push and dispatch runs the new-high gate', () => {
  const steps = workflows['codeql.yml'].jobs.analyze.steps;
  const gate = steps.find(
    ({ name }) => name === 'Fail on new high or critical results'
  );
  for (const event_name of ['push', 'workflow_dispatch']) {
    for (const branch of ['main', 'production']) {
      const github = { event_name, ref: 'refs/heads/' + branch };
      assert.equal(evaluateExpression(gate.if, { github }), true, branch);
    }
  }
  assert.equal(gate['continue-on-error'], undefined);
  assert.match(
    gate.run,
    /EVENT_NAME" = workflow_dispatch[^\n]*\n\s*trusted="HEAD"/u
  );
});

test('protected analysis keeps SARIF local until the gate has checked the baseline', () => {
  const steps = workflows['codeql.yml'].jobs.analyze.steps;
  const analysis = steps.find(({ name }) => name === 'Perform CodeQL analysis');
  const gate = steps.find(
    ({ name }) => name === 'Fail on new high or critical results'
  );
  const upload = steps.find(
    ({ name }) => name === 'Upload main CodeQL results'
  );
  assert.ok(steps.indexOf(analysis) < steps.indexOf(gate));
  assert.ok(steps.indexOf(gate) < steps.indexOf(upload));
  assert.match(upload.if, /^\(success\(\) \|\| failure\(\)\) &&/u);
  for (const event_name of ['push', 'workflow_dispatch']) {
    for (const branch of ['main', 'production']) {
      const github = { event_name, ref: 'refs/heads/' + branch };
      assert.equal(
        renderTemplate(analysis.with.upload, { github }),
        'never',
        branch
      );
      for (const config of ['', '{"paths":["scripts"]}']) {
        assert.equal(
          evaluateExpression(upload.if, {
            github,
            steps: { config: { outputs: { config } } },
          }),
          branch === 'main' && config === '',
          branch + ' ' + event_name
        );
      }
    }
  }
});

test('queue scans keep SARIF local and fail without a real comparison', () => {
  const { spawnSync } = require('node:child_process');
  const { tmpdir } = require('node:os');
  const steps = workflows['codeql.yml'].jobs.analyze.steps;
  const [, , , analysis, gate, upload, guard] = steps;
  const context = {
    github: {
      event_name: 'merge_group',
      ref: 'refs/heads/gh-readonly-queue/main/test',
    },
    needs: { scope: { outputs: {} } },
    steps: { config: { outputs: { config: '' } } },
  };
  assert.equal(renderTemplate(analysis.with.upload, context), 'never');
  assert.equal(evaluateExpression(upload.if, context), false);
  assert.equal(evaluateExpression(gate.if, context), true);
  assert.equal(evaluateExpression(guard.if, context), true);
  assert.match(guard.if, /always\(\)/);
  assert.equal(analysis.id, 'analyze');
  assert.equal(guard.env.ANALYSIS, '${{ steps.analyze.outcome }}');
  assert.equal(gate.id, 'compare');
  assert.equal(guard.env.OUTCOME, '${{ steps.compare.outcome }}');
  assert.equal(guard.env.COMPARED, '${{ steps.compare.outputs.compared }}');
  assert.equal(guard['continue-on-error'], undefined);
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'queue-codeql-'));
  const output = path.join(dir, 'output');
  const folder = path.join(dir, 'codeql-sarif');
  const file = path.join(folder, 'input.sarif');
  const sha = 'a'.repeat(40);
  const baseline = 'b'.repeat(40);
  const env = {
    PATH: process.env.PATH,
    EVENT_NAME: 'merge_group',
    BASELINE_REF: 'refs/heads/main',
    CATEGORY: '/language:javascript-typescript',
    QUEUE_BASE_SHA: sha,
    GITHUB_SHA: 'd'.repeat(40),
    RUNNER_TEMP: dir,
    GITHUB_OUTPUT: output,
  };
  const stub = `git() {
    case "$1" in
      cat-file) test "$3" = "$QUEUE_BASE_SHA^{commit}" || test "$3" = "$QUEUE_BASE_SHA:scripts/ci/codeql-new-alerts.js" ;;
      merge-base) test "$3" = "$QUEUE_BASE_SHA" && test "$4" = HEAD ||
        { test "$3" = "${baseline}" && test "$4" = "$QUEUE_BASE_SHA"; } ;;
      rev-list) echo 3 ;;
      rev-parse) echo "$ACTUAL" ;;
      show) test "$2" = "$QUEUE_BASE_SHA:scripts/ci/codeql-new-alerts.js" || return 1
        printf '%s' "$SOURCE" ;;
      *) return 1 ;;
    esac
  }`;
  const summary = `compared ${baseline} ${env.GITHUB_SHA} ${env.CATEGORY} 0`;
  const clean = JSON.stringify({
    runs: [{ tool: { driver: { name: 'CodeQL' } }, results: [] }],
  });
  const pass = 'console.log(' + JSON.stringify(summary) + ')';
  try {
    fs.mkdirSync(folder);
    for (const [label, base, input, source, ok] of [
      ['missing base', '', clean, pass, false],
      ['wrong checkout', sha, clean, pass, false],
      ['wrong head', sha, clean, pass.replace(env.GITHUB_SHA, sha), false],
      [
        'wrong category',
        sha,
        clean,
        pass.replace(env.CATEGORY, '/language:python'),
        false,
      ],
      ['nonzero count', sha, clean, pass.replace(' 0"', ' 1"'), false],
      ['failed command', sha, clean, pass + ';process.exitCode=1', false],
      ['no comparison', sha, clean, '', false],
      [
        'no baseline',
        sha,
        clean,
        'console.log(' +
          JSON.stringify(summary.replace(baseline, 'none')) +
          ')',
        false,
      ],
      [
        'unrelated baseline',
        sha,
        clean,
        'console.log(' +
          JSON.stringify(summary.replace(baseline, 'c'.repeat(40))) +
          ')',
        false,
      ],
      [
        'new alert',
        sha,
        clean,
        'console.error("private-result");process.exitCode=1',
        false,
      ],
      [
        'clean',
        sha,
        clean,
        'console.log(' + JSON.stringify(summary) + ')',
        true,
      ],
    ]) {
      fs.writeFileSync(output, '');
      fs.rmSync(file, { force: true });
      if (input !== null) fs.writeFileSync(file, input);
      const result = spawnSync('bash', ['-c', stub + '\n' + gate.run], {
        env: {
          ...env,
          QUEUE_BASE_SHA: base,
          SOURCE: source,
          ACTUAL: label === 'wrong checkout' ? sha : env.GITHUB_SHA,
        },
        encoding: 'utf8',
      });
      assert.equal(result.status === 0, ok, label);
      if (ok)
        assert.match(result.stdout, /distance 3, new high or critical count 0/);
      assert.doesNotMatch(result.stdout + result.stderr, /private-result/);
      assert.equal(
        fs.readFileSync(output, 'utf8'),
        ok ? 'compared=true\n' : '',
        label
      );
    }
    for (const [OUTCOME, COMPARED, ok, ANALYSIS = 'success'] of [
      ['success', 'true', false, 'skipped'],
      ['success', 'true', false, 'failure'],
      ['skipped', '', false],
      ['failure', 'true', false],
      ['success', '', false],
      ['success', 'true', true],
    ]) {
      const result = spawnSync('bash', ['-c', guard.run], {
        env: { ...env, OUTCOME, COMPARED, ANALYSIS },
      });
      assert.equal(result.status === 0, ok, OUTCOME);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('changes to the scanner verify every language on the PR runner', () => {
  const { execFileSync } = require('node:child_process');
  const { tmpdir } = require('node:os');
  const { scope, analyze } = workflows['codeql.yml'].jobs;
  const select = scope.steps.find((step) => step.id === 'scope');
  const verify = analyze.steps.find(
    (step) => step.name === 'Verify local CodeQL report shape'
  );
  assert.equal(
    scope.outputs.verify_reports,
    '${{ steps.scope.outputs.verify_reports }}'
  );
  assert.equal(verify['continue-on-error'], undefined);
  assert.equal(verify.env.BASE, '${{ github.event.pull_request.base.sha }}');
  assert.match(
    verify.run,
    /git show "\$BASE:scripts\/ci\/codeql-new-alerts\.js"/
  );
  assert.match(
    verify.run,
    /requireComplete\(report, category, GITHUB_SHA, true\)/
  );
  for (const event_name of ['pull_request', 'merge_group', 'push']) {
    assert.equal(
      evaluateExpression(verify.if, {
        github: { event_name },
        needs: { scope: { outputs: { verify_reports: 'true' } } },
      }),
      event_name === 'pull_request'
    );
  }
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'scope-'));
  try {
    const changed = path.join(dir, 'changed');
    const output = path.join(dir, 'out');
    fs.writeFileSync(changed, '.github/workflows/codeql.yml\n');
    execFileSync('bash', ['-c', select.run], {
      env: {
        PATH: process.env.PATH,
        AVAILABLE: 'true',
        EVENT_NAME: 'pull_request',
        CHANGED_FILES_FILE: changed,
        GITHUB_OUTPUT: output,
      },
    });
    const lines = fs.readFileSync(output, 'utf8').split('\n');
    assert.ok(lines.includes('verify_reports=true'));
    assert.ok(
      lines.includes(
        'codeql_languages=["actions","javascript-typescript","python"]'
      )
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
