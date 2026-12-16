const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');

test('Parley qualifies staging and production native Start artifacts with stripped server maps and no production branch refs', () => {
  const workflow = readWorkflow('parley-cloudflare.yaml');
  const raw = fs.readFileSync(
    path.resolve(__dirname, '../../.github/workflows/parley-cloudflare.yaml'),
    'utf8'
  );
  assert.doesNotMatch(
    raw,
    /refs\/heads\/production/u,
    'Parley native workflow must not reference retired refs/heads/production'
  );

  for (const [jobName, profile] of [
    ['native', 'staging'],
    ['mounted-artifact', 'production'],
  ]) {
    const job = workflow.jobs[jobName];
    assert.ok(job, `missing ${jobName} job`);
    assert.equal(job.uses, './.github/workflows/native-start-app.yaml');
    assert.equal(job.with.app, 'parley');
    assert.equal(job.with.package, '@tuturuuu/parley');
    assert.equal(job.with['strip-server-source-maps'], true);
    assert.equal(
      job.with['profile-env'],
      `VITE_PARLEY_NATIVE_PROFILE=${profile}`
    );
    assert.equal(job.with['artifact-suffix'], profile);
    assert.equal(
      job.with['artifact-script'],
      'scripts/ci/parley-native-artifact.py'
    );
  }
});

test('Parley push and PR triggers include its native artifact script', () => {
  const workflow = readWorkflow('parley-cloudflare.yaml');
  assert.ok(
    fs.existsSync(path.resolve(__dirname, 'parley-native-artifact.py')),
    'parley-native-artifact.py must exist'
  );
  for (const event of ['push', 'pull_request']) {
    assert.ok(
      workflow.on[event].paths.includes('scripts/ci/parley-native-artifact.py'),
      `${event} must select scripts/ci/parley-native-artifact.py`
    );
  }
});
