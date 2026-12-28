import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertSignerAbsent } from '../desktop-canary/signed-trial/run.mjs';
import test from 'node:test';
import expressions from '../ci/github-expression-test-helper.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const workflow = read('../../.github/workflows/desktop-nightly-release.yaml');
const [nightly, canary] = workflow.split('\n  canary-admission:\n');
const [admit, build, sign, approval, withdraw] = canary.split(
  /\n  canary-(?:build|sign|start|approval|withdraw):\n/u
);

test('owner updates require governed opt-in and first-attempt Canary success', () => {
  const gate = approval.match(/^    if: (.+)$/mu)[1];
  const seal = sign.match(/id: seal\n        if: (.+)/u)[1];
  const upload = sign.match(/id: owner_upload\n        if: (.+)/u)[1];
  const vars = {
    CANARY_OWNER_RECEIVER: 'true',
    CANARY_OWNER_ENABLED: 'true',
    CANARY_FEED_REPLACE: 'true',
  };
  const github = {
    repository: 'tutur3u/platform',
    ref: 'refs/heads/main',
    ref_protected: true,
    run_attempt: 1,
    event_name: 'workflow_dispatch',
    sha: 'abc',
  };
  const inputs = { canary: true, expected_sha: 'abc', update_test: false };
  const outputs = { owner: 'evidence', owner_artifact: '42', sha256: 'digest' };
  const needs = {
    'canary-admission': { result: 'success', outputs: { build: 'true' } },
    'canary-build': { result: 'success' },
    'canary-sign': { result: 'success', outputs },
  };
  const steps = { seal: { outcome: 'success', outputs } };
  const run = (condition, changes = {}) =>
    expressions.evaluateExpression(condition, {
      github,
      inputs,
      needs,
      vars,
      steps,
      ...changes,
    });
  for (const step of [gate, seal, upload]) {
    assert.equal(run(step), true);
    assert.equal(run(step, { vars: {} }), false);
    for (const name of Object.keys(vars))
      assert.equal(run(step, { vars: { ...vars, [name]: 'false' } }), false);
    assert.equal(run(step, { github: { ...github, run_attempt: 2 } }), false);
  }
  assert.equal(run(upload, { steps: {} }), false);
  assert.equal(
    run(gate, {
      github: { ...github, event_name: 'schedule' },
      inputs: {},
    }),
    true
  );
  for (const change of [
    { ref: 'refs/heads/other' },
    { ref_protected: false },
    { repository: 'fork/repo' },
    { event_name: 'pull_request' },
    { event_name: 'pull_request_target' },
    { event_name: 'push' },
  ])
    assert.equal(run(gate, { github: { ...github, ...change } }), false);
  for (const change of [
    { canary: false },
    { update_test: true },
    { withdraw_owner: true },
    { expected_sha: 'other' },
  ])
    assert.equal(run(gate, { inputs: { ...inputs, ...change } }), false);
  for (const [name, job] of Object.entries(needs))
    for (const result of ['cancelled', 'failure', 'skipped'])
      assert.equal(
        run(gate, {
          needs: { ...needs, [name]: { ...job, result } },
        }),
        false
      );
  for (const name of Object.keys(outputs))
    assert.equal(
      run(gate, {
        needs: {
          ...needs,
          'canary-sign': {
            result: 'success',
            outputs: { ...outputs, [name]: '' },
          },
        },
      }),
      false
    );

  const stop = withdraw.match(/^    if: (.+)$/mu)[1];
  const request = {
    inputs: { ...inputs, canary: false, withdraw_owner: true },
    vars: {
      CANARY_FEED_REPLACE: 'true',
      CANARY_OWNER_WITHDRAW_ENABLED: 'true',
    },
  };
  assert.equal(run(stop, request), true);
  assert.equal(run(stop, { ...request, vars: {} }), false);
  assert.equal(run(gate, request), false);
  for (const change of [
    { canary: true },
    { signed_trial: true },
    { update_test: true },
    { withdraw_owner: false },
  ])
    assert.equal(
      run(stop, { ...request, inputs: { ...request.inputs, ...change } }),
      false
    );
  for (const event_name of ['schedule', 'pull_request', 'pull_request_target'])
    assert.equal(
      run(stop, { ...request, github: { ...github, event_name } }),
      false
    );
});

