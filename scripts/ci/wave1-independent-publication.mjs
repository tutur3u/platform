import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { executeGatedPublisher } from './satellite-upload-gate.mjs';
import { assertProductionGitRef } from './web-vinext-hosted-pin.mjs';

export function wave1ReleaseRef(env, sha) {
  if (env.WAVE1_INDEPENDENT_RELEASE !== 'true') return 'refs/heads/production';
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(
    env.GITHUB_WORKFLOW_REF,
    'tutur3u/platform/.github/workflows/wave1-native-production.yaml@refs/heads/main'
  );
  assert.equal(env.WAVE1_REQUESTED_SHA, sha);
  assert.equal(env.GITHUB_SHA, sha);
  assert.equal(env.DEPLOY_COORDINATOR_MODE, 'enforce');
  return 'refs/heads/main';
}

export function wave1EffectFence(env, sha, { recovery = false } = {}) {
  if (wave1ReleaseRef(env, sha) !== 'refs/heads/main') return undefined;
  const coordinatorEnv = { ...env };
  delete coordinatorEnv.WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN;
  delete coordinatorEnv.WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN;
  const checkEnv = recovery
    ? { ...coordinatorEnv, DC_RECOVERY: 'true' }
    : coordinatorEnv;
  return () => {
    execFileSync(
      process.execPath,
      ['scripts/ci/deploy-coordinator-client.mjs', 'check'],
      { env: checkEnv, timeout: 30_000, stdio: 'inherit' }
    );
    if (!recovery) assertProductionGitRef(sha, undefined, 'main');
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
