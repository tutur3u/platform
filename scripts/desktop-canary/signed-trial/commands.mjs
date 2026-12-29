import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const allowed = new Set([
  'list-keychains',
  'default-keychain',
  'create-keychain',
  'unlock-keychain',
  'delete-keychain',
  'import',
  'set-key-partition-list',
  'req',
  'pkcs12',
  'x509',
  '--verify',
  '--force',
  '--verbose',
  '-r-',
  '--extract-certificates',
  '--entitlements',
  '-convert',
]);

// Never interpolate command arguments, stderr or error messages into job logs.
export function command(stage, file, args, settings) {
  const tool = file.split('/').pop();
  let operation = args[0];
  if (tool === 'codesign' && operation === '-d')
    operation = args[1].split('=')[0];
  if (!allowed.has(operation)) throw new Error('Unknown trial command');
  const label = `${stage} ${tool} ${operation}`;
  const result = spawnSync(file, args, settings);
  const status = Number.isInteger(result.status)
    ? result.status
    : 'interrupted';
  console.log(label, status);
  if (result.error || status !== 0) throw new Error('Trial command failed');
  return result;
}

// Even with --keychain, codesign needs the disposable identity discoverable.
// Limit the search-list change to the signing call and verify both boundaries.
export function withSigner(path, original, { set, search, restore }, sign) {
  const list = [path, ...original];
  assert.deepEqual(search(), original);
  try {
    set(list);
    assert.deepEqual(search(), list);
    sign();
  } finally {
    restore();
    assert.deepEqual(search(), original);
  }
}

// Do not forward workflow settings or signing credentials to any child.
export function options(root, input) {
  return {
    cwd: root,
    env: {
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      LC_ALL: 'C',
      TMPDIR: root,
    },
    timeout: 90000,
    maxBuffer: 65536,
    stdio: ['pipe', 'pipe', 'pipe'],
    input,
  };
}
