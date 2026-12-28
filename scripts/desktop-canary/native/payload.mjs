import assert from 'node:assert/strict';
import { join } from 'node:path';
import { digest } from '../driver/release.mjs';
import { readProgram, verifyDeviceInput } from './device.mjs';

// Both arm64 linkers emit a signature. Require its boundary to stay fixed.
// codesign replaces the trailing SuperBlob and updates only its length and
// the associated __LINKEDIT sizes. Never infer a boundary from a byte search.
export function payloadDigest(bytes, kind) {
  assert.ok(bytes.length >= 32 && bytes.length <= 32 * 1024 * 1024);
  assert.equal(bytes.readUInt32LE(0), 0xfeedfacf);
  assert.equal(bytes.readUInt32LE(4), 0x0100000c);
  assert.ok(kind === 2 || kind === 6);
  assert.equal(bytes.readUInt32LE(12), kind);
  const count = bytes.readUInt32LE(16);
  const end = 32 + bytes.readUInt32LE(20);
  assert.ok(count > 0 && count <= 4096 && end <= bytes.length);
  let offset = 32;
  let segment;
  let signature;
  for (let i = 0; i < count; i++) {
    assert.ok(offset + 8 <= end);
    const cmd = bytes.readUInt32LE(offset);
    const size = bytes.readUInt32LE(offset + 4);
    assert.ok(size >= 8 && size % 8 === 0 && offset + size <= end);
    if (cmd === 0x19) {
      assert.ok(size >= 72);
      assert.equal(size, 72 + 80 * bytes.readUInt32LE(offset + 64));
      const name = bytes.toString('latin1', offset + 8, offset + 24);
      if (name === '__LINKEDIT\0\0\0\0\0\0') {
        assert.equal(segment, undefined);
        assert.equal(size, 72);
        assert.equal(bytes.readUInt32LE(offset + 60), 1);
        segment = offset;
      }
    } else if (cmd === 0x1d) {
      assert.equal(signature, undefined);
      assert.equal(size, 16);
      signature = offset;
    }
    offset += size;
  }
  assert.equal(offset, end);
  assert.ok(segment && signature);
  const start = bytes.readUInt32LE(signature + 8);
  const length = bytes.readUInt32LE(signature + 12);
  assert.ok(start >= end && start % 16 === 0 && length >= 20);
  assert.equal(start + length, bytes.length);
  const file = Number(bytes.readBigUInt64LE(segment + 40));
  const size = Number(bytes.readBigUInt64LE(segment + 48));
  const vm = Number(bytes.readBigUInt64LE(segment + 32));
  assert.ok(file >= end && file <= start && file + size === bytes.length);
  assert.ok(
    [1, 4096, 16384].some((page) => vm === Math.ceil(size / page) * page)
  );

  assert.equal(bytes.readUInt32BE(start), 0xfade0cc0);
  const used = bytes.readUInt32BE(start + 4);
  const slots = bytes.readUInt32BE(start + 8);
  assert.ok(slots > 0 && 12 + 8 * slots <= used && used <= length);
  assert.ok(bytes.subarray(start + used).every((byte) => byte === 0));
  let primary = false;
  for (let i = 0; i < slots; i++) {
    const entry = start + 12 + 8 * i;
    const at = bytes.readUInt32BE(entry + 4);
    assert.ok(at >= 12 + 8 * slots && at + 8 <= used);
    const blob = bytes.readUInt32BE(start + at + 4);
    assert.ok(blob >= 8 && at + blob <= used);
    if (bytes.readUInt32BE(entry) !== 0) continue;
    assert.ok(!primary && blob >= 36);
    assert.equal(bytes.readUInt32BE(start + at), 0xfade0c02);
    assert.equal(bytes.readUInt32BE(start + at + 32), start);
    primary = true;
  }
  assert.ok(primary);
  const normalized = Buffer.from(bytes.subarray(0, start));
  normalized.fill(0, segment + 32, segment + 40);
  normalized.fill(0, segment + 48, segment + 56);
  normalized.fill(0, signature + 12, signature + 16);
  return digest(normalized);
}

// Derive the baseline from the same buffers that passed the independent
// pins. Once signed, preserve even the signature bytes through distribution.
export function bindPrograms(app, programs) {
  const inputs = programs.map(([name, kind, pin]) => {
    const bytes = verifyDeviceInput(join(app, name), pin);
    return { name, kind, pin, payload: payloadDigest(bytes, kind) };
  });
  return {
    beforeSigning() {
      for (const { name, pin } of inputs)
        verifyDeviceInput(join(app, name), pin);
    },
    afterSigning() {
      const signed = inputs.map(({ name, kind, payload }) => {
        const bytes = readProgram(join(app, name));
        assert.equal(payloadDigest(bytes, kind), payload);
        return { name, hash: digest(bytes) };
      });
      return (read) => {
        for (const { name, hash } of signed)
          assert.equal(digest(read(name)), hash);
      };
    },
  };
}
