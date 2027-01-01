import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertSignerAbsent } from '../desktop-canary/signed-trial/run.mjs';
import {
  admit as admitSource,
  checkMain,
  shouldBuild,
  verifyProgression,
} from '../desktop-canary/ci-main.mjs';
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
  const overridden = { ...vars, CANARY_CLOCK_ENABLED: 'true' };
  const admission = admit.match(/^    if: (.+)$/mu)[1];
  for (const condition of [admission, gate]) {
    assert.equal(run(condition, { vars: overridden }), false);
    assert.equal(
      run(condition, {
        vars: overridden,
        inputs: { ...inputs, canary_clock: true },
      }),
      true
    );
  }
  assert.equal(
    run(admission, {
      vars: { ...overridden, CANARY_OWNER_ENABLED: 'false' },
    }),
    true
  );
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
  const signing = sign.split('\n      - ');
  assert.ok(
    signing.some(
      (step) =>
        step.includes('id: inspect-receiver\n') &&
        step.includes('ci-sign.mjs inspect')
    )
  );
  assert.equal(workflow.match(/CANARY_DEVICE_SHA256:/gu).length, 1);
  assert.equal(workflow.match(/CANARY_SIGNED_ENGINE_SHA256:/gu).length, 1);
  const engineSum =
    'CANARY_SIGNED_ENGINE_SHA256: ${{ steps.sign.outputs.engine_sha256 }}';
  assert.ok(
    signing.some(
      (step) => step.includes('id: seal\n') && step.includes(engineSum)
    )
  );
  assert.ok(
    signing.some(
      (step) =>
        step.includes('ci-sign.mjs sign') &&
        step.includes(
          'CANARY_DEVICE_SHA256: ${{ steps.inspect-receiver.outputs.device_sha256 }}'
        )
    )
  );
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
    /CANARY_APPROVAL_KEY|CANARY_FEED_WRITE_KEY/u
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
  assert.equal(steps.length, 3);
  assert.doesNotMatch(workflow, /CANARY_RELEASE_RECEIPT|CANARY_FEED_TOKEN/);
  assert.match(steps[0], /ci-approval\.mjs current/);
  assert.match(steps[1], /secrets\.CANARY_APPROVAL_KEY/);
  assert.doesNotMatch(steps[1], /CANARY_FEED_WRITE_KEY/);
  assert.match(steps[1], /ci-approval\.mjs approve/);
  for (const step of [steps[0], steps[2], withdraw]) {
    assert.doesNotMatch(step, /CANARY_APPROVAL_KEY/);
    assert.match(step, /secrets\.CANARY_FEED_WRITE_KEY/);
    assert.match(step, /secrets\.CANARY_FEED_HOST_KEY/);
  }
  for (const step of steps.slice(1))
    assert.ok(
      step.includes('CANARY_CHECKED_HEAD: ${{ steps.current.outputs.head }}')
    );
  assert.match(steps[2], /ci-approval\.mjs publish/);
  assert.equal(approval.match(/ci-main\.mjs/gu).length, 3);
  assert.ok(
    build.includes('ref: ${{ needs.canary-admission.outputs.source }}')
  );
  for (const job of [build, sign, approval]) {
    assert.ok(
      job.includes(
        job === sign
          ? 'ref: ${{ inputs.signed_trial && github.sha || needs.canary-admission.outputs.source }}'
          : 'ref: ${{ needs.canary-admission.outputs.source }}'
      )
    );
    assert.ok(job.includes('test "$(git rev-parse HEAD)" = "$CANARY_SOURCE"'));
  }
  for (const job of [build, sign, approval])
    assert.ok(
      job.includes(
        'CANARY_SOURCE: ${{ needs.canary-admission.outputs.source }}'
      )
    );
  assert.equal(privileged(withdraw).length, 1);
  assert.match(withdraw, /secrets\.CANARY_EXPECTED_HEAD/u);
  assert.match(withdraw, /ci-approval\.mjs withdraw/u);
});