test('only the exact encrypted owner artifact reaches the approval job', () => {
  assert.match(approval, /^    environment: desktop-owner-approval$/mu);
  assert.match(withdraw, /^    environment: desktop-owner-withdraw$/mu);
  assert.match(
    approval,
    /^    needs: \[canary-admission, canary-build, canary-sign\]$/mu
  );
  assert.ok(
    sign.includes(
      'owner_artifact: ${{ steps.owner_upload.outputs.artifact-id }}'
    )
  );
  assert.ok(
    approval.includes(
      'artifact-ids: ${{ needs.canary-sign.outputs.owner_artifact }}'
    )
  );
  assert.ok(
    approval.includes('CANARY_EVIDENCE: ${{ needs.canary-sign.outputs.owner }}')
  );
  assert.doesNotMatch(
    sign + build + admit,
    /CANARY_APPROVAL_KEY|CANARY_FEED_TOKEN/u
  );
  assert.doesNotMatch(
    approval + withdraw,
    /APPLE_|MACOS_|SIGNING_AGE_KEY|actions\/cache|node_modules/u
  );
  assert.doesNotMatch(
    withdraw,
    /CANARY_APPROVAL|ci-sign|download-artifact|upload-artifact/u
  );
  const privileged = (job) =>
    job.split('\n      - ').filter((step) => step.includes('secrets.'));
  const steps = privileged(approval);
  assert.equal(steps.length, 2);
  for (const step of steps)
    assert.ok(
      step.includes(
        'CANARY_RELEASE_RECEIPT: ${{ secrets.CANARY_RELEASE_RECEIPT }}'
      )
    );
  assert.match(steps[0], /secrets\.CANARY_APPROVAL_KEY/u);
  assert.doesNotMatch(steps[0], /CANARY_FEED_TOKEN/u);
  assert.match(steps[0], /ci-approval\.mjs approve/u);
  assert.doesNotMatch(steps[1], /CANARY_APPROVAL_KEY/u);
  assert.match(steps[1], /secrets\.CANARY_FEED_TOKEN/u);
  assert.match(steps[1], /ci-approval\.mjs publish/u);
  assert.equal(approval.match(/ci-main\.mjs/gu).length, 2);
  assert.equal(privileged(withdraw).length, 1);
  assert.match(withdraw, /secrets\.CANARY_EXPECTED_HEAD/u);
  assert.match(withdraw, /ci-approval\.mjs withdraw/u);
});
test('signed fixtures run alone on a protected manual dispatch', () => {
  const context = {
    github: {
      repository: 'tutur3u/platform',
      ref: 'refs/heads/main',
      sha: 'head',
      ref_protected: true,
      event_name: 'workflow_dispatch',
      run_attempt: 1,
    },
    inputs: {
      canary: false,
      signed_trial: true,
      expected_sha: 'head',
      update_test: false,
      public_version: '',
    },
    needs: { 'canary-build': { result: 'skipped' } },
  };
  const gate = sign.match(/^    if: (.+)$/mu)[1];
  const evaluate = (expression, change = {}) =>
    expressions.evaluateExpression(expression, { ...context, ...change });
  assert.equal(evaluate(gate), true);
  for (const github of [
    { ref_protected: false },
    { ref: 'refs/heads/other' },
    { event_name: 'schedule' },
    { run_attempt: 2 },
    { sha: 'other' },
    { repository: 'fork/platform' },
  ])
    assert.equal(
      evaluate(gate, { github: { ...context.github, ...github } }),
      false
    );
  for (const inputs of [
    { canary: true },
    { withdraw_owner: true },
    { signed_trial: false },
    { public_version: '1.0.0' },
    { update_test: true },
  ])
    assert.equal(
      evaluate(gate, { inputs: { ...context.inputs, ...inputs } }),
      false
    );
  for (const [, condition] of nightly.matchAll(/^    if: (.+)$/gmu))
    assert.equal(evaluate(condition), false);
  assert.equal(evaluate(admit.match(/^    if: (.+)$/mu)[1]), false);
  const steps = sign.split('\n      - ').slice(3);
  assert.equal(
    steps.filter((step) => step.includes('signed-trial/run.mjs')).length,
    4
  );
  for (const step of steps) {
    if (
      step.includes('signed-trial/run.mjs') ||
      step.startsWith('name: Verify trial source')
    ) {
      assert.match(
        step,
        /if: (?:always\(\) && )?inputs\.signed_trial(?: && |\n)/u
      );
      if (!step.includes('run.mjs sign'))
        assert.doesNotMatch(step, /secrets\./u);
    } else assert.match(step, /if: inputs\.signed_trial != true(?: && |\n)/u);
  }
  assert.match(
    sign,
    /if: always\(\) && inputs\.signed_trial[^\n]+\n        run: node scripts\/desktop-canary\/signed-trial\/run\.mjs clean/u
  );
});

test('trial cleanup refuses a residual signing input even without a trial directory', (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'trial-test-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const root = join(parent, 'trial');
  assertSignerAbsent(root);
  const file = join(parent, 'desktop-signing.p12');
  writeFileSync(file, 'fixture');
  assert.throws(() => assertSignerAbsent(root));
  assert.equal(readFileSync(file, 'utf8'), 'fixture');
});
test('a trial cannot displace a pending withdrawal or scheduled build', () => {
  const group = workflow.match(/^  group: (.+)$/mu)[1];
  const select = (inputs, event_name = 'workflow_dispatch') =>
    expressions.evaluateExpression(group, { inputs, github: { event_name } });
  assert.equal(select({ signed_trial: true }), 'desktop-signed-keychain-trial');
  assert.equal(select({ withdraw_owner: true }), 'desktop-private-canary');
  assert.equal(select({}, 'schedule'), 'desktop-private-canary');
});
