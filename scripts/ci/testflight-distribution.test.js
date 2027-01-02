const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { repoRoot } = require('./workflow-config-test-helpers.js');
const { readWorkflow } = require('./workflow-yaml-test-helper.js');

const internal = {
  id: 'i',
  attributes: { name: 'Staff', isInternalGroup: true },
};
const external = {
  id: 'e',
  attributes: { name: 'Customers', isInternalGroup: false },
};
const groups = [internal, external];
const verifier = () => import('../mobile-deployment/verify-store.mjs');

test('default and legacy all select only explicitly internal groups', async () => {
  const { selectBetaGroups } = await verifier();
  const unknown = { id: 'unknown', attributes: { name: 'Unknown' } };
  assert.deepEqual(selectBetaGroups([...groups, unknown], 'true'), [internal]);
  assert.deepEqual(selectBetaGroups(groups, 'true', 'all'), [internal]);
  assert.deepEqual(selectBetaGroups(groups, 'true', 'Staff'), [internal]);
  assert.deepEqual(selectBetaGroups(groups, 'true', 'Customers'), []);
});

test('external review skips a newer TestFlight Internal Only build', async () => {
  const { latestReadyTestFlightBuild } = await verifier();
  const detail = {
    type: 'buildBetaDetails',
    id: 'detail',
    attributes: { internalBuildState: 'IN_BETA_TESTING' },
  };
  const eligible = {
    attributes: {
      version: '100',
      processingState: 'VALID',
      buildAudienceType: 'APP_STORE_ELIGIBLE',
    },
    relationships: { buildBetaDetail: { data: { id: detail.id } } },
  };
  const internalOnly = {
    ...eligible,
    attributes: {
      ...eligible.attributes,
      version: '101',
      buildAudienceType: 'INTERNAL_ONLY',
    },
  };
  assert.equal(
    latestReadyTestFlightBuild({
      data: [internalOnly, eligible],
      included: [detail],
    }),
    eligible
  );
});

test('the approved group resolves once and a pinned group fails closed', async () => {
  const { verifyInternalTestFlightGroup } =
    await import('../mobile-deployment/testflight-groups.mjs');
  const groupId = '00000000-0000-0000-0000-000000000001';
  const target = {
    id: groupId,
    attributes: { name: 'Owner', isInternalGroup: true },
  };
  let groups = [target, external];
  const list = async (_, path) => {
    assert.equal(path, '/v1/apps/app/betaGroups?limit=200');
    return groups;
  };
  const verify = (group) =>
    verifyInternalTestFlightGroup(null, 'app', list, group);
  assert.equal(await verify({ groupName: 'Owner' }), groupId);
  await assert.rejects(
    verify({ groupName: 'owner' }),
    /exact TestFlight group/
  );
  await assert.rejects(
    verify({ groupName: 'Customers' }),
    /group ID|required|internal/
  );
  groups = [
    target,
    {
      ...internal,
      attributes: { ...internal.attributes, hasAccessToAllBuilds: true },
    },
  ];
  await assert.rejects(verify({ groupId }), /automatically/);
});

test('external all is rejected and exact external names or IDs opt in', async () => {
  const { selectBetaGroups } = await verifier();
  for (const value of ['all', ' ALL ', 'Customers,all']) {
    assert.throws(
      () => selectBetaGroups(groups, 'true', '', value),
      /forbidden/
    );
  }
  for (const value of ['Customers', 'e', ' Customers, e ']) {
    assert.deepEqual(selectBetaGroups(groups, 'true', '', value), groups);
  }
  for (const value of ['missing', 'Staff']) {
    assert.throws(
      () => selectBetaGroups(groups, 'true', '', value),
      /Unknown external/
    );
  }
});

test('default distribution assigns internal groups without external review or notifications', async () => {
  const { distributeTestFlightBuild } = await verifier();
  const assigned = new Set();
  const apple = async (resource, options = {}) => {
    if (resource === '/v1/apps/app/betaGroups?limit=200')
      return { data: groups };
    if (resource === '/v1/builds/build?include=betaGroups') {
      return {
        data: {
          relationships: {
            betaGroups: { data: [...assigned].map((id) => ({ id })) },
          },
        },
      };
    }
    if (resource === '/v1/builds/build/relationships/betaGroups') {
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(options.body).data, [
        { type: 'betaGroups', id: 'i' },
      ]);
      assigned.add('i');
      return {};
    }
    assert.fail(`Unexpected external operation: ${resource}`);
  };
  assert.deepEqual(
    await distributeTestFlightBuild(apple, 'app', 'build', { enabled: 'true' }),
    [internal]
  );
  assert.deepEqual([...assigned], ['i']);
});

