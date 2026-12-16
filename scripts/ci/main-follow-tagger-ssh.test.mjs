import assert from 'node:assert/strict';
import {
  closeSync,
  fstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { withTempSshMaterial } from './main-follow-tagger-ssh.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SSH_SOURCE_PATH = join(HERE, 'main-follow-tagger-ssh.mjs');
const SSH_TEST_PATH = fileURLToPath(import.meta.url);
const SAMPLE_KEY = 'SAMPLE-THROWAWAY-KEY-MATERIAL-LINE-1\nLINE-2';
const EXPECTED_KEY_BYTES = Buffer.from(`${SAMPLE_KEY}\n`, 'utf8');

function readInodeBytes(fd, length) {
  const buf = Buffer.alloc(length);
  let total = 0;
  while (total < length) {
    const n = readSync(fd, buf, total, length - total, total);
    if (n === 0) break;
    total += n;
  }
  return buf.subarray(0, total);
}

function createSentinelFd(filePath, bytes) {
  const fd = openSync(filePath, 'wx+', 0o600);
  let written = 0;
  while (written < bytes.length) {
    const n = writeSync(fd, bytes, written, bytes.length - written, written);
    assert.ok(n > 0, 'Short write creating test sentinel');
    written += n;
  }
  return fd;
}

function assertModeViaFd(filePath, expectedMode) {
  const fd = openSync(filePath, 'r');
  try {
    assert.equal(fstatSync(fd).mode & 0o777, expectedMode);
  } finally {
    closeSync(fd);
  }
}

function assertMissingViaOpen(filePath) {
  let fd = null;
  try {
    assert.throws(
      () => {
        fd = openSync(filePath, 'r');
      },
      { code: 'ENOENT' }
    );
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

test('withTempSshMaterial creates 0600 key/known_hosts atomically and zeroes + removes key inode on success', () => {
  let dirSeen = null;
  let keyFileSeen = null;
  let verifyFd = null;
  try {
    const ret = withTempSshMaterial(
      SAMPLE_KEY,
      ({ dir, keyFile, knownHostsFile }) => {
        dirSeen = dir;
        keyFileSeen = keyFile;
        assertModeViaFd(dir, 0o700);
        assertModeViaFd(knownHostsFile, 0o600);
        verifyFd = openSync(keyFile, 'r');
        assert.equal(fstatSync(verifyFd).mode & 0o777, 0o600);
        assert.deepEqual(
          readInodeBytes(verifyFd, EXPECTED_KEY_BYTES.length),
          EXPECTED_KEY_BYTES
        );
        return 'ok';
      }
    );
    assert.equal(ret, 'ok');
    assertMissingViaOpen(keyFileSeen);
    assertMissingViaOpen(dirSeen);
    // The exact same inode must have been overwritten with zeros via the kept fd.
    const after = readInodeBytes(verifyFd, EXPECTED_KEY_BYTES.length);
    assert.equal(after.length, EXPECTED_KEY_BYTES.length);
    assert.deepEqual(after, Buffer.alloc(EXPECTED_KEY_BYTES.length));
  } finally {
    if (verifyFd !== null) closeSync(verifyFd);
  }
});

test('withTempSshMaterial zeroes + removes key inode even when callback throws', () => {
  let dirSeen = null;
  let keyFileSeen = null;
  let verifyFd = null;
  try {
    assert.throws(
      () =>
        withTempSshMaterial(SAMPLE_KEY, ({ dir, keyFile }) => {
          dirSeen = dir;
          keyFileSeen = keyFile;
          verifyFd = openSync(keyFile, 'r');
          throw new Error('simulated ssh push failure');
        }),
      /simulated ssh push failure/u
    );
    assertMissingViaOpen(keyFileSeen);
    assertMissingViaOpen(dirSeen);
    const after = readInodeBytes(verifyFd, EXPECTED_KEY_BYTES.length);
    assert.equal(after.length, EXPECTED_KEY_BYTES.length);
    assert.deepEqual(after, Buffer.alloc(EXPECTED_KEY_BYTES.length));
  } finally {
    if (verifyFd !== null) closeSync(verifyFd);
  }
});

test('withTempSshMaterial refuses EEXIST on id_key and known_hosts without overwriting existing files', () => {
  // Case 1: pre-existing id_key -> throws EEXIST and preserves original inode bytes.
  const preKeyDir = mkdtempSync(join(tmpdir(), 'mf-ssh-eexist-key-'));
  const sentinel = Buffer.from('PREEXISTING_SENTINEL_KEY', 'utf8');
  const preKeyFile = join(preKeyDir, 'id_key');
  const sentinelFd = createSentinelFd(preKeyFile, sentinel);
  try {
    let err;
    try {
      withTempSshMaterial(
        SAMPLE_KEY,
        () => {
          throw new Error('callback must not run on EEXIST');
        },
        { mkdtemp: () => preKeyDir }
      );
    } catch (caught) {
      err = caught;
    }
    assert.ok(err, 'Expected EEXIST refusal on pre-existing id_key');
    assert.match(err.message, /SSH_TEMP_FILE_EXISTS/u);
    assert.equal(err.cause?.code, 'EEXIST');
    assert.deepEqual(readInodeBytes(sentinelFd, sentinel.length), sentinel);
  } finally {
    closeSync(sentinelFd);
    rmSync(preKeyDir, { recursive: true, force: true });
  }

  // Case 2: pre-existing known_hosts -> throws EEXIST and still zeroes/removes id_key.
  const preKhDir = mkdtempSync(join(tmpdir(), 'mf-ssh-eexist-kh-'));
  const preKhFile = join(preKhDir, 'known_hosts');
  const khSentinel = Buffer.from('PREEXISTING_KNOWN_HOSTS', 'utf8');
  const khFd = createSentinelFd(preKhFile, khSentinel);
  try {
    let err;
    try {
      withTempSshMaterial(
        SAMPLE_KEY,
        () => {
          throw new Error('callback must not run on EEXIST');
        },
        { mkdtemp: () => preKhDir }
      );
    } catch (caught) {
      err = caught;
    }
    assert.ok(err, 'Expected EEXIST refusal on pre-existing known_hosts');
    assert.match(err.message, /SSH_TEMP_FILE_EXISTS/u);
    assert.equal(err.cause?.code, 'EEXIST');
    assert.deepEqual(readInodeBytes(khFd, khSentinel.length), khSentinel);
    assertMissingViaOpen(join(preKhDir, 'id_key'));
  } finally {
    closeSync(khFd);
    rmSync(preKhDir, { recursive: true, force: true });
  }
});

test('main-follow-tagger-ssh source and test avoid path-based check-then-use fs calls', () => {
  const disallowedCall =
    /\b(?:statSync|lstatSync|existsSync|accessSync|writeFileSync|chmodSync)\s*\(/u;
  const src = readFileSync(SSH_SOURCE_PATH, 'utf8');
  const testSrc = readFileSync(SSH_TEST_PATH, 'utf8');
  assert.doesNotMatch(src, disallowedCall);
  assert.doesNotMatch(testSrc, disallowedCall);
  assert.match(src, /\bopenSync\s*\([^)]*['"]wx['"]/u);
  assert.match(src, /\bwriteSync\b/u);
  assert.match(src, /\bfsyncSync\b/u);
  assert.match(src, /\bcloseSync\b/u);
});
