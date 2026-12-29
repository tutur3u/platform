const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const {
  readWorkflow,
  readYamlFile,
} = require('./workflow-yaml-test-helper.js');

// Production environments allow only main, so these workflows publish from a
// main dispatch that the deployment coordinator admits in enforce mode.
const MAIN_RELEASE =
  "(github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch' && inputs.release == true && vars.DEPLOY_COORDINATOR_MODE == 'enforce')";
const MAIN_OR_TAG_RELEASE =
  "((github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/tags/release/')) && github.event_name == 'workflow_dispatch' && inputs.release == true && vars.DEPLOY_COORDINATOR_MODE == 'enforce')";
const PRODUCTION =
  "(github.ref == 'refs/heads/production' && inputs.release != true)";
const MAIN_FENCE =
  'node scripts/ci/web-vinext-hosted-pin.mjs main "$GITHUB_SHA"';

// Drops the optional expression wrapper and folds line breaks.
const normalizeCondition = (condition) =>
  condition
    .replace(/^\$\{\{([\s\S]*)\}\}$/u, '$1')
    .replace(/\s+/gu, ' ')
    .trim();

test('Web OpenNext admits only a pinned main tip with Web and gateway checks', () => {
  const workflow = readWorkflow('web-opennext.yaml');
  assert.equal(workflow.on.workflow_dispatch.inputs.source_sha.type, 'string');
  const admission = workflow.jobs['release-admission'];
  assert.equal(
    admission.if,
    `${MAIN_RELEASE} && inputs['api-identity-seal-sha'] == ''`
  );
  const step = admission.steps.find(({ run }) =>
    run?.includes('requireMainDispatchPin')
  );
  assert.equal(step.env.SOURCE_SHA, '$' + '{{ inputs.source_sha }}');
  assert.match(
    step.run,
    /requireMainDispatchPin\(process\.env, process\.env\.SOURCE_SHA\)/
  );
  for (const appDir of ['apps/web', 'apps/gateway']) {
    assert.ok(
      step.run.includes(
        `requireAppReleaseCi({ appDir: '${appDir}', source: process.env.SOURCE_SHA })`
      ),
      appDir
    );
  }

  const { plan, family, gateway } = workflow.jobs;
  assert.deepEqual(plan.needs, ['check-ci', 'release-admission']);
  assert.equal(family.needs, 'plan');
  assert.deepEqual(gateway.needs, ['plan', 'family']);
  // Whole conditions, so a changed operator or a moved bracket fails too.
  const expected = {
    plan: [
      '!cancelled()',
      "needs.check-ci.result == 'success'",
      "needs.check-ci.outputs.should_run == 'true'",
      `(${PRODUCTION} || (${MAIN_RELEASE} && needs.release-admission.result == 'success'))`,
      "inputs['api-identity-seal-sha'] == ''",
    ],
    family: [
      '!cancelled()',
      "needs.plan.result == 'success'",
      `(${PRODUCTION} || ${MAIN_RELEASE})`,
      "needs.plan.outputs.families != '[]'",
    ],
    gateway: [
      '!cancelled()',
      `(${PRODUCTION} || ${MAIN_RELEASE})`,
      "needs.plan.result == 'success'",
      "(needs.family.result == 'success' || needs.family.result == 'skipped')",
      "(github.event_name != 'workflow_dispatch' || inputs.gateway)",
    ],
  };
  for (const [name, job] of Object.entries({ plan, family, gateway })) {
    assert.equal(normalizeCondition(job.if), expected[name].join(' && '), name);
  }
});

test('every Web OpenNext lease check before a write rechecks the main head', () => {
  const { family, gateway } = readWorkflow('web-opennext.yaml').jobs;
  for (const [name, job, expected] of [
    ['family', family, 1],
    ['gateway', gateway, 2],
  ]) {
    const leases = job.steps
      .map((step, index) => ({ step, index }))
      .filter(
        ({ step }) => step.name === 'Check the deployment coordinator lease'
      );
    assert.equal(leases.length, expected, name);
    for (const { index } of leases) {
      const fence = job.steps[index - 1];
      assert.match(
        fence.name,
        /^Verify the release still belongs to the authorized ref/
      );
      assert.ok(fence.if.endsWith('inputs.release == true'), name);
      assert.equal(fence.run, MAIN_FENCE);
    }
  }
});

