const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const { evaluateExpression } = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const workflow = readWorkflow('mobile-deploy-stores.yaml', { raw: true });
const { jobs } = workflow;
const inputs = workflow.on.workflow_dispatch.inputs;
const reactNative = Object.keys(jobs).filter((id) => id.startsWith('rn-'));
const flutter = Object.keys(jobs).filter((id) => !id.startsWith('rn-'));
const platforms = ['android', 'ios'];
const code = (job) =>
  (job.steps ?? []).map((step) => step.run ?? '').join('\n');
const text = (job) => JSON.stringify(job);
const stepAt = (job, pattern) => {
  const found = job.steps.findIndex((step) => pattern.test(step.run ?? ''));
  assert(found >= 0, `No step runs ${pattern}`);
  return found;
};

/** The jobs that run when every admitted job succeeds, as GitHub decides it. */
function startedJobs(mode, { ref = 'refs/heads/main', enabled = 'true' } = {}) {
  const results = {};
  const outputs = {
    'mobile-store-publish-gate': { publish: 'true' },
    'allocate-app-version': { superseded: 'false' },
    'retry-ios-testflight-review': { ledger_stale: 'true' },
  };
  const decide = (id) => {
    if (results[id]) return results[id];
    const job = jobs[id];
    const names = [job.needs ?? []].flat();
    const needs = Object.fromEntries(
      names.map((name) => [
        name,
        {
          result: decide(name),
          outputs:
            decide(name) === 'success' ? (results[`${name}:out`] ?? {}) : {},
        },
      ])
    );
    const condition = job.if ?? 'success()';
    const always = condition.includes('always()');
    const scope = {
      github: {
        repository: 'tutur3u/platform',
        event_name: 'workflow_dispatch',
        ref,
      },
      inputs: { mode, upload: true, internal_group: 'Team' },
      vars: { MAC_APP_STORE_ENABLED: 'true' },
      needs,
    };
    const passed =
      always || names.every((name) => needs[name].result === 'success');
    // The evaluator has no functions; always() is handled above.
    const expression = condition
      .replaceAll('always()', 'true')
      .replaceAll('success()', 'true')
      .replace(
        /contains\(fromJSON\('[^']*'\), needs\.[\w-]+\.result\)/g,
        'false'
      );
    const run = passed && Boolean(evaluateExpression(expression, scope));
    results[`${id}:out`] = /check-ci$/.test(id)
      ? { should_run: enabled }
      : outputs[id];
    results[id] = run ? 'success' : 'skipped';
    return results[id];
  };
  return Object.keys(jobs).filter((id) => decide(id) === 'success');
}

test('each mode starts only the jobs of its own app and platform', () => {
  for (const platform of platforms)
    assert.deepEqual(startedJobs(`rn_internal_${platform}`), [
      'rn-check-ci',
      'rn-admission',
      'rn-allocate',
      'rn-qualify',
      'rn-compile',
      `rn-deliver-${platform}`,
      'rn-clean-up',
    ]);
  const others = inputs.mode.options.filter((mode) => !mode.startsWith('rn_'));
  assert.deepEqual(others, [
    'release',
    'retry_ios_review',
    'release_ios_internal',
    'macos_listing',
  ]);
  for (const mode of others) {
    const started = startedJobs(mode);
    assert(
      started.includes('check-ci') && started.includes('release-admission')
    );
    assert.deepEqual(
      started.filter((id) => id.startsWith('rn-')),
      [],
      mode
    );
  }
  assert(startedJobs('release').includes('publish-android-internal'));
  for (const platform of platforms) {
    assert.deepEqual(
      startedJobs(`rn_internal_${platform}`, { ref: 'refs/heads/other' }),
      []
    );
    assert.deepEqual(
      startedJobs(`rn_internal_${platform}`, { enabled: 'false' }),
      ['rn-check-ci', 'rn-clean-up']
    );
  }
  // Neither side waits for or reads the other.
  for (const id of reactNative)
    assert([jobs[id].needs ?? []].flat().every((name) => /^rn-/.test(name)));
  for (const id of flutter)
    assert([jobs[id].needs ?? []].flat().every((name) => !/^rn-/.test(name)));
});

test('React Native modes have their own switch while the Flutter release stays off', () => {
  const config = readFileSync('tuturuuu.ci.ts', 'utf8');
  assert.match(config, /'mobile-deploy-stores\.yaml': false/);
  assert.equal(jobs['rn-check-ci'].with.workflow_name, 'mobile-internal.yaml');
  assert.equal(
    jobs['check-ci'].with.workflow_name,
    'mobile-deploy-stores.yaml'
  );
  for (const id of reactNative)
    assert.doesNotMatch(text(jobs[id]), /flutter|apps\/mobile[/ "]/i, id);
});

test('nothing is delivered unless the run asks for it', () => {
  assert.equal(inputs.upload.type, 'boolean');
  assert.equal(inputs.upload.default, false);
  for (const platform of platforms) {
    const { steps, env } = jobs[`rn-deliver-${platform}`];
    assert.equal(env.MOBILE_RN_UPLOAD, '${{ inputs.upload }}');
    const store = steps.filter((step) =>
      /react-native-store\.mjs|play-beta|verify-store|altool/.test(
        step.run ?? ''
      )
    );
    assert.equal(store.length, 1);
    assert.equal(store[0].if, 'inputs.upload');
    // The Play account and the App Store Connect key reach no other step.
    for (const step of steps)
      if (step !== store[0])
        assert.doesNotMatch(
          text(step),
          /GOOGLE_PLAY|APP_STORE_CONNECT|rn-ios-deliver|TESTFLIGHT/
        );
  }
  for (const id of reactNative.filter((id) => !id.startsWith('rn-deliver-')))
    assert.doesNotMatch(
      code(jobs[id]).replace(/node --test .*/g, ''),
      /react-native-store|play-beta|verify-store|altool/
    );
});

test('only a release account can start or rerun a store run', () => {
  for (const id of ['rn-admission', 'rn-deliver-android', 'rn-deliver-ios']) {
    const [first] = jobs[id].steps;
    assert.equal(first.name, 'Require a release account', id);
    assert.equal(first.if, undefined);
    assert.equal(first['continue-on-error'], undefined);
    const start = (actor, rerunBy = actor) =>
      spawnSync('bash', ['-eo', 'pipefail', '-c', first.run], {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          ...(actor && { GITHUB_ACTOR: actor }),
          ...(rerunBy && { GITHUB_TRIGGERING_ACTOR: rerunBy }),
        },
      }).status;
    assert.equal(start('vhpx'), 0);
    for (const [actor, rerunBy] of [
      ['someone'],
      ['vhpx', 'someone'],
      ['someone', 'vhpx'],
      ['vhpx-other'],
      ['github-actions[bot]'],
      [''],
      ['vhpx', ''],
    ])
      assert.equal(start(actor, rerunBy), 1, `${actor}/${rerunBy}`);
  }
});

test('store runs wait for each other and never cancel one', () => {
  assert.equal(
    workflow.concurrency.group,
    '${{ github.workflow }}-${{ github.ref }}'
  );
  assert.equal(workflow.concurrency['cancel-in-progress'], false);
  // Every React Native job needs main, so all their runs share one group.
  assert.match(jobs['rn-check-ci'].if, /github\.ref == 'refs\/heads\/main'/);
  for (const id of reactNative)
    assert.equal(jobs[id].concurrency, undefined, id);
});

test('no React Native job can reach a beta, external or production audience', () => {
  for (const id of reactNative)
    assert.doesNotMatch(
      text(jobs[id]),
      /BETA_TRACKS|BETA_GROUPS|TESTFLIGHT_BETA|EXTERNAL|submit|promote|ios-pending/i,
      id
    );
  assert.equal(
    jobs['rn-deliver-ios'].steps.find((step) => step.if === 'inputs.upload').env
      .TESTFLIGHT_INTERNAL_GROUP_NAME,
    '${{ inputs.internal_group }}'
  );
  assert.match(
    code(jobs['rn-admission']),
    /rn_internal_ios && "\$MOBILE_RN_UPLOAD" == true/
  );
});

test('keys exist only in the signing and delivery steps', () => {
  for (const id of reactNative) {
    const deliver = id.startsWith('rn-deliver-');
    const { steps = [], ...job } = jobs[id];
    assert.equal(
      job.environment,
      deliver ? 'mobile-store-beta' : undefined,
      id
    );
    assert.equal(
      job.permissions['id-token'],
      deliver ? 'write' : undefined,
      id
    );
    assert.equal(
      job.permissions.contents,
      id === 'rn-allocate' ? 'write' : 'read',
      id
    );
    assert.doesNotMatch(text(job), /secrets/, id);
    const secret = steps.filter((step) => /secrets\./.test(text(step)));
    assert.deepEqual(
      secret.map((step) => step.name),
      {
        'rn-deliver-android': ['Sign the Android app'],
        'rn-deliver-ios': [
          'Sign and check the iPhone app',
          'Deliver to the internal TestFlight group',
        ],
      }[id] ?? [],
      id
    );
    for (const step of secret)
      assert.match(step.run, /with-apple-bundle\.mjs rn-/);
  }
  const profile = Object.values(jobs)
    .flatMap((job) => job.steps ?? [])
    .filter((step) => /MOBILE_RN_APPLE_PROFILE/.test(text(step)));
  assert.deepEqual(
    profile.map((step) => step.name),
    ['Sign and check the iPhone app']
  );
});

test('the job that signs runs no package code and takes only the reported file', () => {
  const upload = jobs['rn-compile'].steps.at(-1);
  assert.match(upload.uses, /^actions\/upload-artifact@/);
  assert.match(upload.with.path, /\/unsigned\.\*$/);
  assert.match(code(jobs['rn-compile']), /compile production/);
  for (const platform of platforms) {
    const job = jobs[`rn-deliver-${platform}`];
    assert.deepEqual(job.needs, [
      'rn-admission',
      'rn-allocate',
      'rn-qualify',
      'rn-compile',
    ]);
    assert.doesNotMatch(
      text(job),
      /setup-mobile-react-native|setup-bun|bun install|npm |prebuild|pod install|gradlew/
    );
    assert.equal(
      job.env.MOBILE_RN_COMPILED_SHA256,
      '${{ needs.rn-compile.outputs.digest }}'
    );
    const deliver = job.steps.find((step) => step.if === 'inputs.upload');
    assert.equal(
      deliver.env.MOBILE_RN_SIGNED_SHA256,
      '${{ steps.signed.outputs.digest }}'
    );
    assert(stepAt(job, /sign-store\.sh/) < job.steps.indexOf(deliver));
  }
  const android = jobs['rn-deliver-android'];
  assert.match(code(android), /verify-aab\.sh "\$file" production/);
  const cleanup = stepAt(android, /rm -rf "\$RUNNER_TEMP\/mobile-rn-delivery"/);
  assert.equal(android.steps[cleanup].if, 'always()');
  assert(
    cleanup < android.steps.length - 1,
    'remove the account before keeping files'
  );
});

test('one app file passes between jobs and the run deletes it after every outcome', () => {
  const uploads = reactNative.flatMap((id) =>
    (jobs[id].steps ?? [])
      .filter((step) => step.uses?.startsWith('actions/upload-artifact@'))
      .map((step) => [id, step.with])
  );
  assert.deepEqual(
    uploads.map(([id]) => id),
    ['rn-compile', 'rn-deliver-android', 'rn-deliver-ios']
  );
  assert.equal(uploads[0][1]['retention-days'], 1);
  for (const [id, artifact] of uploads.slice(1)) {
    assert.equal(artifact.path, '${{ runner.temp }}/rn-receipt.json', id);
    assert.match(artifact.name, /^rn-receipt-(android|ios)-/);
  }
  // Nothing else on GitHub keeps them either.
  for (const id of reactNative)
    assert.doesNotMatch(text(jobs[id]), /actions\/cache|gh release/);

  const clean = jobs['rn-clean-up'];
  assert.deepEqual(
    clean.needs,
    reactNative.filter((id) => id !== 'rn-clean-up')
  );
  assert.match(clean.if, /^always\(\) && /);
  assert.deepEqual(clean.permissions, { actions: 'write', contents: 'read' });
  for (const id of reactNative.filter((id) => id !== 'rn-clean-up'))
    assert.notEqual(jobs[id].permissions.actions, 'write', id);
  assert.match(code(clean), /mobile-rn-artifacts\.mjs/);
  assert.equal(
    clean.steps.at(-1).env.COMPILED_ARTIFACT_ID,
    '${{ needs.rn-compile.outputs.artifact }}'
  );
  assert.doesNotMatch(text(clean), /continue-on-error|expected_sha/);
  const names = readFileSync('scripts/ci/mobile-rn-artifacts.mjs', 'utf8');
  for (const platform of platforms) {
    assert(names.includes(`'rn-unsigned-${platform}'`));
    const download = jobs[`rn-deliver-${platform}`].steps.find((step) =>
      step.uses?.startsWith('actions/download-artifact@')
    );
    assert.equal(download.with.name, `rn-unsigned-${platform}`);
  }
});

test('a rerun of only the failed jobs stops before it signs anything', () => {
  assert.match(code(jobs['rn-compile']), /echo "attempt=\$GITHUB_RUN_ATTEMPT"/);
  for (const platform of platforms) {
    const [, first] = jobs[`rn-deliver-${platform}`].steps;
    assert.equal(
      first.env.COMPILED_ATTEMPT,
      '${{ needs.rn-compile.outputs.attempt }}'
    );
    const run = (compiled, current) =>
      spawnSync('bash', ['-e', '-c', first.run], {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          COMPILED_ATTEMPT: compiled,
          GITHUB_RUN_ATTEMPT: current,
        },
      });
    assert.equal(run('2', '2').status, 0);
    for (const compiled of ['1', '']) {
      const refused = run(compiled, '2');
      assert.equal(refused.status, 1);
      assert.match(
        refused.stdout,
        /Nothing was signed or uploaded.*Re-run all jobs/
      );
    }
  }
});

test('every job works on the approved commit, and main may move on', () => {
  for (const id of reactNative.filter(
    (id) => jobs[id].steps && id !== 'rn-clean-up'
  )) {
    const checkout = jobs[id].steps.find((step) =>
      step.uses?.startsWith('actions/checkout@')
    );
    assert.equal(checkout.with.ref, '${{ inputs.expected_sha }}', id);
    assert.equal(checkout.with['persist-credentials'], false, id);
  }
  for (const id of ['rn-admission', 'rn-deliver-android', 'rn-deliver-ios']) {
    assert.match(
      code(jobs[id]),
      /workflow-release-admission\.mjs apps\/mobile-react-native --require-explicit-source --source-on-main/
    );
    assert.doesNotMatch(text(jobs[id]), /pin-only|git\/ref\/heads\/main/);
  }
  for (const platform of platforms) {
    const job = jobs[`rn-deliver-${platform}`];
    assert(
      stepAt(job, /workflow-release-admission/) < stepAt(job, /sign-store/)
    );
  }
  const allocate = jobs['rn-allocate'].steps.at(-1);
  assert.equal(allocate.env.RELEASE_APP, 'react-native');
  assert.equal(allocate.env.SOURCE_SHA, '${{ inputs.expected_sha }}');
});

test('a React Native run is never the baseline of a Flutter release', () => {
  const gate = readFileSync(
    'scripts/mobile-deployment/store-publish-gate.mjs',
    'utf8'
  );
  for (const platform of platforms)
    assert(
      gate.includes(`'Mobile Store Deployment (rn_internal_${platform})'`)
    );
});
