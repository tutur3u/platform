// The digest under which our own machines may reuse a Type Check of main. It
// leaves out the platform, architecture and runner image, so it is weaker than
// the strict digest and has its own name and format. CI compares strict digests
// only and never accepts this one.
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { strictDigests } = require('./turbo-snapshot-strict');

// Bump when the meaning of a machine digest changes.
const rules = 1;
const pattern = /^v\d+-[0-9a-f]{64}$/;
// Its check is not repeatable, so it always runs.
const never = new Set(['apps/meet']);
// These files decide what a machine reuses. Changing one ends all reuse.
const own = [
  'scripts/ci/turbo-machine-check.js',
  'scripts/ci/turbo-machine-digest.js',
  'scripts/ci/turbo-machine-files.js',
];

// Maps each workspace to its machine digest and the workspaces it can read.
function machineDigests({ cwd = process.cwd(), rev = 'HEAD', node, bun }) {
  if (!node || !bun) throw new Error('Unknown toolchain');
  const { digests } = strictDigests({
    cwd,
    rev,
    toolchain: { node, bun, platform: 'any', arch: 'any', image: 'any' },
  });
  const code = execFileSync('git', ['ls-tree', rev, '--', ...own], {
    cwd,
    encoding: 'utf8',
  });
  const result = new Map();
  for (const [dir, { digest, dirs }] of digests) {
    if (never.has(dir)) continue;
    const hash = createHash('sha256')
      .update(JSON.stringify(['machine-type-check', rules, code, dir, digest]))
      .digest('hex');
    result.set(dir, { digest: 'v' + rules + '-' + hash, dirs });
  }
  return result;
}

module.exports = { machineDigests, pattern, rules };
