const assert = require('node:assert/strict');
const { readWorkflowJobBlock } = require('./workflow-config-test-helpers.js');

// These two prove an identity to the cache Worker and never see the signing key.
const identified = ['write-shared-cache', 'stop-shared-cache'];

function cachePermissions(file, id) {
  if (file !== 'type-check.yaml' || id === 'mirror-snapshots')
    return { contents: 'read' };
  return {
    actions: 'read',
    contents: 'read',
    ...(identified.includes(id) && { 'id-token': 'write' }),
  };
}

function assertCacheEnvironments(file, jobs) {
  for (const [id, job] of Object.entries(jobs)) {
    if (!Object.hasOwn(job, 'environment')) continue;
    assert.ok(
      [
        'turbo-unit-tests.yaml',
        'type-check.yaml',
        'app-builds-affected.yaml',
      ].includes(file),
      file
    );
    assert.ok(
      (file === 'type-check.yaml' && identified.includes(id)) ||
        ['publish-snapshots', 'mirror-snapshots'].includes(id),
      id
    );
    assert.equal(job.environment, 'turbo-cache-main');
    assert.deepEqual(job.permissions, cachePermissions(file, id));
    assert.equal(job['runs-on'], 'ubuntu-latest');
    assert.ok(job.if.includes("github.ref == 'refs/heads/main'"));
    assert.ok(job.if.includes("github.repository == 'tutur3u/platform'"));
    assert.ok(
      job.if.includes(
        file === 'app-builds-affected.yaml'
          ? "github.event_name == 'workflow_dispatch'"
          : "github.event_name == 'push'"
      )
    );
  }
}

function assertCoverageTask() {
  const testJob = readWorkflowJobBlock('turbo-unit-tests.yaml', 'test-shards');

  assert.match(
    testJob,
    /uses: \.\/\.github\/actions\/run-with-turbo-remote-cache/u
  );
  assert.match(
    testJob,
    /command: node scripts\/ci\/run-test-shard\.js .* --coverage/u
  );
  assert.match(testJob, /UNIT_TEST_REUSE: /u);
  assert.match(testJob, /github\.event_name != 'pull_request'/u);
  assert.doesNotMatch(testJob, /secrets\.TURBO_/u);
  const publisher = readWorkflowJobBlock(
    'turbo-unit-tests.yaml',
    'publish-snapshots'
  );
  assert.match(publisher, /github\.actor != 'dependabot\[bot\]'/u);
  assert.match(publisher, /github\.triggering_actor != 'dependabot\[bot\]'/u);
  assert.doesNotMatch(
    testJob,
    /CI_RETRY_MAX_ATTEMPTS|run-with-backoff\.sh node/u
  );
  assert.doesNotMatch(testJob, /^\s+run:.*turbo:local run test/mu);
}

module.exports = {
  assertCacheEnvironments,
  assertCoverageTask,
  cachePermissions,
  identified,
};
