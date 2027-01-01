import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export const policyText = readFileSync(
  new URL('./policy.json', import.meta.url),
  'utf8'
);
export const { engine, encryptedEngine } = JSON.parse(policyText);

export function requirePolicy(text = policyText) {
  const policy = JSON.parse(text);
  for (const file of [policy.engine, policy.encryptedEngine]) {
    assert.ok(
      file && Number.isSafeInteger(file.size) && file.size > 0,
      'Missing engine pin'
    );
    assert.match(file.sha256, /^[a-f0-9]{64}$/u);
  }
  assert.equal(policy.engine.target, 'darwin-arm64');
  assert.match(policy.engine.commit, /^[a-f0-9]{40}$/u);
  versionOfEngine(policy.engine);
  assert.equal(policy.engine.lumenFormat, '23');
  assert.equal(policy.enabled, true, 'Nightly is off');
  return policy;
}

/**
 * The version in the engine's package at the pinned commit. The running engine
 * doesn't name it: the app goes by its contract and format, and the signing job by
 * its checksum.
 */
export function versionOfEngine({ version } = engine) {
  assert.match(version ?? '', /^\d+\.\d+\.\d+$/u);
  return version;
}
