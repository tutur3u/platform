import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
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
