import assert from 'node:assert/strict';
import { engine } from '../../desktop-stable/engine-pin.mjs';

const versions = new Map([
  ['darwin-arm64', '0.7.0'],
  ['darwin-x64', '0.7.3'],
  ['windows-x64', '0.7.3'],
  ['linux-x64', '0.7.3'],
]);

export const versionOf = (target) => versions.get(target);

export function requireIdentity(target, version, hash, approved) {
  assert.ok(versions.has(target));
  assert.equal(version, versions.get(target), 'Wrong service version');
  assert.match(approved, /^[a-f0-9]{64}$/u);
  if (target === 'darwin-arm64') assert.equal(approved, engine.sha256);
  assert.equal(hash, approved, 'Wrong service checksum');
}
