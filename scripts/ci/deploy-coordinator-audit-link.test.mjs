import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { PROJECTS } from '../../apps/deploy-coordinator/src/projects.ts';

const require = createRequire(import.meta.url);
const { readAllWorkflows } = require('./workflow-yaml-test-helper');
const workflows = readAllWorkflows(undefined, { raw: true });

// A workflow_run token names the main tip, so each of these publishers reports
// the commit it published for the coordinator's audit link.
const PUBLISHED = {
  database: '${{ needs.evaluate-prerequisites.outputs.target_sha }}',
  'web-vinext':
    "${{ needs.admission.outputs.rollback_run_id == '' && needs.admission.outputs.sha || '' }}",
  discord: '${{ steps.trigger.outputs.head_sha }}',
};

const catalog = PROJECTS.filter((project) =>
  project.workflows.production.some((rule) => rule.workflowRun)
).map((project) => project.id);

const finishSteps = (id) =>
  Object.values(workflows)
    .flatMap((workflow) => Object.values(workflow.jobs ?? {}))
    .flatMap((job) => job.steps ?? [])
    .filter(
      (step) =>
        String(step.uses ?? '').endsWith('actions/deploy-coordinator') &&
        step.with?.phase === 'finish' &&
        step.with.project === id
    );

test('every workflow_run publisher is listed', () => {
  assert.deepEqual(catalog.toSorted(), Object.keys(PUBLISHED).toSorted());
});

for (const id of catalog)
  test(`${id} reports its published commit on finish`, () => {
    const steps = finishSteps(id).filter(
      (step) => step.with['artifact-kind'] === 'commit'
    );
    assert.equal(steps.length, 1);
    assert.equal(steps[0].with['artifact-id'], PUBLISHED[id]);
  });

test('the runbook names every project that accepts workflow_run', () => {
  const runbook = readFileSync(
    new URL(
      '../../apps/docs/build/devops/deployment-coordinator.mdx',
      import.meta.url
    ),
    'utf8'
  ).replace(/\s+/g, ' ');
  const named = /production rules that set `workflowRun`: ([^(]+) \(/.exec(
    runbook
  )?.[1];
  assert.deepEqual(
    [...(named ?? '').matchAll(/`([^`]+)`/g)].map(([, id]) => id).toSorted(),
    catalog.toSorted()
  );
});

test('the runbook states the break-glass approver and Automations writer split', () => {
  const runbook = readFileSync(
    new URL(
      '../../apps/docs/build/devops/deployment-coordinator.mdx',
      import.meta.url
    ),
    'utf8'
  );
  const section = (/### Break-glass\n([\s\S]*?)\n### /.exec(runbook)?.[1] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  assert.ok(section.length > 0, 'Break-glass section missing');
  assert.match(section, /Iris.*Security Desk.*approve.*never write/i);
  assert.match(
    section,
    /only Automations.*writes.*`DEPLOY_COORDINATOR_BREAK_GLASS`/i
  );
  assert.match(
    section,
    /recorded approval.*approver.*BG-id.*reason.*set time.*expiry/i
  );
  assert.match(section, /quoted in its receipt/i);
  assert.match(
    section,
    /No other thread, lane or unapproved script writes the variable/i
  );
  assert.match(section, /Automations deletes the variable.*with a receipt/i);
});