test('review retry makes no Apple calls without external opt-in', async () => {
  const { retryDeferredTestFlightReview } = await verifier();
  for (const externalGroups of [undefined, '', '  ']) {
    assert.equal(
      await retryDeferredTestFlightReview(
        () => assert.fail('Unexpected API call'),
        'app',
        { enabled: 'true', groups: 'all', externalGroups }
      ),
      'no-external-groups'
    );
  }
});

test('review scheduler skips dispatch without repository opt-in or a waiting build', () => {
  const queue = readWorkflow('mobile-testflight-review-queue.yaml');
  const evaluate = Function(
    'needs',
    'vars',
    `return (${queue.jobs.dispatch.if.replaceAll('needs.check-ci', "needs['check-ci']")});`
  );
  for (const optIn of ['', 'Customers']) {
    for (const enabled of ['true', 'false']) {
      for (const waiting of ['true', 'false', '']) {
        assert.equal(
          evaluate(
            {
              'check-ci': { outputs: { should_run: enabled } },
              decide: { outputs: { dispatch: waiting } },
            },
            { TESTFLIGHT_EXTERNAL_BETA_GROUPS: optIn }
          ),
          enabled === 'true' && optIn !== '' && waiting === 'true'
        );
      }
    }
  }
});

test('the review queue decides without store credentials before it dispatches', () => {
  const queue = readWorkflow('mobile-testflight-review-queue.yaml');
  assert.deepEqual(queue.on.schedule, [{ cron: '45 * * * *' }]);
  assert.deepEqual(queue.jobs.dispatch.needs, ['check-ci', 'decide']);
  const decide = queue.jobs.decide;
  assert.deepEqual(decide.permissions, { actions: 'read', contents: 'read' });
  assert.equal(decide.environment, undefined);
  assert.doesNotMatch(JSON.stringify(decide), /secrets\./u);
  assert.match(decide.steps.at(-1).run, /review-queue-decision\.mjs decide$/u);
  // Only the alert job reads a secret, and only the alert sink token.
  const alert = queue.jobs.alert;
  assert.equal(alert.environment, 'ci-alerts');
  assert.deepEqual(alert.permissions, { contents: 'read' });
  const secrets = JSON.stringify(queue).match(/secrets\.[A-Z_]+/gu);
  assert.deepEqual(secrets, ['secrets.TTR_CI_ALERT_TOKEN']);
});

test('iOS store jobs record a deferred external review for the queue', () => {
  const workflow = readWorkflow('mobile-deploy-stores.yaml');
  for (const [jobId, stepId] of [
    ['publish-ios-testflight', 'distribute'],
    ['retry-ios-testflight-review', 'retry'],
  ]) {
    const steps = workflow.jobs[jobId].steps;
    const source = steps.findIndex((step) => step.id === stepId);
    assert.match(steps[source].run, /verify-store\.mjs ios/u, jobId);
    const marker = steps.findIndex(
      (step) => step.name === 'Record deferred external TestFlight review'
    );
    assert.equal(marker, source + 1, jobId);
    assert.equal(
      steps[marker].if,
      `always() && steps.${stepId}.outputs.external_review == 'deferred'`
    );
    assert.equal(steps[marker].env, undefined);
  }
});

test('only unrestricted upload and review retry pass the external repository opt-in', () => {
  const workflow = readWorkflow('mobile-deploy-stores.yaml');
  for (const jobId of [
    'publish-ios-testflight',
    'retry-ios-testflight-review',
  ]) {
    const step = workflow.jobs[jobId].steps.find(
      (entry) =>
        entry.run?.includes('verify-store.mjs') &&
        entry.env?.TESTFLIGHT_EXTERNAL_BETA_GROUPS
    );
    assert.equal(
      step.env.TESTFLIGHT_EXTERNAL_BETA_GROUPS,
      jobId === 'publish-ios-testflight'
        ? "${{ inputs.mode != 'release_ios_internal' && vars.TESTFLIGHT_EXTERNAL_BETA_GROUPS || '' }}"
        : "${{ vars.TESTFLIGHT_EXTERNAL_BETA_GROUPS || '' }}"
    );
    assert.equal(
      step.env.TESTFLIGHT_BETA_GROUPS,
      "${{ vars.TESTFLIGHT_BETA_GROUPS || '' }}"
    );
  }
});

