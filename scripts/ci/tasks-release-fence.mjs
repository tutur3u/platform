import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VERSION_ID } from './cf-build-output-publisher.mjs';
import { requireForwardRelease } from './control-worker-release.mjs';
import { readConfig } from './deploy-coordinator-client.mjs';
import { leaseDeadline } from './deploy-coordinator-grant-policy.mjs';
import { parseReleaseTagRef } from './independent-release-ci.mjs';
import { executeGatedPublisher } from './satellite-upload-gate.mjs';
import { TASKS_WORKER } from './tasks-cf-upload.mjs';
import { assertProductionGitRef } from './web-vinext-hosted-pin.mjs';

export function requireTasksForward({
  previousSha,
  sourceSha,
  token,
  fetcher,
}) {
  return requireForwardRelease({
    live: previousSha,
    source: sourceSha,
    release: true,
    token,
    fetcher,
  });
}

export function assertTasksNotStopped(env = process.env) {
  assert.ok(
    !existsSync(`${readConfig(env).stateFile}.stopped`),
    'Tasks release was stopped'
  );
}

export function tasksReleaseFence(env, sha, { exec = execFileSync } = {}) {
  if (env.TASKS_INDEPENDENT_RELEASE !== 'true') return undefined;
  assert.equal(env.GITHUB_ACTIONS, 'true');
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  const tag = parseReleaseTagRef(env.GITHUB_REF);
  assert.ok(
    env.GITHUB_REF === 'refs/heads/main' || tag !== null,
    'Tasks independent release requires refs/heads/main or refs/tags/release/tasks/<sha12>'
  );
  if (tag) {
    assert.equal(tag.scope, 'tasks', 'Tasks release tag scope must be tasks');
    assert.ok(
      String(sha ?? '').startsWith(tag.sha12),
      'Tasks release tag SHA prefix differs from source'
    );
  }
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(
    env.GITHUB_WORKFLOW_REF,
    `tutur3u/platform/.github/workflows/tasks-cloudflare.yaml@${env.GITHUB_REF}`
  );
  assert.equal(env.TASKS_PUBLICATION_ENVIRONMENT, 'tasks-production');
  assert.equal(env.TASKS_REQUESTED_SHA, sha);
  assert.equal(env.GITHUB_SHA, sha);
  assert.equal(env.DEPLOY_COORDINATOR_MODE, 'enforce');
  assert.equal(env.DC_PROJECT, 'tasks');
  assert.equal(env.DC_ENVIRONMENT, 'production');
  const coordinatorEnv = { ...env };
  delete coordinatorEnv.CLOUDFLARE_API_TOKEN;
  delete coordinatorEnv.GH_TOKEN;
  delete coordinatorEnv.DC_RELEASE_READ_TOKEN;
  // Only an opted-in forward check of a release tag gets the job's read token;
  // a recovery check asks GitHub nothing.
  const forwardEnv =
    tag && env.DC_RELEASE_READ_TOKEN === 'true' && env.GH_TOKEN
      ? {
          ...coordinatorEnv,
          GH_TOKEN: env.GH_TOKEN,
          DC_RELEASE_READ_TOKEN: 'true',
        }
      : coordinatorEnv;
  const check = (phase, checkEnv) =>
    exec(
      process.execPath,
      ['scripts/ci/deploy-coordinator-client.mjs', phase],
      { env: checkEnv, timeout: 30_000, stdio: 'inherit' }
    );
  const lease = () => check('check', forwardEnv);
  return {
    lease,
    previewTimeRemaining(now = Date.now()) {
      const { stateFile } = readConfig(env);
      const renewalFile = `${stateFile}.renewal`;
      const state = JSON.parse(readFileSync(stateFile, 'utf8'));
      const renewal = existsSync(renewalFile)
        ? JSON.parse(readFileSync(renewalFile, 'utf8'))
        : null;
      const deadline = leaseDeadline(state, renewal);
      assert.ok(
        Number.isFinite(deadline),
        'Tasks preview lease deadline is missing'
      );
      // Leave time for deployment readback and the activation fence.
      return Math.max(0, deadline - now - 90_000);
    },
    recovery() {
      check('check-tasks-recovery', coordinatorEnv);
    },
    forward() {
      lease();
      assertProductionGitRef(sha, exec, 'main');
      assertTasksNotStopped(env);
    },
  };
}

export function tasksGuardedUpload({ directory, env, gate }) {
  const receipt = join(directory, 'uploaded-version-id');
  return async ({ build, message }, { inheritedSecrets, onUploaded }) => {
    try {
      const output = await executeGatedPublisher(
        process.execPath,
        [
          'scripts/ci/tasks-cf-upload.mjs',
          'upload-prebuilt',
          build,
          message,
          receipt,
        ],
        env,
        { ...gate, worker: TASKS_WORKER },
        { input: JSON.stringify(inheritedSecrets), timeout: 180_000 }
      );
      return JSON.parse(output);
    } finally {
      if (existsSync(receipt)) {
        const uploaded = readFileSync(receipt, 'utf8');
        assert.match(uploaded, VERSION_ID, 'Invalid gated upload receipt');
        onUploaded(uploaded);
      }
    }
  };
}
