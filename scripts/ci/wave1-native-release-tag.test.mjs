import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isWave1PublisherBranch,
  wave1RunBranch,
} from './wave1-independent-publication.mjs';
import { setup, sha } from './wave1-native-production-test-helper.mjs';

const tagName = `release/mail/${sha.slice(0, 12)}`;

// The environment of the publish job when the hourly driver dispatches it.
function dispatched(t, ref = `refs/tags/${tagName}`) {
  const p = setup(t, { app: 'mail' });
  const env = {
    ...p.env,
    APP: 'mail',
    WAVE1_INDEPENDENT_RELEASE: 'true',
    WAVE1_REQUESTED_SHA: sha,
    DEPLOY_COORDINATOR_MODE: 'enforce',
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_REF: ref,
    GITHUB_WORKFLOW_REF: `tutur3u/platform/.github/workflows/wave1-native-production.yaml@${ref}`,
  };
  p.state.runBranch = ref.replace(/^refs\/(?:heads|tags)\//u, '');
  const run = (mode, drop) => {
    const stepEnv = { ...env };
    for (const name of drop) delete stepEnv[name];
    return p.run({
      argv: ['mail', sha, mode],
      env: stepEnv,
    });
  };
  return {
    state: p.state,
    preflight: () =>
      run('preflight', ['WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN']),
    recover: () =>
      run('recover', [
        'WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN',
        'GITHUB_TOKEN',
      ]),
  };
}

for (const ref of ['refs/heads/main', `refs/tags/${tagName}`])
  test(`preflight and recovery accept a release dispatch from ${ref}`, async (t) => {
    const p = dispatched(t, ref);
    // No receipt yet, so recovery has nothing to restore.
    assert.deepEqual(await p.recover(), { state: 'no-receipt' });
    assert.equal((await p.preflight()).state, 'preflight');
    assert.equal(p.state.writes, 0);
  });

for (const ref of [
  `refs/tags/release/calendar/${sha.slice(0, 12)}`,
  `refs/tags/release/mail/${'0'.repeat(12)}`,
  `refs/heads/${tagName}`,
  'refs/heads/production',
])
  test(`preflight and recovery refuse ${ref} before any read`, async (t) => {
    const p = dispatched(t, ref);
    await assert.rejects(p.preflight());
    await assert.rejects(p.recover());
    assert.deepEqual(p.state.calls, []);
  });

for (const branch of ['main', `release/mail/${'b'.repeat(12)}`])
  test(`an unfinished upload from an earlier run on ${branch} stops the next release`, async (t) => {
    const p = dispatched(t);
    p.state.prior = true;
    p.state.priorBranch = branch;
    await assert.rejects(
      p.preflight(),
      /Earlier production upload started or is unknown/
    );
    assert.equal(p.state.writes, 0);
  });

test('a run is matched by the branch or tag GitHub records for it', () => {
  const env = { WAVE1_INDEPENDENT_RELEASE: 'true' };
  assert.equal(wave1RunBranch({}), 'production');
  assert.equal(
    wave1RunBranch({ ...env, GITHUB_REF: 'refs/heads/main' }),
    'main'
  );
  assert.equal(
    wave1RunBranch({ ...env, GITHUB_REF: `refs/tags/${tagName}` }),
    tagName
  );
  for (const name of ['main', 'production', tagName])
    assert.ok(isWave1PublisherBranch(name), name);
  for (const name of ['feature', 'release-candidate/x', undefined, null])
    assert.ok(!isWave1PublisherBranch(name), String(name));
});
