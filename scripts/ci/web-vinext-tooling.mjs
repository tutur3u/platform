import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

// Bind modes, paths and Git object IDs, including shared helper scripts and
// dependency resolution. Read the commit tree even on a sparse checkout.
export function toolingDigest(workflowSha, exec = execFileSync) {
  assert.match(workflowSha, /^[0-9a-f]{40}$/u);
  const tree = exec(
    'git',
    [
      'ls-tree',
      '-rz',
      workflowSha,
      '--',
      '.github/workflows/web-vinext-families-build.yaml',
      '.github/workflows/web-vinext-families-publish.yaml',
      '.github/actions/setup-bun-with-retry',
      '.node-version',
      'bun.lock',
      'package.json',
      '.npmrc',
      'bunfig.toml',
      'patches',
      'scripts/ci',
      'scripts/safe-fs.js',
      'scripts/active-app-mounts.mjs',
      'scripts/web-mount-activations',
      'scripts/apex-migration.mjs',
      'scripts/redirect-preimage.mjs',
      'packages/utils/src/app-mounts.ts',
      'packages/utils/src/legacy-redirect-defaults.mjs',
    ],
    { maxBuffer: 16 * 1024 * 1024 }
  );
  assert.ok(tree.length, 'Missing release tooling');
  return createHash('sha256').update(tree).digest('hex');
}

export function assertTooling(identity, workflowSha, digest = toolingDigest) {
  assert.equal(
    identity?.toolingSha256,
    digest(workflowSha),
    'Release tooling changed since sealing. Build a fresh seal.'
  );
}
