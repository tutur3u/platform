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
import { pathToFileURL } from 'node:url';
import { stableInput } from '../desktop-nightly/stable-input.mjs';
import { engine } from './ci-pin.mjs';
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

test('distribution identities stay separate when building the private app', async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'desktop-channels-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const folder = join(temp, 'copy');
  prepare(folder);
  const staged = join(folder, 'apps/desktop/app');
  const stable = dirname(stableInput('package.json'));
  // Only the build of Tuturuuu (Dev) may open the planner without a signature.
  function withoutDev(main, files) {
    assert.ok(main.includes("from './no-dev.ts'"));
    assert.ok(!/['"]\.\/dev\//u.test(main));
    assert.ok(files.includes('!dist/main/dev/**'));
    assert.ok(!files.includes('!dist/main/no-dev.js'));
  }
  async function check(root, channel, id, product, data, switched, feed) {
    const url = pathToFileURL(join(root, 'src/main/config.ts'));
    // Nightly and Canary occupy the same staging path at different times.
    url.searchParams.set('channel', channel);
    const config = await import(url.href);
    const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
    const builder = read('packaging/electron-builder.json');
    if (channel !== 'stable') {
      const main = readFileSync(join(root, 'src/main/main.ts'), 'utf8');
      const canary = channel === 'canary';
      withoutDev(main, builder.files);
      assert.equal(main.includes("from './private-update/start.ts'"), canary);
      assert.equal(main.includes("from './no-private-update.ts'"), !canary);
      assert.equal(
        builder.files.includes('!dist/main/private-update/**'),
        !canary
      );
      assert.equal(
        builder.files.includes('!dist/main/no-private-update.js'),
        canary
      );
      assert.equal(main.includes("from './val/account.ts'"), canary);
      assert.equal(main.includes("from './no-val.ts'"), !canary);
      assert.equal(builder.files.includes('!dist/main/val/**'), !canary);
      assert.equal(
        builder.files.includes('!dist/preload/val-key.cjs'),
        !canary
      );
      assert.equal(builder.files.includes('!dist/main/no-val.js'), canary);
    }
    assert.equal(config.PRODUCT_NAME, product);
    assert.equal(builder.productName, product);
    const pkg =
      channel === 'stable' ? stableInput('package.json') : 'package.json';
    assert.equal(
      JSON.parse(readFileSync(resolve(root, pkg), 'utf8')).productName,
      product
    );
    assert.equal(config.BUNDLE_ID, id);
    assert.equal(builder.appId, id);
    assert.equal(config.PROTOCOL_SCHEME, id);
    assert.deepEqual(
      builder.protocols.flatMap((p) => p.schemes),
      [id]
    );
    assert.equal(config.dataName(true, true), data);
    assert.equal(config.dataName(true, false), switched);
    assert.notEqual(config.dataName(false, true), data);
    assert.equal(config.UPDATE_FEED_URL, feed);
    assert.equal(config.BROWSER_SIGN_IN_READY, false);
  }
  await check(
    stable,
    'stable',
    'com.tuturuuu.desktop',
    'Tuturuuu',
    'Tuturuuu Desktop',
    'Tuturuuu Desktop Test',
    'https://tuturuuu.com/desktop/download/latest/releases.json'
  );
  await check(
    staged,
    'nightly',
    'com.tuturuuu.desktop.nightly',
    'Tuturuuu (Nightly)',
    'Tuturuuu Nightly',
    'Tuturuuu Desktop Test',
    'https://github.com/tutur3u/platform/releases/download/desktop-preview-latest/releases.json'
  );
  const { changesFor, makeCanary } = await import(
    pathToFileURL(join(folder, 'scripts/desktop-canary/make.mjs')).href
  );
  // Trial has a separate navigation guard that deliberately blocks full staging.
  // Check the actual import and archive substitutions before that guard runs.
  const trial = changesFor('com.tuturuuu.desktop.canary.trial');
  const preview = (file) =>
    trial['apps/desktop/app/' + file].reduce(
      (text, [from, to]) => text.replace(from, () => to),
      readFileSync(join(staged, file), 'utf8')
    );
  const trialMain = preview('src/main/main.ts');
  const trialFiles = JSON.parse(
    preview('packaging/electron-builder.json')
  ).files;
  withoutDev(trialMain, trialFiles);
  assert.ok(trialMain.includes("from './no-val.ts'"));
  assert.ok(!trialMain.includes("from './val/account.ts'"));
  assert.ok(trialFiles.includes('!dist/main/val/**'));
  assert.ok(trialFiles.includes('!dist/preload/val-key.cjs'));
  assert.ok(!trialFiles.includes('!dist/main/no-val.js'));
  await makeCanary({
    ...engine,
    id: 'com.tuturuuu.desktop.canary',
    certificate: 'developer-id',
    folder,
    engine: null,
    source: 'a'.repeat(40),
  });
  await check(
    staged,
    'canary',
    'com.tuturuuu.desktop.canary',
    'Tuturuuu (Canary)',
    'Tuturuuu Canary',
    'Tuturuuu Canary Test',
    null
  );
});
