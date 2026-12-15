const assert = require('node:assert/strict');
const test = require('node:test');
const {
  cacheAction,
  cacheBindings,
  secrets,
  vars,
  workflow,
} = require('./turbo-unit-cache-test-helper');

function cacheInputs(t, github, jobId = 'test-shards') {
  const { steps } = cacheBindings(t, github, jobId);
  const consumers = steps.filter((step) => step.uses === cacheAction);
  assert.equal(consumers.length, jobId === 'test-shards' ? 3 : 2);
  if (jobId === 'test-shards') {
    for (const step of consumers) {
      assert.equal(step.with['require-signature'], 'true');
    }
  }
  return consumers.map((step) =>
    ['api', 'team', 'token', 'signature-key'].map((key) => step.with[key] ?? '')
  );
}

for (const [event_name, ref, actor = 'maintainer'] of [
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
    assert.deepEqual(cacheInputs(t, github), [['', '', '', ''], ...local]);
    if (event_name === 'pull_request' || event_name === 'merge_group') {
      assert.deepEqual(cacheInputs(t, github, 'test-shards-pr'), local);
    }
  });
}

for (const event_name of ['push', 'workflow_dispatch']) {
  for (const ref of ['refs/heads/main', 'refs/heads/production']) {
    test(`unit cache receives signed inputs for ${event_name} ${ref}`, (t) => {
      const signed = [
        'https://turbo-cache.tuturuuu.com',
        'tuturuuu',
        secrets.TURBO_CACHE_GHA_TOKEN,
        secrets.TURBO_REMOTE_CACHE_SIGNATURE_KEY,
      ];
      assert.deepEqual(
        cacheInputs(t, {
          event_name,
          ref,
          actor: 'maintainer',
        }),
        [signed, signed, signed]
      );
    });
  }
}

test('the repository switch keeps the signed types step local', (t) => {
  vars.TURBO_REMOTE_CACHE_DISABLED = 'true';
  t.after(() => delete vars.TURBO_REMOTE_CACHE_DISABLED);
  const [seed] = cacheInputs(t, {
    event_name: 'push',
    ref: 'refs/heads/main',
    actor: 'maintainer',
  });
  assert.equal(seed[0], '');
});

test('only the trusted unit job runs the signed setup client', () => {
  const seed = workflow.jobs['test-shards'].steps.find(
    (step) => step.name === 'Seed or restore signed types build'
  );
  assert.equal(seed.uses, cacheAction);
  assert.match(seed.with.command, /turbo-setup-cache\.mjs --seed/u);
  assert.doesNotMatch(seed.with.command, /--restore|turbo:local/u);
  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (id === 'test-shards') continue;
    assert.doesNotMatch(JSON.stringify(job), /turbo-setup-cache/u, id);
  }
});
