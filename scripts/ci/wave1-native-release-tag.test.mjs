import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  isWave1PublisherBranch,
  splitUploadEnv,
  wave1EffectFence,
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

const uploadStep = {
  APP: 'mail',
  WAVE1_INDEPENDENT_RELEASE: 'true',
  WAVE1_REQUESTED_SHA: sha,
  GITHUB_SHA: sha,
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_REF: `refs/tags/${tagName}`,
  GITHUB_WORKFLOW_REF: `tutur3u/platform/.github/workflows/wave1-native-production.yaml@refs/tags/${tagName}`,
  DEPLOY_COORDINATOR_MODE: 'enforce',
  WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN: 'deploy-fixture',
  GH_TOKEN: 'read-fixture',
  DC_RELEASE_READ_TOKEN: 'true',
};

test('the upload step refuses a GitHub token without the opt-in and a release tag', () => {
  for (const change of [
    { DC_RELEASE_READ_TOKEN: undefined },
    { DC_RELEASE_READ_TOKEN: 'false' },
    { GITHUB_REF: 'refs/heads/main' },
    { GITHUB_REF: `refs/heads/${tagName}` },
    { GITHUB_EVENT_NAME: 'push' },
    { WAVE1_INDEPENDENT_RELEASE: 'false' },
  ])
    assert.throws(
      () => splitUploadEnv({ ...uploadStep, ...change }),
      /needs the lease opt-in and a release tag/,
      JSON.stringify(change)
    );
  assert.throws(
    () => splitUploadEnv({ ...uploadStep, GITHUB_TOKEN: 'read-fixture' }),
    /Read credentials forbidden in upload step/
  );
  // A release from main has no token, as before.
  const { GH_TOKEN: _token, ...withoutToken } = uploadStep;
  const split = splitUploadEnv({
    ...withoutToken,
    GITHUB_REF: 'refs/heads/main',
  });
  assert.equal(split.leaseEnv.GH_TOKEN, undefined);
  assert.equal(split.uploadEnv.DC_RELEASE_READ_TOKEN, undefined);
});

test('only the forward lease check receives the token', () => {
  const { leaseEnv, uploadEnv } = splitUploadEnv(uploadStep);
  assert.equal('GH_TOKEN' in uploadEnv, false);
  assert.equal('DC_RELEASE_READ_TOKEN' in uploadEnv, false);
  const calls = [];
  const exec = (command, args, options) => {
    calls.push({ command, args, env: options.env });
    if (command === 'git') return `${sha}\trefs/heads/main\n`;
  };
  wave1EffectFence(leaseEnv, sha, { exec })();
  wave1EffectFence(uploadEnv, sha, { recovery: true, exec })();
  const [forward, git, recovery, ...rest] = calls;
  assert.equal(rest.length, 0);
  assert.deepEqual(forward.args, [
    'scripts/ci/deploy-coordinator-client.mjs',
    'check',
  ]);
  assert.equal(forward.env.GH_TOKEN, 'read-fixture');
  assert.equal(forward.env.DC_RELEASE_READ_TOKEN, 'true');
  assert.equal(git.command, 'git');
  assert.ok(!Object.values(git.env).includes('read-fixture'));
  assert.equal(recovery.env.DC_RECOVERY, 'true');
  assert.equal('GH_TOKEN' in recovery.env, false);
  for (const { env } of [forward, git, recovery])
    assert.ok(!Object.values(env).includes('deploy-fixture'));
  // The publisher gives the token's environment to its two forward checks and
  // to nothing else; every other use there is the environment without it.
  const source = readFileSync(
    new URL('./wave1-native-production.mjs', import.meta.url),
    'utf8'
  );
  assert.equal(source.match(/\bleaseEnv\b/gu).length, 3);
  assert.equal(source.match(/wave1EffectFence\(leaseEnv, sha\)/gu).length, 2);
  assert.match(source, /uploadEnv: env \} = inputs\)/u);
});
