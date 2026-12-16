// Cron Control's serving proof admits a release dispatch of its own release
// tag for the same SHA, and refuses every other tag or event without
// printing the proof.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SHA = 'a'.repeat(40);
const servingScript = fileURLToPath(
  new URL(
    '../../apps/cron-control/scripts/verify-already-serving.mjs',
    import.meta.url
  )
);
const servingInput = '{"metadata":"private fixture"}';
const servingSecret = Buffer.from(servingInput).toString('base64');
const runServingCheck = (env) =>
  spawnSync(process.execPath, [servingScript, 'check'], {
    encoding: 'utf8',
    env: {
      GITHUB_REPOSITORY: 'tutur3u/platform',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_SHA: SHA,
      CRON_CONTROL_SERVING_PROOF: servingSecret,
      CRON_COORDINATOR_PUBLISH: 'true',
      ...env,
    },
  });

const assertQuiet = (result) => {
  assert.ok(!`${result.stdout}${result.stderr}`.includes(servingInput));
  assert.ok(!`${result.stdout}${result.stderr}`.includes(servingSecret));
};

for (const [name, env] of [
  [
    "another app's release tag",
    { GITHUB_REF: `refs/tags/release/tasks/${SHA.slice(0, 12)}` },
  ],
  [
    'a release tag for a different SHA',
    { GITHUB_REF: `refs/tags/release/cron-control/${'b'.repeat(12)}` },
  ],
  [
    'a push of its own release tag',
    {
      GITHUB_REF: `refs/tags/release/cron-control/${SHA.slice(0, 12)}`,
      GITHUB_EVENT_NAME: 'push',
    },
  ],
]) {
  test(`a serving proof is refused from ${name} without printing it`, () => {
    const result = runServingCheck(env);
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /requires a platform release dispatch on main/);
    assertQuiet(result);
  });
}

test('a serving proof passes the ref check from its own release tag', () => {
  const result = runServingCheck({
    CRON_COORDINATOR_PUBLISH: 'false',
    GITHUB_REF: `refs/tags/release/cron-control/${SHA.slice(0, 12)}`,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /held by the coordinator/);
  assertQuiet(result);
});
