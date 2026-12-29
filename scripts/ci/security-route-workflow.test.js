const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readWorkflow, workflowsDir } = require('./workflow-yaml-test-helper');

const FILE = 'route-permissions.yaml';
const workflow = readWorkflow(FILE, { raw: true });
const text = fs.readFileSync(path.join(workflowsDir, FILE), 'utf8');
const { changes, inventory } = workflow.jobs;

test('the route check has its own daily workflow, apart from the secret scan', () => {
  assert.deepEqual(workflow.on.schedule, [{ cron: '0 20 * * *' }]);
  assert.ok(Object.hasOwn(workflow.on, 'workflow_dispatch'));
  assert.equal(
    inventory.if,
    "(github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') && github.ref == format('refs/heads/{0}', github.event.repository.default_branch)"
  );
  const scan = inventory.steps.find((step) => step.run);
  assert.equal(
    scan.run,
    'node scripts/ci/security-route-permissions.js --summary'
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
  }
  assert.doesNotMatch(
    text,
    /\bsecrets\b|github\.token|GITHUB_TOKEN|actions\/cache|--write-baseline|bun install|npm (?:ci|install)/
  );
});

test('the daily run uploads nothing, a change uploads only its own findings', (t) => {
  const uploads = (job) =>
    job.steps.filter((step) =>
      step.uses?.startsWith('actions/upload-artifact')
    );
  assert.equal(uploads(inventory).length, 0);
  assert.equal(uploads(changes).length, 1);
  const [upload] = uploads(changes);
  assert.equal(upload.if, 'always()');
  assert.equal(upload.with.path, '${{ runner.temp }}/route-findings.json');
  assert.equal(upload.with['if-no-files-found'], 'error');

  const cut = changes.steps.find((step) => step.run?.includes('jq'));
  assert.equal(cut.if, 'always()');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'route-findings-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const cutReport = () =>
    spawnSync('bash', ['-e', '-c', cut.run], {
      env: { PATH: process.env.PATH, RUNNER_TEMP: dir },
    }).status;
  assert.notEqual(cutReport(), 0, 'a missing report fails');
  const findings = [{ kind: 'route', file: 'changed' }];
  fs.writeFileSync(
    path.join(dir, 'route-changes.json'),
    JSON.stringify({ findings, current: ['other'], known: ['other'] })
  );
  assert.equal(cutReport(), 0);
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(dir, 'route-findings.json'), 'utf8')),
    { findings }
  );
});

test('pull requests and pushes to main run the change check, forks included', () => {
  // pull_request gives a fork a read-only token and no secrets. The events
  // that run with the base repository's rights are never used.
  assert.deepEqual(Object.keys(workflow.on).sort(), [
    'pull_request',
    'push',
    'schedule',
    'workflow_dispatch',
  ]);
  assert.equal(workflow.on.pull_request, null);
  assert.deepEqual(workflow.on.push, { branches: ['main'] });
  assert.equal(
    changes.if,
    "github.event_name == 'pull_request' || github.event_name == 'push'"
  );
  const check = changes.steps.find((step) => step.run);
  assert.equal(check['continue-on-error'], undefined);
  assert.deepEqual(check.env, {
    EVENT_NAME: '${{ github.event_name }}',
    PUSH_BASE: '${{ github.event.before }}',
  });
  // Event values reach the script as variables, never as script text.
  assert.doesNotMatch(check.run, /\$\{\{/);
});