test('review CLI exits without credentials when external opt-in is absent', () => {
  for (const externalGroups of [undefined, '', '  ']) {
    const env =
      externalGroups === undefined
        ? {}
        : { TESTFLIGHT_EXTERNAL_BETA_GROUPS: externalGroups };
    assert.equal(
      execFileSync(
        process.execPath,
        [
          path.join(repoRoot, 'scripts/mobile-deployment/verify-store.mjs'),
          'ios-pending',
        ],
        { env, encoding: 'utf8' }
      ),
      ''
    );
  }
});

test('review scheduler skips every job, including check-ci, without opt-in', () => {
  const queue = readWorkflow('mobile-testflight-review-queue.yaml');
  assert.equal(
    queue.jobs['check-ci'].if,
    "vars.TESTFLIGHT_EXTERNAL_BETA_GROUPS != ''"
  );
  const dispatch = queue.jobs.dispatch.steps.find(
    (step) => step.name === 'Dispatch review retry on main'
  );
  assert.equal(
    dispatch.env.TESTFLIGHT_EXTERNAL_BETA_GROUPS,
    "${{ vars.TESTFLIGHT_EXTERNAL_BETA_GROUPS || '' }}"
  );
  assert.match(
    dispatch.run,
    /-z "\$\{TESTFLIGHT_EXTERNAL_BETA_GROUPS\/\/ \/\}"[\s\S]*exit 0[\s\S]*gh api/
  );
});

test('store workflow promotes opted-in Play tracks, localizes notes, and alerts', () => {
  const workflow = readWorkflow('mobile-deploy-stores.yaml');
  const android = workflow.jobs['publish-android-internal'].steps;
  const androidNames = android.map((step) => step.name);
  const promote = android.find(
    (step) =>
      step.run?.includes('play-beta.mjs') && !/--check|--upload/.test(step.run)
  );
  assert.equal(
    promote.env.GOOGLE_PLAY_BETA_TRACKS,
    "${{ vars.GOOGLE_PLAY_BETA_TRACKS || '' }}"
  );
  assert.ok(
    androidNames.indexOf(promote.name) >
      androidNames.indexOf('Verify committed Google Play internal release')
  );
  assert.ok(
    androidNames.indexOf(promote.name) <
      androidNames.indexOf('Cleanup Android release files')
  );
  const ios = workflow.jobs['publish-ios-testflight'].steps;
  assert.ok(ios.some((step) => step.run?.includes('testflight-vi-notes.mjs')));
  assert.equal(
    android.find((step) => step.run?.includes('play-beta.mjs --check')).id,
    'existing'
  );
  for (const name of [
    'Build and verify signed Android App Bundle',
    'Publish Android App Bundle to Google Play internal',
  ]) {
    assert.equal(
      android.find((step) => step.name === name).if,
      "steps.existing.outputs.present != 'true'"
    );
  }
  const viStep = ios.find((step) =>
    step.run?.includes('testflight-vi-notes.mjs')
  );
  assert.equal(viStep['continue-on-error'], true);
  // The notes result must reach the receipt, which alerts when it is missing.
  assert.equal(
    workflow.jobs['publish-ios-testflight'].outputs.vi_notes,
    `\${{ steps.${viStep.id}.outputs.vi_notes }}`
  );

  const receipt = workflow.jobs['mobile-store-receipt'];
  assert.equal(
    receipt.steps.find((step) => step.id === 'receipt').env.TESTFLIGHT_VI_NOTES,
    '${{ needs.publish-ios-testflight.outputs.vi_notes }}'
  );
  assert.deepEqual(receipt.permissions, { contents: 'read' });
  // Only the narrowly scoped internal alert-sink secret lives in ci-alerts.
  assert.equal(receipt.environment, 'ci-alerts');
  assert.match(receipt.if, /^always\(\)/);
  assert.match(receipt.if, /needs\.check-ci\.result/);
  assert.deepEqual(receipt.needs, [
    'check-ci',
    'mobile-store-publish-gate',
    'mobile-credentials-preflight',
    'publish-android-internal',
    'publish-ios-testflight',
  ]);
  const names = receipt.steps.map((step) => step.name);
  const alertName = 'Sync the mobile-store internal alert task';
  const alert = receipt.steps.find((step) => step.name === alertName);
  assert.equal(alert.if, "always() && steps.receipt.outcome == 'success'");
  assert.deepEqual(alert.env, {
    TTR_CI_ALERT_TOKEN: '${{ secrets.TTR_CI_ALERT_TOKEN }}',
  });
  assert.ok(
    names.indexOf('Upload the mobile store receipt') < names.indexOf(alertName),
    'the receipt artifact uploads before the alert sink call'
  );
  const write = receipt.steps.find((step) =>
    step.run?.includes('store-receipt.mjs write')
  );
  assert.equal(write.env.GITHUB_TOKEN, undefined);
  assert.equal(write.env.RESULT_CHECK, '${{ needs.check-ci.result }}');
});

