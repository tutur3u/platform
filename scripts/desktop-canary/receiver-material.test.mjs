import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkDevice, verifyDeviceInput } from './native/device.mjs';
import test from 'node:test';
import {
  OWNER_AGE,
  OWNER_POLICY,
  publicFeed,
  receiverEnabled,
} from '../../apps/desktop/app/src/main/private-update/owner.ts';
import { containsCredential } from '../desktop-deployment/audit-bundle.mjs';
import { digest } from './driver/release.mjs';
import {
  approvedMaterial,
  assertReceiver,
  embedReceiver,
  enabled,
} from './receiver-material.mjs';

function testInput() {
  const { publicKey } = generateKeyPairSync('ed25519');
  const approvalPem = publicKey.export({ type: 'spki', format: 'pem' });
  const header = Buffer.from('0000000b7373682d6564323535313900000020', 'hex');
  const hostKey =
    'ssh-ed25519 ' +
    Buffer.concat([header, Buffer.alloc(32, 1)]).toString('base64');
  const data = { repository: 'example/owner', hostKey, approvalPem };
  const policy = Buffer.from(JSON.stringify(data));
  const program = Buffer.alloc(32);
  program.writeUInt32LE(0xfeedfacf);
  program.writeUInt32LE(0x0100000c, 4);
  program.writeUInt32LE(2, 12);
  return { policy, program, data };
}

test('both reviewed pins are required and the compiled values must match', () => {
  assert.equal(receiverEnabled(null, null), false);
  const valid = 'a'.repeat(64);
  assert.throws(() => receiverEnabled(valid, null));
  assert.throws(() => receiverEnabled(null, valid));
  assert.throws(() => receiverEnabled(valid, valid));
  assert.throws(() => receiverEnabled('', valid));
  const compiled = [
    'export const OWNER_POLICY = ' + JSON.stringify(OWNER_POLICY) + ';',
    'export const OWNER_AGE = ' + JSON.stringify(OWNER_AGE) + ';',
  ].join('\n');
  assertReceiver(null, 'build', compiled);
  assert.throws(() => assertReceiver(null, 'build', ''));
  if (!enabled) {
    embedReceiver(null, null, undefined);
    embedReceiver(null, null, '');
    assert.throws(() => embedReceiver(null, null, '{}'));
  }
});

test('the exact owner configuration and native executable form one input', () => {
  const { policy, program, data } = testInput();
  const policyPin = digest(policy);
  const agePin = digest(program);
  approvedMaterial(policy, program, policyPin, agePin);
  assert.deepEqual(publicFeed(policy, policyPin), data);
  assert.throws(() => approvedMaterial(policy, program, agePin, policyPin));
  const changed = Buffer.from(program);
  changed[31] = 1;
  assert.throws(() => approvedMaterial(policy, changed, policyPin, agePin));
  changed.writeUInt32LE(0x01000007, 4);
  assert.throws(() =>
    approvedMaterial(policy, changed, policyPin, digest(changed))
  );
  for (const wrong of [
    { ...data, repository: 'example/owner;invalid' },
    { ...data, hostKey: 'ssh-ed25519 ' + 'a'.repeat(68) },
    { ...data, approvalPem: data.approvalPem.trim() },
    { ...data, token: 'unexpected' },
  ]) {
    const bytes = Buffer.from(JSON.stringify(wrong));
    assert.throws(() => publicFeed(bytes, digest(bytes)));
  }
  const other = Buffer.from(JSON.stringify({ ...data, repository: 'a/b' }));
  assert.throws(() => publicFeed(other, policyPin));
});

test('the SSH decoder passes the unmodified bundle credential audit', () => {
  const source = readFileSync(
    new URL(
      '../../apps/desktop/app/src/main/private-update/github.ts',
      import.meta.url
    ),
    'utf8'
  );
  assert.equal(containsCredential(source), false);
});

test('the signed receiver must use the exact inspected addon', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'receiver-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const path = join(dir, 'device.node');
  const pin = digest('inspected');
  writeFileSync(path, 'inspected', { mode: 0o700 });
  verifyDeviceInput(path, pin);
  for (const wrong of [undefined, '', pin.toUpperCase(), digest('another')])
    assert.throws(() => verifyDeviceInput(path, wrong));
  writeFileSync(path, 'changed');
  assert.throws(() => verifyDeviceInput(path, pin));
  writeFileSync(path, 'inspected');
  chmodSync(path, 0o777);
  assert.throws(() => verifyDeviceInput(path, pin));
  chmodSync(path, 0o700);
  linkSync(path, join(dir, 'second'));
  assert.throws(() => verifyDeviceInput(path, pin));
});

test('device library accepts only system paths and Node-API host bindings', () => {
  const { program } = testInput();
  program.writeUInt32LE(6, 12);
  program.writeUInt32LE(3, 16);
  const commands = `Load command 0
          cmd LC_ID_DYLIB
         name @rpath/device.node (offset 24)
Load command 1
          cmd LC_LOAD_DYLIB
         name /usr/lib/libSystem.B.dylib (offset 24)
Load command 2
          cmd LC_RPATH
         path /usr/lib/swift (offset 12)
`;
  const symbols =
    '_napi_register_module_v1\n_node_api_module_get_api_version_v1\n';
  const dynamic =
    '  (undefined) external _napi_get_cb_info (dynamically looked up)\n';
  checkDevice(program, commands, symbols, dynamic);
  for (const modified of [
    commands.replace('/usr/lib/swift', '/tmp'),
    commands.replace('/usr/lib/', '@loader_path/'),
    commands.replace('/usr/lib/', '/usr/lib/../../tmp/'),
    commands.replace('LC_LOAD_DYLIB', 'LC_REEXPORT_DYLIB'),
    commands.replace('device.node', 'other.node'),
    commands.split('Load command 2')[0],
  ])
    assert.throws(() => checkDevice(program, modified, symbols, dynamic));
  assert.throws(() => checkDevice(program, commands, '', dynamic));
  assert.throws(() =>
    checkDevice(
      program,
      commands,
      symbols,
      dynamic.replace('_napi_', '_other_')
    )
  );
  for (const [offset, wrong] of [
    [0, 0],
    [4, 0x01000007],
    [12, 2],
  ]) {
    const bytes = Buffer.from(program);
    bytes.writeUInt32LE(wrong, offset);
    assert.throws(() => checkDevice(bytes, commands, symbols, dynamic));
  }
});
