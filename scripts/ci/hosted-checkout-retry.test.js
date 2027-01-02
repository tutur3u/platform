const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { evaluateExpression } = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');

for (const [file, id, depth, jobLimit] of [
  ['ci-check.yml', 'check', 0],
  ['turbo-unit-tests.yaml', 'changes', 0],
  ['turbo-unit-tests.yaml', 'root-script-shards', 0],
  ['ci-plan.yaml', 'plan', 0, 5],
  ['oxc-check.yaml', 'lint', 2],
  ['turbo-unit-tests.yaml', 'test-shards-pr', 2, 30],
  ['type-check.yaml', 'type-check-pr', 0, 20],
  ['security-checks.yaml', 'workflow-trust', undefined, 15],
]) {
  test(
    file +
      ' ' +
      id +
      ' retries one failed checkout and verifies its original commit',
    (t) => {
      const job = readWorkflow(file, { raw: true }).jobs[id];
      assert.equal(job['runs-on'], 'ubuntu-latest');
      const [first, reset, retry, verify, next] = job.steps;
      assert.deepEqual(
        [first.id, reset.id, retry.id],
        ['initial_checkout', 'reset_checkout', 'retry_checkout']
      );
      assert.equal(
        job.steps.filter((s) => s.uses?.startsWith('actions/checkout@')).length,
        2
      );
      assert.equal(first['continue-on-error'], true);
      assert.equal(first.if, undefined);
      const planner = id === 'plan';
      for (const step of [reset, retry, verify])
        assert.equal(step['continue-on-error'], planner ? true : undefined);
      assert.equal(verify.if, undefined);
      if (jobLimit) {
        assert.equal(job['timeout-minutes'], jobLimit);
        assert.equal(first['timeout-minutes'], 1);
        if (planner) {
          assert.equal(retry['timeout-minutes'], 2);
          assert.equal(first.with['persist-credentials'], false);
          assert.equal(verify.id, 'verify_checkout');
          assert.deepEqual(
            job.steps.slice(4).map((step) => step.id),
            ['landing', 'workflow_proof', 'main_base', 'select']
          );
          assert.equal(next['continue-on-error'], undefined);
          for (const step of job.steps.slice(6))
            assert.equal(step.if, "steps.verify_checkout.outcome == 'success'");
        } else {
          // The second attempt may use the rest of the original job budget.
          assert.equal(retry['timeout-minutes'], undefined);
        }
      } else {
        assert.equal(first['timeout-minutes'], 2);
        assert.equal(retry['timeout-minutes'], 2);
      }
      assert.equal(first.with['fetch-depth'], depth);
      assert.equal(retry.uses, first.uses);
      assert.deepEqual(retry.with, first.with);
      assert.deepEqual(verify.env, {
        FIRST: '${{ steps.initial_checkout.outcome }}',
        RETRY: '${{ steps.retry_checkout.outcome }}',
      });
      if (id === 'changes') {
        assert.equal(next.id, 'classify');
        assert.equal(next.if, undefined);
      }
      for (const [initial, clean, cancelled, shouldReset, shouldRetry] of [
        ['success', 'skipped', false, false, false],
        ['failure', 'success', false, true, true],
        ['failure', 'failure', false, true, false],
        ['failure', 'skipped', true, false, false],
        ['failure', 'success', true, false, false],
        ['cancelled', 'skipped', true, false, false],
      ]) {
        const enabled = (step) =>
          evaluateExpression(
            step.if.replace('cancelled()', String(cancelled)),
            {
              steps: {
                initial_checkout: { outcome: initial },
                reset_checkout: { outcome: clean },
              },
            }
          );
        assert.equal(enabled(reset), shouldReset);
        assert.equal(enabled(retry), shouldRetry);
      }
      const root = mkdtempSync(join(tmpdir(), 'checkout-retry-'));
      t.after(() => rmSync(root, { recursive: true, force: true }));
      const cwd = join(root, 'workspace');
      mkdirSync(join(cwd, '.git'), { recursive: true });
      writeFileSync(join(cwd, '.git', 'index.lock'), 'lock');
      writeFileSync(join(cwd, 'partial'), 'incomplete');
      const bash = (step, extra = {}) =>
        spawnSync('bash', ['-c', step.run], {
          cwd,
          encoding: 'utf8',
          env: {
            PATH: process.env.PATH,
            RUNNER_ENVIRONMENT: 'github-hosted',
            GITHUB_WORKSPACE: cwd,
            RUNNER_TEMP: root,
            ...extra,
          },
        });
      assert.notEqual(
        bash(reset, { RUNNER_ENVIRONMENT: 'self-hosted' }).status,
        0
      );
      assert.notEqual(bash(reset, { GITHUB_WORKSPACE: root }).status, 0);
      assert.deepEqual(readdirSync(cwd).sort(), ['.git', 'partial']);
      const moved = bash(reset);
      assert.equal(moved.status, 0, moved.stderr);
      assert.equal(moved.stdout.trim(), 'Retrying GitHub-hosted checkout once');
      assert.deepEqual(readdirSync(cwd), []);
      const git = (...args) =>
        execFileSync('git', args, {
          cwd,
          encoding: 'utf8',
          env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' },
        }).trim();
      git('init', '-q');
      git(
        '-c',
        'user.name=fixture',
        '-c',
        'user.email=fixture@example.invalid',
        'commit',
        '--allow-empty',
        '-qm',
        'fixture'
      );
      const sha = git('rev-parse', 'HEAD');
      for (const [FIRST, RETRY, GITHUB_SHA, passes] of [
        ['success', 'skipped', sha, true],
        ['failure', 'success', sha, true],
        ['failure', 'failure', sha, false],
        ['failure', 'skipped', sha, false],
        ['failure', 'success', '0'.repeat(40), false],
        ['success', 'skipped', '0'.repeat(40), false],
      ])
        assert.equal(
          bash(verify, { FIRST, RETRY, GITHUB_SHA }).status === 0,
          passes
        );
    }
  );
}

