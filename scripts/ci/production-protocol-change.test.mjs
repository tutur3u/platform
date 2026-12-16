import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import test from 'node:test';
import { liftPlannerSelectionExemptions } from './planner-selection-test-exemptions.mjs';
import { resolveProductionPlan } from './resolve-production-targets.ts';
import {
  commitFile,
  createFixtureRoot,
  initializeGitRepo,
  writeEventPayload,
} from './workflow-config-test-helpers.js';

liftPlannerSelectionExemptions(['tasks', 'cron-control']);

const control = 'cron-control-cloudflare.yaml';
const app = 'tasks-cloudflare.yaml';
const inputs = '.github/production-plan.json';

function fixture(t, { controlChange = true, appChange = true } = {}) {
  const rootDir = createFixtureRoot();
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  const baseSha = initializeGitRepo(rootDir);
  const marker = process.env.DEPLOYMENT_MARKER_SHA;
  process.env.DEPLOYMENT_MARKER_SHA = baseSha;
  t.after(() => {
    if (marker === undefined) delete process.env.DEPLOYMENT_MARKER_SHA;
    else process.env.DEPLOYMENT_MARKER_SHA = marker;
  });
  if (controlChange)
    commitFile(
      rootDir,
      'apps/cron-control/src/worker.ts',
      'export {};',
      'control change'
    );
  if (appChange)
    commitFile(rootDir, 'apps/tasks/src/app.ts', 'export {};', 'app change');

  return (config, eventName = 'push') => {
    const headSha = commitFile(
      rootDir,
      inputs,
      JSON.stringify(config),
      'production plan'
    );
    const eventPath = writeEventPayload(rootDir, {
      before: baseSha,
      after: headSha,
    });
    return resolveProductionPlan({
      eventName,
      eventPath,
      headSha,
      refName: 'production',
      rootDir,
      targets: [control, app].map((productionWorkflow) => ({
        productionWorkflow,
      })),
    });
  };
}

const protocol = { 'protocol-change': 'control-plane-first' };

for (const event of ['push', 'workflow_dispatch']) {
  test(`control-plane-first refuses a mixed production ${event}`, async (t) => {
    await assert.rejects(
      fixture(t)(protocol, event),
      /control-plane-only production round/u
    );
  });
}

for (const [description, changes, config, expected] of [
  ['a control-only round', { appChange: false }, protocol, [control]],
  ['an app-only round', { controlChange: false }, protocol, [app]],
  ['an unmarked mixed round', {}, {}, [control, app]],
]) {
  test(`production planning permits ${description}`, async (t) => {
    const { decisions, verifyWeb } = await fixture(t, changes)(config);
    assert.deepEqual(
      decisions
        .filter(({ shouldRun }) => shouldRun)
        .map(({ workflowName }) => workflowName),
      expected
    );
    assert.equal(verifyWeb, true);
  });
}

test('production planning rejects an unsupported protocol marker', async (t) => {
  await assert.rejects(
    fixture(t)({ 'protocol-change': 'unknown' }),
    /Invalid protocol-change/u
  );
});