test('only confirmed delivery counts and uncertain writes require reconciliation', async () => {
  const sha = 'f'.repeat(40);
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_SHA: sha,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_RUN_ID: '44',
    CANARY_OWNER_RECEIVER: 'true',
    CANARY_FEED_REPLACE: 'true',
    CANARY_OWNER_ENABLED: 'true',
  };
  const clock = {
    ...env,
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    CANARY_CLOCK: 'true',
    CANARY_CLOCK_ENABLED: 'true',
    CANARY_EXPECTED_SHA: sha,
    CANARY_PUBLIC_VERSION: '',
  };
  for (const change of [
    { CANARY_CLOCK_ENABLED: 'false' },
    { CANARY_OWNER_ENABLED: 'false' },
    { CANARY_EXPECTED_SHA: 'other' },
    { CANARY_PUBLIC_VERSION: '1.0.0' },
    { GITHUB_RUN_ATTEMPT: '2' },
  ])
    await assert.rejects(
      admitSource({ ...clock, ...change }, () => assert.fail()),
      /pinned main/
    );
  const read =
    (conclusion, assisted = false) =>
    async (path) => {
      if (path === 'branches/main')
        return { name: 'main', protected: true, commit: { sha } };
      if (path.startsWith('actions/workflows/'))
        return {
          total_count: assisted ? 3 : 2,
          workflow_runs: [
            { id: 44 },
            ...(assisted
              ? [
                  {
                    id: 45,
                    head_sha: sha,
                    head_branch: 'main',
                    status: 'completed',
                  },
                ]
              : []),
            { id: 43, head_sha: sha, head_branch: 'main', status: 'completed' },
          ],
        };
      const id = path.includes('/45/') ? 45 : 43;
      assert.equal(path, `actions/runs/${id}/attempts/1/jobs?per_page=100`);
      const original = {
        run_id: id,
        head_sha: sha,
        run_attempt: 1,
        status: 'completed',
      };
      if (id === 45)
        return {
          total_count: 2,
          jobs: [
            {
              ...original,
              name: 'canary-sign',
              conclusion: 'success',
              steps: [
                {
                  name: 'Verify the signed ZIP and encrypt for one device',
                  conclusion: 'skipped',
                },
              ],
            },
            { ...original, name: 'canary-approval', conclusion: 'skipped' },
          ],
        };
      return {
        total_count: 2,
        jobs: [
          {
            ...original,
            name: 'canary-sign',
            conclusion: 'success',
            steps: [
              { name: 'Record Canary source ' + sha, conclusion: 'success' },
              {
                name: 'Verify the signed ZIP and encrypt for one device',
                conclusion: 'success',
              },
            ],
          },
          {
            ...original,
            name: 'canary-approval',
            conclusion,
            steps: [
              {
                name: 'Revalidate the offer and replace only the private feed snapshot',
                conclusion,
              },
            ],
          },
        ],
      };
    };
  for (const key of [
    'CANARY_CLOCK_ENABLED',
    'CANARY_OWNER_ENABLED',
    'CANARY_OWNER_RECEIVER',
    'CANARY_FEED_REPLACE',
    'CANARY_FEED_BOOTSTRAP',
    'CANARY_OWNER_WITHDRAW_ENABLED',
  ]) {
    assert.ok(admit.includes(key + ': ${{ vars.' + key + ' }}'));
    for (const value of ['True', ' true', '1', 'FALSE', 'true ']) {
      for (const event of ['workflow_dispatch', 'schedule'])
        await assert.rejects(
          shouldBuild(
            { ...env, GITHUB_EVENT_NAME: event, [key]: value },
            assert.fail
          ),
          new RegExp('Invalid ' + key)
        );
    }
  }
  await assert.rejects(
    checkMain(
      {
        ...env,
        CANARY_OWNER_RECEIVER: 'True',
        CANARY_PREVIOUS_SOURCE: sha,
        CANARY_SOURCE: sha,
        GITHUB_JOB: 'canary-approval',
      },
      assert.fail
    ),
    /Invalid CANARY_OWNER_RECEIVER/
  );
  for (const value of [undefined, '', 'false'])
    assert.equal(
      await shouldBuild(
        {
          ...env,
          GITHUB_EVENT_NAME: 'workflow_dispatch',
          CANARY_OWNER_ENABLED: value,
          CANARY_OWNER_RECEIVER: value,
          CANARY_FEED_REPLACE: value,
        },
        read('success')
      ),
      true
    );
  for (const key of ['CANARY_OWNER_RECEIVER', 'CANARY_FEED_REPLACE'])
    await assert.rejects(
      shouldBuild({ ...env, [key]: 'false' }, read('success')),
      /Incomplete owner delivery settings/
    );
  const empty =
    (attempt, conclusion = 'cancelled') =>
    async (path) => {
      if (path.includes('/45/')) return { total_count: 0, jobs: [] };
      const result = await read('success', true)(path);
      if (result.workflow_runs)
        Object.assign(result.workflow_runs[1], {
          run_attempt: attempt,
          conclusion,
        });
      return result;
    };
  assert.equal(await shouldBuild(env, empty(1)), false);
  for (const history of [empty(2), empty(1, 'success'), empty(undefined)])
    await assert.rejects(shouldBuild(env, history), /Reconcile original/);
  for (const assisted of [false, true]) {
    assert.equal(await shouldBuild(env, read('skipped', assisted)), true);
    await assert.rejects(
      shouldBuild(env, read('failure', assisted)),
      /Reconcile/
    );
    assert.equal(await shouldBuild(env, read('success', assisted)), false);
  }
  const change = (mutate) => async (path) => {
    const result = await read('failure', true)(path);
    if (path.includes('/43/')) mutate(result.jobs[1]);
    return result;
  };
  assert.equal(
    await shouldBuild(
      env,
      change((job) => {
        job.steps[0].conclusion = 'skipped';
      })
    ),
    true
  );
  await assert.rejects(
    shouldBuild(
      env,
      change((job) => {
        delete job.steps;
      })
    ),
    /Reconcile/
  );
  assert.equal(
    await shouldBuild(
      env,
      change((job) => {
        job.conclusion = 'skipped';
        delete job.steps;
      })
    ),
    true
  );
  const active = (attempt, conclusion) => async (path) => {
    const result = await read(conclusion, true)(path);
    if (result.workflow_runs)
      Object.assign(result.workflow_runs.at(-1), {
        run_attempt: attempt,
        status: 'in_progress',
      });
    return result;
  };
  for (const attempt of [undefined, null, 0, -1, 1.5, '2', 2 ** 53])
    await assert.rejects(
      shouldBuild(env, active(attempt, 'success')),
      /Reconcile unknown Canary attempt/
    );
  assert.equal(await shouldBuild(env, active(1, 'failure')), true);
  assert.equal(await shouldBuild(env, active(2, 'success')), false);
  await assert.rejects(
    shouldBuild(env, active(2, 'failure')),
    /Reconcile uncertain/
  );
  for (const duplicate of [false, true])
    await assert.rejects(
      shouldBuild(env, async (path) => {
        const result = await read('success', true)(path);
        if (path.includes('/43/')) {
          if (duplicate) result.jobs.push(result.jobs[0]);
          else result.jobs.shift();
          result.total_count = result.jobs.length;
        }
        return result;
      }),
      duplicate ? /Reconcile original/ : /Reconcile missing signer/
    );
  for (const invalid of [
    { run_id: 45 },
    { head_sha: 'a'.repeat(40) },
    { status: 'in_progress' },
    { run_attempt: 2 },
  ]) {
    await assert.rejects(
      shouldBuild(
        env,
        change((job) =>
          Object.assign(job, invalid, { conclusion: 'skipped', steps: [] })
        )
      ),
      /Reconcile original/
    );
  }
  for (const status of ['failure', 'cancelled'])
    await assert.rejects(shouldBuild(env, read(status)), /Reconcile/);
  assert.equal(await shouldBuild(clock, read('success')), false);
  assert.equal(await shouldBuild(env, read('success')), false);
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
    { canary_clock: true },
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
  assert.match(sign, /CANARY_OWNER_RECEIVER: 'false'/u);
  const steps = sign
    .split('\n      - ')
    .slice(2)
    .filter((step) => !step.startsWith('uses: actions/setup-node@'));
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
  const run = expressions.evaluateExpression;
  const select = (inputs, event_name = 'workflow_dispatch', vars = {}) =>
    run(group, { inputs, github: { event_name }, vars });
  const vars = { CANARY_CLOCK_ENABLED: 'true' };
  assert.equal(select({}, 'schedule', vars), 'desktop-suppressed-schedule');
  const inputs = { canary: true, canary_clock: true };
  const dispatch = select(inputs, 'workflow_dispatch', vars);
  assert.equal(dispatch, 'desktop-private-canary');
  const marker = admit.match(/- name: (.+)/u)[1];
  assert.equal(run(marker, { inputs }), 'Reserve Canary clock slot');
  assert.equal(run(marker, { inputs: {} }), 'Verify Canary admission');
  assert.equal(select({ signed_trial: true }), 'desktop-signed-keychain-trial');
  assert.equal(select({ withdraw_owner: true }), 'desktop-private-canary');
  assert.equal(select({}, 'schedule'), 'desktop-suppressed-schedule');
  assert.equal(
    select({}, 'schedule', { CANARY_SCHEDULE_ENABLED: 'true' }),
    'desktop-private-canary'
  );
});

