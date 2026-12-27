import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepare } from './prepare.mjs';

test('stage the Canary template once without replacing an existing app', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'canary-source-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, 'copy');
  prepare(folder);
  const read = (path) => readFileSync(join(folder, path), 'utf8');
  assert.equal(
    JSON.parse(read('apps/desktop/app/packaging/electron-builder.json')).appId,
    'com.tuturuuu.desktop.nightly'
  );
  for (const path of [
    'apps/desktop/app/pages/bun.lock',
    'scripts/desktop-canary/make.mjs',
    'scripts/desktop-canary/ci.mjs',
    'scripts/desktop-canary/ci-pin.mjs',
    'scripts/desktop-nightly/app-info.mjs',
    'scripts/desktop-deployment/macos-bundle.mjs',
    'scripts/safe-fs.js',
  ]) assert.ok(read(path).length, path);
  assert.throws(() => prepare(folder), { code: 'EEXIST' });
  assert.throws(() => prepare(import.meta.dirname), /outside the checkout/);
});
