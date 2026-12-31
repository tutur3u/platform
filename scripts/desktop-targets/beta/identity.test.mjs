import assert from 'node:assert/strict';
import test from 'node:test';
import { engine } from '../../desktop-stable/engine-pin.mjs';
import { requireIdentity } from './identity.mjs';

for (const target of [
  'darwin-arm64',
  'darwin-x64',
  'windows-x64',
  'linux-x64',
]) {
  test(
    target + ' requires the approved version and all 256 checksum bits',
    () => {
      const apple = target === 'darwin-arm64';
      const version = apple ? '0.7.0' : '0.7.3';
      const pinned = apple ? engine.sha256 : 'a'.repeat(64);
      const admit = (v, h) => requireIdentity(target, v, h, pinned);
      admit(version, pinned);
      for (const other of [
        '0.6.5',
        '0.7.0',
        '0.7.1',
        '0.7.2',
        '0.7.3',
        '0.7.4',
        version + '-x',
        null,
        undefined,
      ]) {
        if (other !== version) assert.throws(() => admit(other, pinned));
      }
      for (let i = 0; i < 256; i++) {
        const bytes = Buffer.from(pinned, 'hex');
        bytes[i >> 3] ^= 1 << (i % 8);
        assert.throws(() => admit(version, bytes.toString('hex')));
      }
      for (const wrong of ['', pinned.slice(1), null, pinned + '0'])
        assert.throws(() => admit(version, wrong));
    }
  );
}
