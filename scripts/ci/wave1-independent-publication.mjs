import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { parseReleaseTagRef } from './independent-release-ci.mjs';
import { executeGatedPublisher } from './satellite-upload-gate.mjs';
import { assertProductionGitRef } from './web-vinext-hosted-pin.mjs';

export function wave1ReleaseRef(env, sha) {
  if (env.WAVE1_INDEPENDENT_RELEASE !== 'true') return 'refs/heads/production';
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  const ref = env.GITHUB_REF ?? '';
  const tag = parseReleaseTagRef(ref);
  assert.ok(
    ref === 'refs/heads/main' || tag !== null,
    'Wave-1 independent release requires refs/heads/main or refs/tags/release/<app>/<sha12>'
  );
  if (tag) {
    assert.ok(
      String(sha ?? '').startsWith(tag.sha12),
      'Release tag SHA prefix differs from source'
    );
    assert.ok(
      env.APP && env.APP !== 'all',
      'Wave-1 release tag dispatch requires a concrete app'
    );
    assert.equal(
      tag.scope,
      env.APP,
      `Release tag scope '${tag.scope}' does not match app '${env.APP}'`
    );
  }
  assert.equal(
    env.GITHUB_WORKFLOW_REF,
    `tutur3u/platform/.github/workflows/wave1-native-production.yaml@${ref}`
  );
  assert.equal(env.WAVE1_REQUESTED_SHA, sha);
  assert.equal(env.GITHUB_SHA, sha);
  assert.equal(env.DEPLOY_COORDINATOR_MODE, 'enforce');
  return 'refs/heads/main';
}

/**
 * Refuses a run whose ref is not the one its publication path admits. For an
 * independent release wave1ReleaseRef itself admits only main or the app's own
 * release tag for this SHA; it returns the branch the source must be on, not
 * the dispatched ref.
 */
export function assertWave1ReleaseRef(env, sha) {
  const branch = wave1ReleaseRef(env, sha);
  if (branch !== 'refs/heads/main') assert.equal(env.GITHUB_REF, branch);
}

/** The name GitHub records as this publication run's `head_branch`. */
export function wave1RunBranch(env) {
  if (env.WAVE1_INDEPENDENT_RELEASE !== 'true') return 'production';
  return parseReleaseTagRef(env.GITHUB_REF)?.tagName ?? 'main';
}

/** Whether a run on this branch or tag may have published a wave-1 app. */
export function isWave1PublisherBranch(name) {
  return (
    ['main', 'production'].includes(name) ||
    parseReleaseTagRef(`refs/tags/${name}`) !== null
  );
}

/**
 * The upload step's only GitHub credential is the job's read token, for its
 * own forward lease checks on a release-tag dispatch. Any other GitHub token
 * there is refused. Everything else the step runs gets `uploadEnv`, which
 * never holds the token.
 */
export function splitUploadEnv(env) {
  const { GH_TOKEN: token, DC_RELEASE_READ_TOKEN: optIn, ...uploadEnv } = env;
  assert.ok(!env.GITHUB_TOKEN, 'Read credentials forbidden in upload step');
  if (!token) return { leaseEnv: uploadEnv, uploadEnv };
  assert.ok(
    optIn === 'true' &&
      env.WAVE1_INDEPENDENT_RELEASE === 'true' &&
      env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
      parseReleaseTagRef(env.GITHUB_REF) !== null,
    'Upload step GitHub token needs the lease opt-in and a release tag'
  );
  return { leaseEnv: env, uploadEnv };
}

export function wave1EffectFence(
  env,
  sha,
  { recovery = false, exec = execFileSync } = {}
) {
  if (wave1ReleaseRef(env, sha) !== 'refs/heads/main') return undefined;
  const coordinatorEnv = { ...env };
  delete coordinatorEnv.WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN;
  delete coordinatorEnv.WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN;
  const checkEnv = recovery
    ? { ...coordinatorEnv, DC_RECOVERY: 'true' }
    : coordinatorEnv;
  return () => {
    exec(
      process.execPath,
      ['scripts/ci/deploy-coordinator-client.mjs', 'check'],
      { env: checkEnv, timeout: 30_000, stdio: 'inherit' }
    );
    if (!recovery) assertProductionGitRef(sha, exec, 'main');
  };
}

export function wave1GuardedUpload({
  env,
  provider,
  token,
  profile,
  verifyDeployment,
  revalidate,
}) {
  if (!revalidate) return undefined;
  return (command, args, cwd) =>
    executeGatedPublisher(
      command,
      args,
      env,
      {
        account: profile.accountId,
        worker: profile.name,
        token,
        cloudflare: provider,
        reserve: revalidate,
        verifyDeployment,
        revalidate,
      },
      { cwd, timeout: 180_000 }
    );
}
