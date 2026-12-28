import assert from 'node:assert/strict';
import {
  copyFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { verifyCua } from './cua.mjs';

const archive = 'cua-driver-rs-0.87.0-darwin-universal-binary.tar.gz';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cua-intake-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('requires the exact universal binary distribution', (t) => {
  const dir = fixture(t);
  writeFileSync(join(dir, archive.replace('-binary', '')), '');
  assert.throws(() => verifyCua(dir), { code: 'ENOENT' });
});

test('rejects directories and links before reading', (t) => {
  const dir = fixture(t);
  const path = join(dir, archive);
  const other = join(dir, 'other');
  writeFileSync(other, '');
  symlinkSync(other, path);
  assert.throws(() => verifyCua(dir), { code: 'ELOOP' });
  rmSync(path);
  linkSync(other, path);
  assert.throws(() => verifyCua(dir), /Expected a private file/);
  rmSync(path);
  mkdirSync(path);
  assert.throws(() => verifyCua(dir), /Expected a private file/);
});

test('rejects truncated and same-size substituted archives', (t) => {
  const dir = fixture(t);
  const path = join(dir, archive);
  writeFileSync(path, '');
  assert.throws(() => verifyCua(dir), /Unexpected size/);
  truncateSync(path, 38588745);
  assert.throws(() => verifyCua(dir), /Wrong SHA-256/);
});

const source = process.env.CUA_INTAKE_FIXTURE;
test(
  'accepts official bytes and checks both companion files',
  {
    skip: !source,
  },
  (t) => {
    const dir = fixture(t);
    const bundle = archive + '.sigstore.json';
    for (const name of [archive, bundle, 'cua-driver']) {
      copyFileSync(join(source, name), join(dir, name));
    }
    verifyCua(dir);
    for (const name of [bundle, 'cua-driver']) {
      const path = join(dir, name);
      const size = name === bundle ? 8741 : 50307360;
      truncateSync(path, 0);
      truncateSync(path, size);
      assert.throws(
        () => verifyCua(dir),
        (error) => error.message.startsWith('Wrong SHA-256 for ' + name)
      );
      copyFileSync(join(source, name), path);
    }
  }
);
