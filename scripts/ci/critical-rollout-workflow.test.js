const test = require('node:test');
const assert = require('node:assert/strict');
const { readWorkflow } = require('./workflow-yaml-test-helper.js');

test('the Cloudflare Web producer records a marker only after authenticated serving proof', () => {
  const workflow = readWorkflow('web-cloudflare-production.yaml');
  assert.deepEqual(Object.keys(workflow.on), [
    'workflow_call',
    'workflow_dispatch',
  ]);
  const job = workflow.jobs['Verify-Production'];
  // Production planner calls (never a direct production dispatch), or a main
  // dispatch that fails unless pinned to its own SHA.
  assert.equal(
    job.if,
    "github.repository == 'tutur3u/platform' && ( (github.ref == 'refs/heads/production' && !endsWith(github.workflow_ref, '/.github/workflows/web-cloudflare-production.yaml@refs/heads/production')) || (github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch'))"
  );
  assert.deepEqual(job.steps[0], {
    name: 'Require the requested main SHA',
    if: "github.ref == 'refs/heads/main'",
    env: { REQUESTED_SHA: '$' + '{{ inputs.sha }}' },
    run: 'test "$REQUESTED_SHA" = "$GITHUB_SHA"',
  });
  assert.deepEqual(job.permissions, { contents: 'read', deployments: 'write' });
  const proof = job.steps.findIndex(
    ({ run }) => run === 'node scripts/ci/verify-cloudflare-web-production.mjs'
  );
  const marker = job.steps.findIndex(
    ({ name }) => name === 'Record successful Cloudflare Web deployment marker'
  );
  assert.ok(proof >= 0 && marker > proof);
  assert.equal(job.steps[proof]['continue-on-error'], undefined);
  assert.match(job.steps[proof].env.CLOUDFLARE_API_TOKEN, /^\$\{\{ secrets\./);
  // Only the production planner records the migration-gating marker.
  assert.equal(job.steps[marker].if, "github.ref == 'refs/heads/production'");
  assert.equal(job.steps[1].with.ref, '$' + '{{ github.sha }}');
  assert.equal(job.steps[marker].env.CLOUDFLARE_API_TOKEN, undefined);
  assert.equal(
    job.steps[marker].env.DEPLOYMENT_MARKER_ENVIRONMENT,
    'cloudflare-production-web'
  );
  assert.equal(
    job.steps[marker].env.DEPLOYMENT_MARKER_SHA,
    job.steps[proof].env.TARGET_SHA
  );
  assert.equal(job.steps[marker].env.GITHUB_TOKEN, '$' + '{{ github.token }}');
});
