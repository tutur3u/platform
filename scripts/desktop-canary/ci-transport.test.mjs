import assert from 'node:assert/strict';
import test from 'node:test';
import { engineUrl, recipient, verify } from './ci-transport.mjs';

test('engine requires a direct HTTPS endpoint without user information', () => {
  const url = 'https://example.invalid/object';
  assert.equal(engineUrl(url).href, url);
  for (const other of [
    undefined,
    'bad',
    url + '#fragment',
    'https://user@example.invalid/file',
    url.replace('https:', 'http:'),
  ])
    assert.throws(() => engineUrl(other), /Unapproved/u);
});

test('reject additional or non-native recipients', () => {
  const one = 'age1' + 'a'.repeat(58);
  assert.equal(recipient('# public\n' + one + '\n'), one);
  for (const value of [
    '',
    one + '\n' + one,
    'ssh-rsa example',
    'age-plugin-test',
  ])
    assert.throws(() => recipient(value), /one native/u);
});

test('both size and digest must match before unpacking', () => {
  const digest = 'a'.repeat(64);
  verify(123, digest, '123', digest);
  for (const [size, hash] of [
    ['124', digest],
    ['123', 'b'.repeat(64)],
    ['123', ''],
    ['', digest],
  ])
    assert.throws(() => verify(123, digest, size, hash), /Unexpected archive/u);
});

import { createHash } from 'node:crypto';
import { chmodSync, cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { nativeContract } from '../../apps/desktop/app/src/main/engine/contract.ts';
import { assertSignedEngine } from './ci-audit.mjs';
import { frameService, serviceBytes } from './shared-input.mjs';

test('both sides of the transfer require the reviewed service pair', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'desktop-service-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const program = Buffer.from('test engine\n');
  const pin = {
    commit: 'e'.repeat(40),
    size: program.length,
    sha256: createHash('sha256').update(program).digest('hex'),
    target: 'darwin-arm64',
    lumenFormat: '23',
  };
  const { lumenFormat, ...identity } = pin;
  const record = { ...identity, contract: nativeContract };
  const file = join(folder, 'lumen-darwin-arm64');
  writeFileSync(file, program);
  writeFileSync(file + '.json', JSON.stringify(record, null, 2) + '\n');
  rmSync(file);
  assert.throws(() => frameService(folder, pin), { code: 'ENOENT' });
  writeFileSync(file, Buffer.alloc(program.length));
  assert.throws(
    () => frameService(folder, pin),
    /Unexpected shared engine input/
  );
  writeFileSync(file, program);
  const frame = frameService(folder, pin);
  assert.deepEqual(serviceBytes(frame, pin), program);
  for (const patch of [
    { commit: 'c'.repeat(40) },
    { size: 3 },
    { target: 'linux-x64' },
    { sha256: '0'.repeat(64) },
    { lumenFormat: '24' },
  ]) {
    assert.throws(() => serviceBytes(frame, { ...pin, ...patch }));
  }
  for (const patch of [
    { contract: {} },
    { version: '1.0.0' },
    { target: 'darwin-x64' },
  ]) {
    writeFileSync(file + '.json', JSON.stringify({ ...record, ...patch }));
    assert.throws(() => frameService(folder, pin));
  }
  assert.throws(() => serviceBytes(program, pin));
  frame[frame.length - 1] ^= 1;
  assert.throws(() => serviceBytes(frame, pin));
});

test(
  'owner seal requires the signed engine digest, plist and extracted bytes to agree',
  { skip: process.platform === 'win32' },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'seal-engine-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'lumen');
    const bytes = Buffer.from('synthetic signed program');
    writeFileSync(file, bytes);
    chmodSync(file, 0o755);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const info = { TuturuuuEngineSHA256: digest };
    assertSignedEngine(file, info, digest);
    for (const wrong of [undefined, '', '0'.repeat(64)]) {
      assert.throws(() => assertSignedEngine(file, info, wrong));
      assert.throws(() =>
        assertSignedEngine(file, { TuturuuuEngineSHA256: wrong }, digest)
      );
    }
    writeFileSync(file, Buffer.alloc(bytes.length));
    assert.throws(() => assertSignedEngine(file, info, digest));
  }
);

test('other releases load the transfer from a checkout of the scripts alone', (t) => {
  const root = join(import.meta.dirname, '../..');
  const folder = mkdtempSync(join(tmpdir(), 'scripts-only-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  // What desktop-preview-release.yaml and desktop-dev-sign.yaml check out.
  for (const path of ['scripts', 'apps/desktop/app/packaging'])
    cpSync(join(root, path), join(folder, path), {
      recursive: true,
      filter: (from) => !from.includes('node_modules'),
    });
  for (const path of [
    'desktop-canary/ci-transport.mjs',
    'desktop-nightly-release/transport.mjs',
    'desktop-dev/transport.mjs',
  ]) {
    const { href } = pathToFileURL(join(folder, 'scripts', path));
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `await import(${JSON.stringify(href)})`,
      ],
      { cwd: folder, stdio: 'pipe' }
    );
  }
});
