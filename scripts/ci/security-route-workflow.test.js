const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { readWorkflow, workflowsDir } = require('./workflow-yaml-test-helper');

const FILE = 'route-permissions.yaml';
const workflow = readWorkflow(FILE, { raw: true });
const text = fs.readFileSync(path.join(workflowsDir, FILE), 'utf8');
const { inventory } = workflow.jobs;

test('the route check has its own daily workflow, apart from the secret scan', () => {
  assert.deepEqual(workflow.on.schedule, [{ cron: '0 20 * * *' }]);
  assert.ok(Object.hasOwn(workflow.on, 'workflow_dispatch'));
  assert.match(inventory.if, /github\.event\.repository\.default_branch/);
  const scan = inventory.steps.find((step) => step.run);
  assert.equal(
    scan.run,
    'node scripts/ci/security-route-permissions.js "${{ runner.temp }}/routes.json"'
  );
  assert.equal(scan['continue-on-error'], undefined);
  assert.doesNotMatch(
    fs.readFileSync(path.join(workflowsDir, 'security-scan.yaml'), 'utf8'),
    /security-route-/
  );
});

test('the route check holds read access only and uses no secrets', () => {
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  for (const job of Object.values(workflow.jobs)) {
    assert.equal(job.permissions, undefined);
    assert.equal(job['runs-on'], 'ubuntu-latest');
    assert.ok(job['timeout-minutes'] <= 15);
    for (const step of job.steps) {
      if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/);
      if (step.uses?.startsWith('actions/checkout'))
        assert.equal(step.with['persist-credentials'], false);
    }
    const upload = job.steps.find((step) =>
      step.uses?.startsWith('actions/upload-artifact')
    );
    assert.equal(upload.if, 'always()');
    assert.equal(upload.with['if-no-files-found'], 'error');
  }
  assert.doesNotMatch(
    text,
    /\bsecrets\b|github\.token|GITHUB_TOKEN|pull_request_target|workflow_run|actions\/cache|--write-baseline|bun install|npm (?:ci|install)/
  );
});
