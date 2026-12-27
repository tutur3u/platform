import assert from 'node:assert/strict';
import {
  existsSync,
  globSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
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
  ])
    assert.ok(read(path).length, path);
  assertExternalInputs(folder);
  assert.throws(() => prepare(folder), { code: 'EEXIST' });
  assert.throws(() => prepare(import.meta.dirname), /outside the checkout/);
});

// Scan relative imports and file URLs in the staged tree, including dependencies
// of modules loaded from outside the desktop app.
function assertExternalInputs(folder) {
  const app = join(folder, 'apps/desktop/app');
  const sources = globSync('apps/desktop/app/**/*.{ts,tsx,mjs,cjs,js}', {
    cwd: folder,
  });
  const pending = new Set(sources.map((file) => join(folder, file)));
  const references =
    /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*|\bnew URL\(\s*)['"`](\.\.?\/[^'"`\s]+)['"`]/g;
  for (const file of pending) {
    for (const [, name] of readFileSync(file, 'utf8').matchAll(references)) {
      const path = resolve(dirname(file), name);
      if (path.startsWith(app + sep)) continue;
      const label = relative(folder, file) + ' -> ' + name;
      assert.ok(path.startsWith(folder + sep), label);
      const found = ['', '.ts', '.tsx', '.js', '/index.ts', '/index.tsx']
        .map((suffix) => path + suffix)
        .find((candidate) => existsSync(candidate));
      assert.ok(found, label);
      // The selector and mount tests read raw source without loading imports.
      if (
        !name.endsWith('/') &&
        !name.includes('packages/ui/') &&
        !name.endsWith('/app-mounts.ts')
      )
        pending.add(found);
    }
  }
  const pages = globSync('apps/*/src/app/**/page.*', { cwd: folder });
  assert.ok(
    pages.some(
      (name) => name.includes('/lettin/src/app/') && name.includes('/worlds/')
    ),
    'missing Lettin routes'
  );
}
