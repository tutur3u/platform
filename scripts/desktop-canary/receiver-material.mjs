import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  OWNER_AGE,
  OWNER_POLICY,
  publicFeed,
  receiverEnabled,
} from '../../apps/desktop/app/src/main/private-update/owner.ts';
import { digest, readPlain } from './driver/release.mjs';
import { buildDevice, DEVICE, inspectDevice } from './native/device.mjs';

export const enabled = receiverEnabled(OWNER_POLICY, OWNER_AGE);
export const AGE = 'Contents/Resources/updates/age';
const POLICY = 'Contents/Resources/updates/owner.json';
export const AGE_ID = 'com.tuturuuu.desktop.canary.age';
export const AGE_ENTITLEMENTS = join(import.meta.dirname, 'receiver-age.plist');

const checkExecutable = (bytes) => {
  assert.ok(bytes.length >= 32 && bytes.length <= 32 * 1024 * 1024);
  assert.equal(bytes.readUInt32LE(0), 0xfeedfacf);
  assert.equal(bytes.readUInt32LE(4), 0x0100000c);
  assert.equal(bytes.readUInt32LE(12), 2);
};

export function approvedMaterial(policy, program, policyPin, agePin) {
  assert.ok(receiverEnabled(policyPin, agePin));
  publicFeed(policy, policyPin);
  checkExecutable(program);
  assert.equal(digest(program), agePin);
}

// No receiver files from the unsigned upload. Only the protected inspect
// step may add the protected addon, pinned program and public configuration.
export function embedReceiver(app, program, input) {
  if (!enabled) {
    assert.ok(input === undefined || input === '');
    return;
  }
  assert.ok(typeof input === 'string' && input.length > 0);
  const config = Buffer.from(input);
  const age = readPlain(program, { oneName: true });
  approvedMaterial(config, age, OWNER_POLICY, OWNER_AGE);
  const device = buildDevice();
  const resources = join(app, 'Contents/Resources');
  assert.ok(lstatSync(resources).isDirectory());
  mkdirSync(join(resources, 'updates'), { mode: 0o755 });
  writeFileSync(join(app, POLICY), config, { flag: 'wx', mode: 0o644 });
  writeFileSync(join(app, AGE), age, { flag: 'wx', mode: 0o755 });
  writeFileSync(join(app, DEVICE), device, { flag: 'wx', mode: 0o755 });
  return digest(device);
}

export function assertReceiver(app, phase, compiled) {
  for (const [name, pin] of [
    ['OWNER_POLICY', OWNER_POLICY],
    ['OWNER_AGE', OWNER_AGE],
  ]) {
    const expected = pin ? '[\'"]' + pin + '[\'"]' : 'null';
    assert.match(
      compiled,
      new RegExp('^export const ' + name + ' = ' + expected + ';$', 'mu')
    );
  }
  if (!enabled || phase === 'build') return;
  inspectDevice(join(app, DEVICE));
  const path = join(app, AGE);
  const mode = lstatSync(path).mode;
  assert.ok(mode & 0o100 && !(mode & 0o6022));
  const program = readPlain(path, { oneName: true });
  const policy = readPlain(join(app, POLICY), { oneName: true });
  if (phase === 'unsigned') {
    approvedMaterial(policy, program, OWNER_POLICY, OWNER_AGE);
    return;
  }
  // The Mach-O signature changes the file hash. ci-audit verifies its own
  // designated requirement, team, hardened runtime and empty grants here.
  assert.equal(phase, 'signed');
  publicFeed(policy, OWNER_POLICY);
  checkExecutable(program);
}
