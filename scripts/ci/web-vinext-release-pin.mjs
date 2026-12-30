import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  requirePinnedPublish,
  confirmPinnedRelease,
} from './pinned-source.mjs';

import { spawnSync } from 'node:child_process';
import { freshReleaseRead } from './pinned-source.mjs';
const read = (args) =>
  freshReleaseRead(args, (file, argv, options) =>
    spawnSync(file, argv, {
      ...options,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        GH_TOKEN: process.env.GH_TOKEN,
      },
    })
  );
export function assertClaim(env, gh = read) {
  const repo = 'tutur3u/platform';
  const path = '.github/workflows/web-vinext-families-publish.yaml';
  assert.match(env.GITHUB_RUN_ID, /^[1-9]\d{0,19}$/u);
  const run = gh(['api', `repos/${repo}/actions/runs/${env.GITHUB_RUN_ID}`]);
  assert.equal(String(run.id), env.GITHUB_RUN_ID);
  assert.equal(run.head_sha, env.VINEXT_WORKFLOW_SHA);
  assert.equal(run.head_branch, 'main');
  assert.equal(run.repository?.full_name, repo);
  assert.equal(run.head_repository?.full_name, repo);
  assert.equal(run.event, 'workflow_dispatch');
  assert.ok([path, path + '@refs/heads/main'].includes(run.path));
  assert.equal(run.run_attempt, 1);
  assert.equal(run.status, 'in_progress');
  return String(run.id);
}
async function activeVersion(provider, state, expected) {
  const current = await provider.active(state.target.family);
  if (expected) assert.equal(current.id, expected.id);
  // The snapshot proved this exact deployment. A listed cut-off stage keeps its
  // candidate at 0% there; the readback after promotion allows no second version.
  const versions = expected
    ? current.versions.filter(({ percentage }) => percentage !== 0)
    : current.versions;
  assert.equal(versions.length, 1);
  assert.equal(versions[0].percentage, 100);
  return versions[0].version_id;
}

const bytes = (directory) =>
  readFileSync(join(directory, 'sealed', 'receipt.json'));
export const receiptHash = (directory) =>
  createHash('sha256').update(bytes(directory)).digest('hex');

// The protected workflow holds web-vinext-production-publish across all
// families. Check each distinct preimage once before the first upload.
export async function startPins(
  plan,
  directory,
  env,
  writes,
  provider,
  check = requirePinnedPublish,
  claim = assertClaim
) {
  const artifact = bytes(directory);
  const pins = new Map();
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.match(env.GITHUB_RUN_ID, /^[1-9]\d{0,19}$/u);
  for (const {
    before: { sha: live },
  } of writes) {
    if (pins.has(live)) continue;
    pins.set(
      live,
      await check({
        gh: read,
        readCurrent: async () => {
          for (const state of writes)
            if (state.before.sha === live) {
              assert.equal(
                await activeVersion(provider, state, state.before.deployment),
                state.before.version.id
              );
            }
          return {
            claim: { app: 'web', source: plan.sha, id: claim(env) },
            live,
          };
        },
        app: 'web',
        source: plan.sha,
        dispatch: env.VINEXT_WORKFLOW_SHA,
        claim: { app: 'web', source: plan.sha, id: env.GITHUB_RUN_ID },
        live,
        artifact,
        digest: plan.receiptHash,
        toolVersions: {
          workflow: plan.build.workflowSha,
          tooling: plan.build.toolingSha256,
        },
      })
    );
  }
  return pins;
}

export async function finishPin(receipt, observed, provider, state) {
  assert.ok(
    observed.length > 0 && observed.every((sha) => sha === observed[0]),
    'Missing or mixed live identities'
  );
  return confirmPinnedRelease({
    receipt,
    live: observed[0],
    deploymentId: state.candidate.id,
    readDestination: async () => ({
      app: 'web',
      source: observed[0],
      deploymentId: await activeVersion(provider, state),
    }),
  });
}