test('a verified receiver requires strict advancement from the prior source', async () => {
  const prior = 'a'.repeat(40);
  const source = 'b'.repeat(40);
  const env = {
    CANARY_OWNER_RECEIVER: 'true',
    CANARY_PREVIOUS_SOURCE: prior,
    CANARY_SOURCE: source,
  };
  const compare =
    (status, base = prior, behind = 0) =>
    async (path) => {
      assert.equal(path, 'compare/' + prior + '...' + source);
      return { status, merge_base_commit: { sha: base }, behind_by: behind };
    };
  await verifyProgression(env, compare('ahead'));
  for (const read of [
    compare('identical'),
    compare('behind'),
    compare('diverged'),
    compare('ahead', source),
    compare('ahead', prior, 1),
  ])
    await assert.rejects(
      verifyProgression(env, read),
      /Offer must advance main/
    );
});

test('clock admission excludes the GitHub schedule and emits exactly one decision', () => {
  for (const job of [admit, sign, approval]) {
    assert.ok(job.includes('CANARY_CLOCK: ${{ inputs.canary_clock }}'));
    assert.ok(
      job.includes('CANARY_CLOCK_ENABLED: ${{ vars.CANARY_CLOCK_ENABLED }}')
    );
  }
  const gate = admit.match(/^    if: (.+)$/mu)[1];
  const evaluate = (expression, event_name, enabled, decision, scheduled) =>
    expressions.evaluateExpression(expression, {
      vars: {
        CANARY_CLOCK_ENABLED: enabled,
        CANARY_SCHEDULE_ENABLED: scheduled,
      },
      github: { event_name },
      inputs: {
        canary: event_name === 'workflow_dispatch',
        canary_clock: event_name === 'workflow_dispatch',
      },
      steps: { main: { outputs: { decision } } },
    });
  assert.equal(evaluate(gate, 'schedule', 'true'), false);
  assert.equal(evaluate(gate, 'schedule', 'false'), false);
  assert.equal(evaluate(gate, 'schedule', 'false', null, 'true'), true);
  assert.equal(evaluate(gate, 'schedule', 'true', null, 'true'), false);
  assert.equal(evaluate(gate, 'workflow_dispatch', 'true'), true);
  const signals = [
    ...admit.matchAll(/- name: Canary clock (\w+)\n        if: (.+)/gu),
  ];
  for (const decision of ['pending', 'selected', 'unchanged']) {
    assert.deepEqual(
      signals
        .filter(([, , condition]) =>
          evaluate(condition, 'workflow_dispatch', 'true', decision)
        )
        .map(([, name]) => name),
      [decision]
    );
  }
});