test('landing planner binds a new branch to the exact fetched base and head', (t) => {
  const steps = readWorkflow('ci-plan.yaml').jobs.plan.steps;
  const landing = steps.find((step) => step.id === 'landing');
  const select = steps.find((step) => step.id === 'select');
  assert.equal(
    select.env.BEFORE_SHA,
    '${{ steps.landing.outputs.base || github.event.before }}'
  );
  const cwd = mkdtempSync(join(tmpdir(), 'landing-range-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.name', 'fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  const commit = () => {
    git('commit', '--allow-empty', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  const base = commit();
  const middle = commit();
  const head = commit();
  git('update-ref', 'refs/remotes/origin/main', base);
  const ref = 'refs/heads/land/' + base + '-' + head;
  for (const [event_name, branch, allowed] of [
    ['push', ref, true],
    ['push', 'refs/heads/main', false],
    ['workflow_dispatch', ref, false],
    ['merge_group', ref, false],
  ]) {
    assert.equal(
      evaluateExpression(landing.if, { github: { event_name, ref: branch } }),
      allowed
    );
  }
  const output = join(cwd, 'output');
  const run = (overrides = {}) =>
    spawnSync('bash', ['-c', landing.run], {
      cwd,
      encoding: 'utf8',
      env: {
        ...env,
        CREATED: 'true',
        BEFORE: '0'.repeat(40),
        AFTER: head,
        GITHUB_SHA: head,
        GITHUB_REF: ref,
        GITHUB_OUTPUT: output,
        ...overrides,
      },
    });
  for (const overrides of [
    { CREATED: 'false' },
    { BEFORE: middle },
    { AFTER: middle },
    { GITHUB_SHA: middle },
    { GITHUB_REF: ref.replace(head, middle) },
    { GITHUB_REF: ref.replace(base, middle) },
    { GITHUB_REF: ref + '/extra' },
  ])
    assert.notEqual(run(overrides).status, 0);
  assert.ok(!readdirSync(cwd).includes('output'));
  const accepted = run();
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(
    require('node:fs').readFileSync(output, 'utf8'),
    'base=' + base + '\n'
  );
  git('update-ref', 'refs/remotes/origin/main', middle);
  assert.notEqual(run().status, 0, 'a newer main invalidates the range');
});
