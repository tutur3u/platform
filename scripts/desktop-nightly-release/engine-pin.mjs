import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { engine as stable } from '../desktop-stable/engine-pin.mjs';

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
  assert.equal(policy.engine.lumenFormat, '23');
  assert.equal(policy.enabled, true, 'Nightly is off');
  return policy;
}

/**
 * What the engine says about itself. The app compares this with its answer and
 * opens no chat with another one. It stands once, in Stable's pin, and only
 * counts for exactly that program.
 */
export function versionOfEngine(pin = engine, known = stable) {
  for (const key of ['commit', 'sha256', 'size'])
    assert.equal(pin[key], known[key], 'The version of this engine is unknown');
  assert.match(known.name, /^\d+\.\d+\.\d+$/u);
  return known.name;
}
