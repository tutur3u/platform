import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Include whole directories when the packaging scripts enumerate them.
// Source files are read from the immutable app commit, tools from the reviewed head.
export const inputs = [
  '.github/workflows/desktop-native-beta.yaml',
  'scripts/desktop-targets/beta',
  'scripts/desktop-targets/store',
  'scripts/desktop-targets/source.mjs',
  'scripts/desktop-targets/linux/beta',
  'scripts/desktop-targets/linux/apparmor.profile',
  'scripts/desktop-targets/linux/policy.sh',
  'scripts/lumen-release/runtimes.json',
  'scripts/desktop-canary/return.agepub',
  'scripts/desktop-canary/prepare.mjs',
  'scripts/desktop-canary/template/desktop-canary',
  'scripts/desktop-stable',
];

const sha = (file) =>
  createHash('sha256').update(readFileSync(file)).digest('hex');
function list(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .trim()
    .split('\n');
}
export function recordInputs(checkout) {
  const root = resolve(import.meta.dirname, '../../..');
  console.log('::group::Build scripts and workflow (Git object IDs)');
  for (const line of list(root, ['ls-tree', '-r', 'HEAD', '--', ...inputs]))
    console.log(line);
  console.log('::endgroup::');
  console.log('::group::Pinned sources (Git object IDs)');
  for (const line of list(checkout, [
    'ls-files',
    '-t',
    '--stage',
    '--',
    'apps/desktop/app',
    'apps/lumen/app',
    ':(glob)apps/*/src/app/**/page.*',
    'packages/worlds/src',
    'packages/utils/src/app-mounts.ts',
    'packages/ui/src/components/ui/custom/satellite-workspace-section.tsx',
  ])) {
    if (line.startsWith('H ')) console.log(line);
  }
  console.log('::endgroup::');
  assert.equal(process.versions.node.split('.')[0], '24');
  console.log('node', process.version, sha(process.execPath));
  for (const path of [
    'apps/lumen/app',
    'apps/desktop/app',
    'apps/desktop/app/pages',
  ]) {
    const lock = join(checkout, path, 'bun.lock');
    console.log('::group::' + path + '/bun.lock ' + sha(lock));
    // Include optional packages too. The lock determines the allowed archives.
    const packages = new Set();
    for (const line of readFileSync(lock, 'utf8').split('\n')) {
      const entry = line.match(
        /^\s*"[^"]+": \["([@a-zA-Z0-9._/+-]+@[a-zA-Z0-9.+-]+)", .*"(sha(?:256|384|512)-[a-zA-Z0-9+/=]+)"\],?$/u
      );
      if (entry) packages.add(entry[1] + ' ' + entry[2]);
    }
    assert.ok(packages.size > 0);
    for (const entry of [...packages].sort()) console.log(entry);
    console.log('::endgroup::');
  }
}
