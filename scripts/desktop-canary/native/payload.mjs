import assert from 'node:assert/strict';
import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { readFileSnapshotSync } from '../../safe-fs.js';
import { digest } from '../driver/release.mjs';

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

function checkParents(file) {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const stat = lstatSync(dir);
    assert.ok(stat.isDirectory() && [0, process.getuid()].includes(stat.uid));
    assert.ok(!(stat.mode & 0o022) || (stat.uid === 0 && stat.mode & 0o1000));
    if (dir === dirname(dir)) return;
  }
}

function snapshot(file) {
  checkParents(file);
  const { stat, data } = readFileSnapshotSync(file, {
    maxBytes: 32 * 1024 * 1024,
  });
  assert.ok(stat.nlink === 1 && stat.uid === process.getuid());
  assert.ok(
    stat.size === data.length && stat.mode & 0o100 && !(stat.mode & 0o6022)
  );
  return {
    data,
    hash: digest(data),
    identity: [stat.dev, stat.ino, stat.ctimeMs, stat.mode],
  };
}

function unchanged(file, prior) {
  const current = snapshot(file);
  assert.equal(current.hash, prior.hash);
  assert.deepEqual(current.identity, prior.identity);
}

// Both programs are copied from pinned buffers into a private sibling of the
// app. The recursive signer must skip their whole resource directory.
export function bindPrograms(app, programs) {
  assert.equal(app, resolve(app));
  const directory = join(app, 'Contents/Resources/updates');
  const inputs = programs.map(([name, kind, pin]) => {
    const file = join(app, name);
    assert.equal(dirname(file), directory);
    const original = snapshot(file);
    assert.equal(original.hash, pin);
    return {
      name,
      file,
      kind,
      original,
      payload: payloadDigest(original.data, kind),
    };
  });
  const beforeSigning = () => {
    for (const input of inputs) unchanged(input.file, input.original);
  };
  let completed;
  return {
    directory,
    beforeSigning,
    signIsolated(sign) {
      assert.ok(!completed);
      beforeSigning();
      const dir = mkdtempSync(join(dirname(app), '.receiver-'));
      const staged = inputs.map((input) => ({
        ...input,
        path: join(dir, basename(input.name)),
      }));
      try {
        const privateDir = lstatSync(dir);
        assert.equal(privateDir.uid, process.getuid());
        assert.equal(privateDir.mode & 0o7777, 0o700);
        for (const entry of staged) {
          writeFileSync(entry.path, entry.original.data, {
            flag: 'wx',
            mode: 0o700,
          });
          chmodSync(entry.path, 0o755);
          entry.copy = snapshot(entry.path);
          assert.equal(entry.copy.hash, entry.original.hash);
        }
        for (const entry of staged) {
          beforeSigning();
          unchanged(entry.path, entry.copy);
          sign(entry.name, entry.path);
          entry.signed = snapshot(entry.path);
          assert.equal(entry.signed.identity[3] & 0o7777, 0o755);
          assert.notEqual(entry.signed.hash, entry.original.hash);
          assert.equal(
            payloadDigest(entry.signed.data, entry.kind),
            entry.payload
          );
        }
        beforeSigning();
        for (const entry of staged) {
          unchanged(entry.file, entry.original);
          unchanged(entry.path, entry.signed);
          renameSync(entry.path, entry.file);
          entry.installed = snapshot(entry.file);
          assert.equal(entry.installed.hash, entry.signed.hash);
        }
        completed = staged.map(({ file, name, installed }) => ({
          file,
          name,
          installed,
        }));
      } finally {
        for (const entry of staged) rmSync(entry.path, { force: true });
        rmdirSync(dir);
      }
    },
    afterSigning() {
      assert.ok(completed);
      for (const entry of completed) unchanged(entry.file, entry.installed);
      return (read) => {
        for (const { name, installed } of completed)
          assert.equal(digest(read(name)), installed.hash);
      };
    },
  };
}