test('a superseded mobile commit releases the main head instead', () => {
  const workflow = readWorkflow('mobile-deploy-stores.yaml');
  const job = workflow.jobs['allocate-app-version'];
  assert.deepEqual(job.permissions, { actions: 'write', contents: 'write' });
  const dispatch = job.steps.find(
    (step) => step.name === 'Release the main head instead'
  );
  assert.equal(
    dispatch.if,
    "steps.allocate.outputs.superseded == 'true' && inputs.mode != 'release_ios_internal'"
  );
  assert.match(
    dispatch.run,
    /mobile-deploy-stores\.yaml\/dispatches -f ref=main -f 'inputs\[mode\]=release'/
  );
  const iosUpload = workflow.jobs['publish-ios-testflight'].steps.find(
    (step) => step.name === 'Upload iOS IPA to TestFlight'
  );
  assert.match(iosUpload.if, /steps\.recheck\.outputs\.present != 'true'/);

  // The macOS upload reaches its version and build only through the
  // credentials preflight, which a superseded commit skips. The macOS job
  // runs only when that preflight succeeded, so it is skipped with it.
  const credentials = workflow.jobs['mobile-credentials-preflight'];
  assert.ok(credentials.needs.includes('allocate-app-version'));
  assert.match(
    credentials.if,
    /needs\.allocate-app-version\.outputs\.superseded == 'false'/
  );
  const macos = workflow.jobs['publish-macos-app-store'];
  assert.ok(macos.needs.includes('mobile-credentials-preflight'));
  assert.match(
    macos.if,
    /needs\.mobile-credentials-preflight\.result == 'success'/
  );
  assert.equal(macos.env.LEDGER_VERSION, macosLedger('build_name'));
  assert.equal(macos.env.LEDGER_BUILD, macosLedger('build_number'));
  const macosUpload = macos.steps.find(
    (step) => step.name === 'Sign and upload macOS package to App Store Connect'
  );
  assert.match(
    macosUpload.if,
    /steps\.preflight\.outputs\.ready == 'true' && steps\.preflight\.outputs\.present != 'true'/
  );
});

function macosLedger(output) {
  return `\${{ needs.mobile-credentials-preflight.outputs.${output} }}`;
}

test('a stale review retry releases the main head once', () => {
  const workflow = readWorkflow('mobile-deploy-stores.yaml');
  const retry = workflow.jobs['retry-ios-testflight-review'];
  assert.equal(
    retry.outputs.ledger_stale,
    '${{ steps.retry.outputs.ledger_stale }}'
  );
  const recover = workflow.jobs['release-head-after-stale-retry'];
  assert.deepEqual(recover.permissions, { actions: 'write', contents: 'read' });
  assert.equal(
    recover.if,
    "always() && needs.retry-ios-testflight-review.outputs.ledger_stale == 'true'"
  );
  const run = recover.steps[0].run;
  assert.match(run, /status=\$\{status\}/);
  // Queued review retries cannot publish, so they never suppress recovery.
  assert.match(run, /endswith\(\\"\(release\)\\"\)/);
  assert.match(
    workflow['run-name'],
    /format\('Mobile Store Deployment \(\{0\}\)', inputs\.mode\)/
  );
  assert.match(run, /inputs\[mode\]=release' -f 'inputs\[force\]=true'/);
});
