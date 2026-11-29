const assert = require('node:assert/strict');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');

test('Worlds Labs production inventory uses a restricted manual workflow', () => {
  const workflow = readWorkflow('worlds-labs-readonly-inventory.yaml', {
    raw: true,
  });
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  const inputs = workflow.on.workflow_dispatch.inputs;
  assert.equal(inputs.ack_id.required, true);
  assert.equal(inputs.ack_id.type, 'string');
  assert.equal(inputs.include_hive_postgres.default, false);
  assert.equal(inputs.include_hive_postgres.type, 'boolean');
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.deepEqual(workflow.concurrency, {
    group: 'worlds-labs-readonly-inventory',
    'cancel-in-progress': false,
  });

  assert.deepEqual(Object.keys(workflow.jobs), ['readonly-inventory']);
  const job = workflow.jobs['readonly-inventory'];
  assert.equal(
    job.if,
    "github.repository == 'tutur3u/platform' && github.event_name == 'workflow_dispatch' && (github.ref == 'refs/heads/main' || github.ref == 'refs/heads/production')"
  );
  assert.equal(job.environment, 'worlds-labs-readonly-production');
  assert.deepEqual(job['runs-on'], ['self-hosted', 'tuturuuu-protected']);
  assert.equal(job['timeout-minutes'], 10);
  assert.deepEqual(job.permissions, { contents: 'read', 'id-token': 'write' });
  assert.doesNotMatch(
    JSON.stringify(workflow),
    /PRODUCTION_DB_PASSWORD|SUPABASE_ACCESS_TOKEN|R2_BACKUP_/
  );

  const [checkout, setup, psql, runner, upload] = job.steps;
  assert.equal(job.steps.length, 5);
  assert.equal(
    checkout.uses,
    'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1'
  );
  assert.deepEqual(checkout.with, {
    ref: '${{ github.sha }}',
    'persist-credentials': false,
  });
  assert.equal(
    setup.uses,
    'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1'
  );
  assert.equal(setup.with['package-manager-cache'], false);
  assert.equal(psql.run, 'psql --version');
  assert.equal(runner.run, 'node scripts/worlds/run-readonly-inventory.mjs');
  assert.equal(runner.env.INVENTORY_ACK_ID, '${{ inputs.ack_id }}');
  assert.equal(
    runner.env.INCLUDE_HIVE_POSTGRES,
    '${{ inputs.include_hive_postgres }}'
  );
  assert.equal(
    upload.uses,
    'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9'
  );
  assert.equal(upload.with['retention-days'], 7);
  assert.equal(upload.with['if-no-files-found'], 'error');
  assert.deepEqual(upload.with.path.trim().split('\n'), [
    '${{ runner.temp }}/worlds-labs-inventory/inventory-summary.json',
    '${{ runner.temp }}/worlds-labs-inventory/inventory-summary.md',
  ]);
});
