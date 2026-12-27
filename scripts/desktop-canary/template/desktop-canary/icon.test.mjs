import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('the pinned icon uses plain Neon at every Dock resolution', () => {
  const packed = readFileSync(join(import.meta.dirname, 'icon.icns'));
  const neon = readFileSync(
    join(
      import.meta.dirname,
      '../../apps/desktop/app/assets/app-icons/plain/neon.png'
    )
  );
  // The running artwork has a 50 px Dock inset per side. macOS adds
  // its own inset to the closed app. Pack only the central 412 px tile.
  assert.equal(
    digest(neon),
    '6b9d8dd96d02f98dd931b916a9273309912dd77b760b649cfe3616a604368906'
  );
  assert.equal(
    digest(packed),
    'a0b240c3402dd8f336092c67878962a7f3f159f84546d33fd485b45f52407391'
  );
  assert.equal(packed.toString('latin1', 0, 4), 'icns');
  assert.equal(packed.readUInt32BE(4), packed.length);
  const sizes = new Map(
    Object.entries({
      icp4: 16,
      icp5: 32,
      icp6: 64,
      ic07: 128,
      ic08: 256,
      ic09: 512,
      ic10: 1024,
      ic11: 32,
      ic12: 64,
      ic13: 256,
      ic14: 512,
    })
  );
  for (let at = 8; at < packed.length;) {
    const kind = packed.toString('latin1', at, at + 4);
    const bytes = packed.readUInt32BE(at + 4);
    assert.ok(bytes >= 32 && at + bytes <= packed.length);
    const picture = packed.subarray(at + 8, at + bytes);
    const expected = sizes.get(kind);
    assert.ok(sizes.delete(kind), kind);
    assert.equal(picture.toString('ascii', 1, 4), 'PNG');
    assert.equal(picture.readUInt32BE(16), expected);
    assert.equal(picture.readUInt32BE(20), expected);
    at += bytes;
  }
  assert.equal(sizes.size, 0);
});
