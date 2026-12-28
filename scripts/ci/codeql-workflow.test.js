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
      const needs = { scope: { outputs: { manual: branch } } };
      assert.equal(
        evaluateExpression(gate.if, { github, needs }),
        true,
        branch
      );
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
      const needs = { scope: { outputs: { manual: branch } } };
      assert.equal(
        renderTemplate(analysis.with.upload, { github, needs }),
        'never',
        branch
      );
      for (const config of ['', '{"paths":["scripts"]}']) {
        assert.equal(
          evaluateExpression(upload.if, {
            github,
            needs,
            steps: { config: { outputs: { config } } },
          }),
          branch === 'main' && config === '',
          branch + ' ' + event_name
        );
      }
    }
  }
});

test('manual refs require exact spelling and candidate ancestry before selecting scripts', () => {
  const { execFileSync } = require('node:child_process');
  const { tmpdir } = require('node:os');
  const jobs = workflows['codeql.yml'].jobs;
  const loader = jobs.scope.steps.find((step) => step.id === 'trusted_scope');
  const selector = jobs.scope.steps.find((step) => step.id === 'scope');
  const report = jobs['manual-verdict'];
  const [, , , analysis, gate, upload] = jobs.analyze.steps;
  const sha = 'a'.repeat(40);
  const candidate = 'refs/heads/release-candidate/' + sha;
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'manual-scan-'));
  const output = path.join(dir, 'output');
  try {
    for (const [ref, ancestor, expected] of [
      ['refs/heads/main', false, 'main'],
      ['refs/heads/production', false, 'production'],
      [candidate, true, 'candidate'],
      [candidate, false, 'unjudged'],
      [candidate.toUpperCase(), true, 'unjudged'],
      ['refs/heads/release-candidate/' + 'b'.repeat(40), true, 'unjudged'],
      ['refs/heads/release-candidate/test', true, 'unjudged'],
      ['refs/heads/Main', false, 'unjudged'],
      ['refs/heads/Production', false, 'unjudged'],
      ['refs/heads/topic', false, 'unjudged'],
      ['refs/tags/test', false, 'unjudged'],
    ]) {
      fs.writeFileSync(output, '');
      const env = {
        PATH: process.env.PATH,
        GITHUB_REF: ref,
        GITHUB_SHA: sha,
        EVENT_NAME: 'workflow_dispatch',
        RUNNER_TEMP: dir,
        GITHUB_OUTPUT: output,
      };
      const stub = `git() {
        if [ "$1" = merge-base ]; then
          test "$*" = "merge-base --is-ancestor $GITHUB_SHA refs/remotes/origin/main" && ${ancestor}
        else
          echo attempted >> "$RUNNER_TEMP/access"
          return 1
        fi
      }`;
      fs.rmSync(path.join(dir, 'access'), { force: true });
      execFileSync('bash', ['-c', stub + '\n' + loader.run], { env });
      const lines = fs.readFileSync(output, 'utf8').split('\n');
      assert.ok(lines.includes('manual=' + expected), ref);
      const judged = expected !== 'unjudged';
      if (!judged) {
        assert.equal(fs.existsSync(path.join(dir, 'access')), false);
        assert.ok(lines.includes('available=false'));
        execFileSync('bash', ['-c', selector.run], {
          env: { ...env, AVAILABLE: 'false' },
        });
        const matrix = fs.readFileSync(output, 'utf8');
        assert.match(matrix, /^codeql=true$/m);
        assert.ok(
          matrix.includes(
            'codeql_languages=["actions","javascript-typescript","python"]'
          )
        );
      }
      for (const run of [undefined, 'false', 'true']) {
        const context = {
          github: { event_name: 'workflow_dispatch', ref },
          needs: { scope: { outputs: { manual: expected, run } } },
          steps: { config: { outputs: { config: '' } } },
        };
        assert.equal(evaluateExpression(report.if, context), !judged);
        assert.equal(evaluateExpression(gate.if, context), judged);
        assert.equal(
          renderTemplate(analysis.with.upload, context),
          judged ? 'never' : 'always'
        );
        assert.equal(
          evaluateExpression(upload.if, context),
          expected === 'main'
        );
      }
    }
    assert.deepEqual(report.needs, ['scope', 'analyze']);
    assert.match(report.if, /always\(\)/);
    assert.equal(report['continue-on-error'], undefined);
    assert.match(report.steps[0].run, /::error::CodeQL scan not judged/);
    assert.match(report.steps[0].run, /exit 1\s*$/u);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
