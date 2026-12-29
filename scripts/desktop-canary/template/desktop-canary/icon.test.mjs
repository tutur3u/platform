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
  // Both come from the same drawing, with the margin that macOS wants.
  assert.equal(
    digest(neon),
    '9c67bd642ac9f1797705fb3b6ae6c8370fd801777b5ce67fd223fbce2720adf5'
  );
  assert.equal(
    digest(packed),
    'f14395615cfc229402df5c6c8ce38f52334f158d2cb9c27e2edf1e7e15db8521'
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
