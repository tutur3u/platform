const assert = require('node:assert/strict');
const test = require('node:test');
const {
  cacheAction,
  cacheBindings,
} = require('./turbo-unit-cache-test-helper');

function cacheInputs(t, github, jobId = 'test-shards') {
  const { steps } = cacheBindings(t, github, jobId);
  const consumers = steps.filter((step) => step.uses === cacheAction);
  assert.equal(consumers.length, 2);
  return consumers.map((step) =>
    ['api', 'team', 'token', 'signature-key'].map((key) => step.with[key] ?? '')
  );
}

for (const [event_name, ref, actor = 'maintainer'] of [
  ['push', 'refs/heads/main'],
  ['workflow_dispatch', 'refs/heads/main'],
  ['push', 'refs/heads/production'],
  ['workflow_dispatch', 'refs/heads/production'],
  ['workflow_dispatch', 'refs/heads/Main'],
  ['Push', 'refs/heads/main'],
  ['workflow_dispatch', 'refs/heads/MAIN'],
  ['push', 'refs/heads/Production'],
  ['workflow_dispatch', 'refs/tags/main'],
  ['pull_request', 'refs/pull/1/merge'],
  ['merge_group', 'refs/heads/gh-readonly-queue/main/example'],
  ['pull_request_target', 'refs/heads/main'],
  ['workflow_run', 'refs/heads/main'],
  ['push', 'refs/heads/main', 'dependabot[bot]'],
  ['workflow_dispatch', 'refs/heads/production', 'dependabot[bot]'],
]) {
  test(`unit cache stays local for ${event_name} ${ref} by ${actor}`, (t) => {
    const github = { event_name, ref, actor };
    const local = [
      ['', '', '', ''],
      ['', '', '', ''],
    ];
    assert.deepEqual(cacheInputs(t, github), local);
    if (event_name === 'pull_request' || event_name === 'merge_group') {
      assert.deepEqual(cacheInputs(t, github, 'test-shards-pr'), local);
    }
  });
}

test('only isolated main jobs can sign task snapshots', () => {
  for (const file of [
    'turbo-unit-tests.yaml',
    'type-check.yaml',
    'app-builds-affected.yaml',
  ]) {
    const { jobs } = require('./workflow-yaml-test-helper').readWorkflow(file);
    for (const [id, job] of Object.entries(jobs)) {
      if (
        ![
          'recover-snapshots',
          'publish-snapshots',
          'mirror-snapshots',
        ].includes(id)
      ) {
        assert.doesNotMatch(
          JSON.stringify(job),
          /secrets\.TURBO_|turbo-setup-cache/
        );
        continue;
      }
      assert.equal(job.environment, 'turbo-cache-main');
      assert.equal(job['runs-on'], 'ubuntu-latest');
      assert.deepEqual(job.permissions, { contents: 'read' });
      for (const guard of [
        "github.event_name != 'merge_group'",
        "github.ref == 'refs/heads/main'",
        "github.repository == 'tutur3u/platform'",
        'github.run_attempt == 1',
        "github.actor != 'dependabot[bot]'",
        "github.triggering_actor != 'dependabot[bot]'",
      ])
        assert.ok(job.if.includes(guard));
      assert.doesNotMatch(
        JSON.stringify(job),
        /cache\/restore|bun install|secrets: inherit/
      );
      assert.equal(job.steps[0].with['persist-credentials'], false);
      assert.equal(job.steps[0].with.ref, '${{ github.sha }}');
      if (id === 'mirror-snapshots') {
        assert.equal(job.needs, 'publish-snapshots');
        assert.match(job.if, /github\.event_name == 'push'/);
        assert.doesNotMatch(JSON.stringify(job), /SIGNING_KEY/);
        assert.equal(job.steps.at(-1).env.SNAPSHOT_METHOD, 'PUT');
        continue;
      }
      if (id === 'recover-snapshots') {
        assert.match(job.if, /github\.event_name == 'workflow_dispatch'/);
        assert.doesNotMatch(
          JSON.stringify(job),
          /SIGNING_KEY|SNAPSHOT_METHOD":"PUT/
        );
        assert.equal(
          job.steps.find((x) => x.id === 'recovered').env.SNAPSHOT_METHOD,
          'GET'
        );
        continue;
      }
      assert.doesNotMatch(
        JSON.stringify(job),
        /SNAPSHOT_ACCESS|SNAPSHOT_WORKER_TOKEN|SNAPSHOT_METHOD/
      );
      assert.equal(
        job.steps.filter((x) =>
          JSON.stringify(x).includes('TURBO_SNAPSHOT_SIGNING_KEY')
        ).length,
        1
      );
      assert.match(
        job.steps.find((x) => x.id === 'signed').env.SNAPSHOT_SIGNING_KEY,
        /secrets\.TURBO_SNAPSHOT_SIGNING_KEY/
      );
    }
    assert.ok(jobs['publish-snapshots']);
  }
});