test('Mastermind admits only a pinned main tip and fences on the release ref', () => {
  const workflow = readWorkflow('mastermind-cloudflare.yaml');
  const policy = workflow.jobs['production-policy'];
  const deploy = workflow.jobs.deploy;
  for (const job of [policy, deploy]) {
    assert.ok(job.if.includes(MAIN_OR_TAG_RELEASE));
    assert.ok(job.if.includes('!cancelled()'));
    assert.ok(!job.if.includes('always()'));
  }
  const admit = policy.steps.find(
    ({ name }) => name === 'Admit the exact main dispatch and Mastermind checks'
  );
  assert.equal(admit.if, 'inputs.release == true');
  assert.match(
    admit.run,
    /requireMainDispatchPin\(process\.env, process\.env\.SOURCE_SHA, undefined, \{ expectedScope: 'mastermind' \}\)/
  );
  assert.ok(policy.if.includes(`${PRODUCTION} || ${MAIN_OR_TAG_RELEASE}`));
  assert.ok(deploy.if.includes(`${PRODUCTION} || ${MAIN_OR_TAG_RELEASE}`));
  assert.ok(deploy.if.includes("needs.production-policy.result == 'success'"));
  assert.equal(admit.env.SOURCE_SHA, '$' + '{{ inputs.source_sha }}');
  assert.ok(
    admit.run.includes(
      "requireAppReleaseCi({ appDir: 'apps/mastermind', source: process.env.SOURCE_SHA })"
    )
  );
  assert.equal(
    deploy.env.RELEASE_REF,
    '$' +
      "{{ inputs.release == true && 'refs/heads/main' || 'refs/heads/production' }}"
  );
  const scripts = deploy.steps.map(({ run }) => run ?? '').join('\n');
  assert.ok(!scripts.includes('refs/heads/production'));
  const position = (name) => {
    const index = deploy.steps.findIndex((step) => step.name === name);
    assert.ok(index >= 0, name);
    return index;
  };
  const admitHead = position('Admit only the current release head');
  const noDowngrade = position(
    'Refuse to downgrade a newer live Mastermind release'
  );
  assert.ok(admitHead < position('Capture the serving version for rollback'));
  assert.ok(position('Capture the serving version for rollback') < noDowngrade);
  assert.ok(noDowngrade < position('Publish the exact artifact'));
  assert.match(
    deploy.steps[admitHead].run,
    /node scripts\/ci\/web-vinext-hosted-pin\.mjs main "\$SOURCE_SHA"/
  );
  assert.match(
    deploy.steps[admitHead].run,
    /git ls-remote "https:\/\/github\.com\/\$GITHUB_REPOSITORY" "\$RELEASE_REF"/
  );
  assert.match(
    deploy.steps[noDowngrade].run,
    /requireForwardRelease\(\{ live, source: process\.env\.SOURCE_SHA, release: true \}\)/
  );
  // Traffic moves and the first create happen only while the release pin
  // still holds for the published commit.
  const publish = deploy.steps[position('Publish the exact artifact')].run;
  assert.match(
    publish,
    /still_head\(\) \{\n\s+if \[ "\$RELEASE_REF" = refs\/heads\/main \]; then\n\s+node scripts\/ci\/web-vinext-hosted-pin\.mjs main "\$SOURCE_SHA"/
  );
  const guarded = (write) =>
    new RegExp(
      `if ! still_head; then\\n[^\\n]*\\n\\s+exit 0\\n\\s+fi\\n\\s+${write}`
    );
  assert.match(
    publish,
    guarded('node scripts/ci/void-cf-publisher\\.mjs assign ')
  );
  assert.match(
    publish,
    guarded(
      `node --input-type=module -e "\\n(?:[^\\n]*\\n){0,3}[^\\n]*'deploy', '--prebuilt'`
    )
  );
  assert.ok(policy.outputs.main_head);
  assert.equal(
    deploy.env.OBSERVED_MAIN_HEAD,
    '$' + '{{ needs.production-policy.outputs.main_head }}'
  );
});

test('Web OpenNext family job checks live Worker SHA ancestry and carries OBSERVED_MAIN_HEAD across jobs', () => {
  const workflow = readWorkflow('web-opennext.yaml');
  const admission = workflow.jobs['release-admission'];
  const { plan, family, gateway } = workflow.jobs;
  assert.ok(admission.outputs.main_head);
  assert.equal(
    plan.outputs.main_head,
    '$' + '{{ needs.release-admission.outputs.main_head }}'
  );
  const captureIndex = family.steps.findIndex((s) =>
    s.run?.includes('web-opennext-family-no-downgrade.mjs capture')
  );
  const checkIndex = family.steps.findIndex((s) =>
    s.run?.includes('web-opennext-family-no-downgrade.mjs check')
  );
  const coordIndex = family.steps.findIndex(
    (s) => s.name === 'Register with the deployment coordinator'
  );
  const deployIndex = family.steps.findIndex(
    (s) => s.name === 'Deploy the family Worker'
  );
  const bundle = family.steps.findIndex((step) =>
    step.run?.includes('--outfile "$RUNNER_TEMP/family-upload.multipart"')
  );
  const qualify = family.steps.findIndex((step) =>
    step.run?.includes('web-opennext-cf-qualification.mjs "$FAMILY"')
  );
  assert.ok(bundle >= 0 && qualify > bundle && qualify < coordIndex);
  assert.ok(
    family.steps[qualify].run.includes('cf-dry-worker.mjs --dry-run prebuilt')
  );
  assert.equal(family.steps[qualify].env.CLOUDFLARE_API_TOKEN, undefined);
  assert.equal(family.steps[qualify].env.GH_TOKEN, undefined);
  assert.ok(coordIndex >= 0 && captureIndex > coordIndex);
  assert.ok(checkIndex > captureIndex && checkIndex < deployIndex);
  assert.equal(family.steps[captureIndex].env.GH_TOKEN, undefined);
  assert.equal(family.steps[checkIndex].env.CLOUDFLARE_API_TOKEN, undefined);
  assert.equal(
    family.steps[checkIndex].env.GH_TOKEN,
    '$' + '{{ github.token }}'
  );
  for (const job of [family, gateway]) {
    const fences = job.steps.filter((s) => s.run === MAIN_FENCE);
    assert.ok(fences.length > 0);
    for (const fence of fences) {
      assert.equal(
        fence.env.OBSERVED_MAIN_HEAD,
        '$' + '{{ needs.plan.outputs.main_head }}'
      );
    }
  }
});

test('Lane-C single-project publishers accept optional observed_current_sha and action passes GH_TOKEN on begin', () => {
  const action =
    typeof readYamlFile === 'function'
      ? readYamlFile('.github/actions/deploy-coordinator/action.yml')
      : readFileSync(
          join(process.cwd(), '.github/actions/deploy-coordinator/action.yml'),
          'utf8'
        );
  const beginActionStep =
    typeof action === 'string'
      ? action
      : action.runs.steps.find((s) => s.if === "inputs.phase == 'begin'");
  if (typeof beginActionStep === 'string') {
    assert.match(beginActionStep, /GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/u);
    assert.match(
      beginActionStep,
      /OBSERVED_CURRENT_SHA:\s*\$\{\{\s*inputs\.observed-current-sha\s*\}\}/u
    );
  } else {
    assert.equal(beginActionStep?.env?.GH_TOKEN, '$' + '{{ github.token }}');
    assert.equal(
      beginActionStep?.env?.OBSERVED_CURRENT_SHA,
      '$' + '{{ inputs.observed-current-sha }}'
    );
  }

  for (const file of [
    'tasks-cloudflare.yaml',
    'mastermind-cloudflare.yaml',
    'wave1-native-production.yaml',
  ]) {
    const wf = readWorkflow(file);
    const input = wf.on.workflow_dispatch.inputs.observed_current_sha;
    assert.equal(input?.type, 'string', `${file} observed_current_sha type`);
    assert.equal(input?.default, '', `${file} observed_current_sha default`);
  }
  const serving = readWorkflow('serving-worker-publish.yaml');
  assert.equal(
    serving.on.workflow_call.inputs['observed-current-sha']?.default,
    ''
  );
  const beginSteps = [
    ...readWorkflow('tasks-cloudflare.yaml').jobs.publish.steps,
    ...readWorkflow('mastermind-cloudflare.yaml').jobs.deploy.steps,
    ...readWorkflow('wave1-native-production.yaml').jobs.publish.steps,
    ...serving.jobs.publish.steps,
  ].filter(
    (s) =>
      s.uses === './.github/actions/deploy-coordinator' &&
      s.with?.phase === 'begin'
  );
  assert.equal(beginSteps.length, 4);
  for (const step of beginSteps) {
    assert.match(
      step.with['observed-current-sha'],
      /^\$\{\{ inputs\.(observed_current_sha|observed-current-sha) \}\}$/u
    );
  }

  // The satellite and serving publishers carry the dispatch-time main head and
  // the coordinator's observed SHA into every publish leg.
  for (const file of [
    'satellite-workers-production.yaml',
    'serving-workers-production.yaml',
  ]) {
    const wf = readWorkflow(file);
    const input = wf.on.workflow_dispatch.inputs.observed_current_sha;
    assert.equal(input?.type, 'string', `${file} observed_current_sha type`);
    assert.equal(input?.default, '', `${file} observed_current_sha default`);
    assert.match(
      wf.jobs.plan.outputs.main_head,
      /^\$\{\{ steps\.(admit|plan)\.outputs\.main_head \|\| '' \}\}$/u,
      `${file} plan main_head output`
    );
  }
  const satellite = readWorkflow('satellite-workers-production.yaml');
  assert.equal(
    satellite.jobs.publish.env.OBSERVED_MAIN_HEAD,
    '${{ needs.plan.outputs.main_head }}'
  );
  const satelliteBegin = satellite.jobs.publish.steps.filter(
    (s) =>
      s.uses === './.github/actions/deploy-coordinator' &&
      s.with?.phase === 'begin'
  );
  assert.equal(satelliteBegin.length, 1);
  assert.equal(
    satelliteBegin[0].with['observed-current-sha'],
    '${{ inputs.observed_current_sha }}'
  );
  const servingPublish = readWorkflow('serving-workers-production.yaml').jobs
    .publish;
  assert.equal(
    servingPublish.with['observed-main-head'],
    "${{ needs.plan.outputs.main_head || '' }}"
  );
  assert.equal(
    servingPublish.with['observed-current-sha'],
    "${{ inputs.observed_current_sha || '' }}"
  );
  assert.ok(serving.on.workflow_call.inputs['observed-main-head']);

  // Multi-project web-opennext does not broadcast a single observed_current_sha across distinct Worker projects.
  const webOpenNext = readWorkflow('web-opennext.yaml');
  assert.equal(
    webOpenNext.on.workflow_dispatch.inputs.observed_current_sha,
    undefined
  );
});
