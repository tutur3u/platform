// Native Workers on cf: build once, qualify the emitted Build Output, and let the
// gated production job publish that exact artifact with cf deploy --prebuilt.
const assert = require('node:assert/strict');
const test = require('node:test');
const { evaluateExpression } = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const WORKERS = [
  { app: 'devbox-control', runtimeEnv: 'DEVBOX_TEST_BUILD_OUTPUT' },
  { app: 'coordination', runtimeEnv: 'COORDINATION_TEST_BUILD_OUTPUT' },
];

for (const { app, runtimeEnv } of WORKERS) {
  test(`${app} qualifies its cf Build Output and deploys the same artifact`, () => {
    const workflow = readWorkflow(`${app}-cloudflare.yaml`);
    const parityRun = `node scripts/ci/cf-worker-parity.mjs apps/${app} scripts/ci/fixtures/cf-worker-parity/${app}.json`;
    const steps = workflow.jobs.validate.steps;
    const build = steps.findIndex((step) =>
      step.with?.command?.startsWith(
        `bun turbo:local run build --filter=@tuturuuu/${app} `
      )
    );
    const parity = steps.findIndex((step) => step.run === parityRun);
    const emitted = steps.findIndex((step) => step.env?.[runtimeEnv] === '1');
    const dryRun = steps.findIndex((step) =>
      step.run?.startsWith('bun x --no-install cf deploy --prebuilt')
    );
    const upload = steps.findIndex((step) =>
      step.uses?.startsWith('actions/upload-artifact@')
    );
    assert.ok(build >= 0, 'build the Worker once');
    for (const [name, index] of Object.entries({ parity, emitted, dryRun }))
      assert.ok(
        index > build && upload > index,
        `${name} runs between build and upload`
      );
    assert.match(steps[dryRun].run, /--dry-run --no-provision$/);
    assert.equal(steps[upload].with.name, `${app}-worker-\${{ github.sha }}`);
    assert.ok(
      !steps.some((step) =>
        (step.name ?? '').toLowerCase().includes('publication profile')
      ),
      'qualification must not prepare a legacy publication profile'
    );

    const deploys = (
      ref,
      release,
      mode,
      event_name = 'workflow_dispatch',
      reachability = 'success'
    ) =>
      evaluateExpression(workflow.jobs.deploy.if, {
        github: { ref, event_name },
        inputs: { release },
        needs: {
          validate: { result: 'success' },
          'verify-main-reachability': { result: reachability },
        },
        vars: { DEPLOY_COORDINATOR_MODE: mode },
      });
    assert.equal(deploys('refs/heads/main', true, 'enforce'), true);
    assert.equal(deploys('refs/heads/main', true, 'observe'), false);
    assert.equal(deploys('refs/heads/main', false, 'enforce'), false);
    assert.equal(deploys('refs/heads/main', true, 'enforce', 'push'), false);
    // The production planner's calls never publish, and the reachability gate
    // must pass before a main or release-tag dispatch deploys.
    assert.equal(deploys('refs/heads/production', false, 'observe'), false);
    assert.equal(deploys('refs/heads/production', true, 'enforce'), false);
    assert.equal(
      deploys(
        'refs/heads/main',
        true,
        'enforce',
        'workflow_dispatch',
        'failure'
      ),
      false
    );
    assert.equal(
      deploys('refs/tags/release/x/0123456789ab', true, 'enforce'),
      true
    );
    assert.equal(
      deploys(
        'refs/heads/main',
        true,
        'enforce',
        'workflow_dispatch',
        'skipped'
      ),
      false
    );
    assert.equal(deploys('refs/tags/v1.0.0', true, 'enforce'), false);
    // The gate checks this app's own release tags, and runs only for a
    // release dispatch.
    const gate = workflow.jobs['verify-main-reachability'];
    assert.equal(gate.env.EXPECTED_SCOPE, app);
    const gates = (event_name, release) =>
      evaluateExpression(gate.if, {
        github: {
          event_name,
          event: { pull_request: { labels: [{ name: 'ready-for-ci' }] } },
        },
        inputs: { release },
        needs: { 'affected-gate': { result: 'skipped' } },
      });
    assert.equal(gates('workflow_dispatch', true), true);
    for (const [event, release] of [
      ['workflow_dispatch', false],
      ['push', undefined],
      ['pull_request', undefined],
    ])
      assert.equal(gates(event, release), false, event);
    const deployment = workflow.jobs.deploy.steps;
    const download = deployment.findIndex((step) =>
      step.uses?.startsWith('actions/download-artifact@')
    );
    const recheck = deployment.findIndex(
      (step) => step.run === `${parityRun} "$CLOUDFLARE_ACCOUNT_ID"`
    );
    const publishing = deployment.filter((step) =>
      step.run?.includes(
        'cf deploy --prebuilt --mode production --no-provision'
      )
    );
    assert.equal(publishing.length, 1, 'publish exactly once');
    const publishIndex = deployment.indexOf(publishing[0]);
    assert.ok(download >= 0 && recheck > download && publishIndex > recheck);
    assert.equal(deployment[download].with.name, steps[upload].with.name);
    assert.equal(
      deployment[download].with.path,
      `apps/${app}/.cloudflare/output`
    );
    if (app === 'coordination') {
      assert.match(
        publishing[0].run,
        /cf deploy --prebuilt --mode production --no-provision --message "\$GITHUB_SHA"/
      );
      assert.equal(
        publishing[0].run.includes('--secrets-file'),
        false,
        'coordination publish must preserve live Worker secrets without GitHub values'
      );
    } else {
      assert.match(
        publishing[0].run,
        /--message "\$GITHUB_SHA" --secrets-file "\$secrets_file"/
      );
    }
    if (app === 'coordination') {
      const secretCheck = deployment.findIndex(
        (step) =>
          step.name === 'Verify the coordination token survived publication'
      );
      assert.ok(secretCheck > publishIndex);
      const afterSettings = deployment.findIndex((step) =>
        step.run?.includes('cf-worker-settings.mjs after ')
      );
      assert.ok(afterSettings > publishIndex && secretCheck > afterSettings);
      assert.match(deployment[secretCheck].run, /jq -e/);
      assert.match(
        deployment[secretCheck].run,
        /coordination-settings-after\.json/
      );
      assert.match(deployment[secretCheck].run, /COORDINATION_TOKEN/);
      assert.equal(deployment[secretCheck]['continue-on-error'], undefined);
    }
    assert.equal(publishing[0]['working-directory'], `apps/${app}`);
    assert.ok(
      !deployment.some((step) =>
        /\bturbo:local run build\b|\bbun run build\b/u.test(
          `${step.run ?? ''} ${step.with?.command ?? ''}`
        )
      ),
      'do not replace the tested artifact with a second build'
    );
  });
}
