import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  OWNER_AGE,
  OWNER_POLICY,
  publicFeed,
  receiverEnabled,
} from '../../apps/desktop/app/src/main/private-update/owner.ts';
import { digest, readPlain } from './driver/release.mjs';
import {
  buildDevice,
  DEVICE,
  inspectDevice,
  readProgram,
} from './native/device.mjs';
import { bindPrograms } from './native/payload.mjs';
import { readInfo } from './verify/app-info.mjs';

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

export function bindReceiver(app, devicePin) {
  if (!enabled) return;
  // The private staging area protects against app-tree replacement. Only
  // an exclusive disposable runner may have access as the signing user.
  assert.equal(process.platform, 'darwin');
  assert.equal(process.arch, 'arm64');
  assert.ok(process.getuid() && process.geteuid() === process.getuid());
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.GITHUB_JOB, 'canary-sign');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.notEqual(process.env.RUNNER_DEBUG, '1');
  assert.equal(process.env.GITHUB_REPOSITORY, 'tutur3u/platform');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_REF_PROTECTED, 'true');
  assert.equal(process.env.CANARY_OWNER_RECEIVER, 'true');
  assert.notEqual(process.env.CANARY_SIGNED_TRIAL, 'true');
  return bindPrograms(app, [
    [DEVICE, 6, devicePin],
    [AGE, 2, OWNER_AGE],
  ]);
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

const deviceKey = 'TuturuuuDeviceSHA256';
const ageKey = 'TuturuuuAgeCDHash';
const options = {
  env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
  encoding: 'utf8',
  stdio: 'pipe',
  timeout: 20_000,
};

export function ageCodeHash(details) {
  const matches = [...details.matchAll(/^CDHash=([0-9a-f]{40})$/gmu)];
  assert.equal(matches.length, 1);
  return matches[0][1];
}

function receiverPins(app) {
  const result = spawnSync(
    '/usr/bin/codesign',
    ['-d', '--verbose=4', join(app, AGE)],
    options
  );
  assert.equal(result.status, 0);
  return {
    [deviceKey]: digest(readProgram(join(app, DEVICE))),
    [ageKey]: ageCodeHash(result.stderr),
  };
}

export function assertReceiverPins(info, pins) {
  for (const key of [deviceKey, ageKey]) {
    if (!pins) assert.ok(!Object.hasOwn(info, key));
    else {
      assert.equal(typeof pins[key], 'string');
      assert.equal(info[key], pins[key]);
    }
  }
}

export function verifyReceiverPins(app, info, signed) {
  assertReceiverPins(info, enabled && signed ? receiverPins(app) : null);
}

export function sealReceiverPins(app) {
  assert.ok(enabled);
  assertReceiverPins(readInfo(app), null);
  const pins = receiverPins(app);
  for (const [key, value] of Object.entries(pins)) {
    execFileSync(
      '/usr/bin/plutil',
      ['-insert', key, '-string', value, join(app, 'Contents/Info.plist')],
      options
    );
  }
  assertReceiverPins(readInfo(app), pins);
}
