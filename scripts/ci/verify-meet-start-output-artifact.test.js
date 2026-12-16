const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const test = require('node:test');
const {
  checkMountedAssetMirror,
  checkServerStartupBudget,
  validateOutput,
} = require('./verify-meet-start-output');

function client(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'meet-client-assets-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

test('mounted assets mirror the hashed assets byte for byte', (t) => {
  const mirrored = {
    'assets/index-abc.js': 'export{}',
    'assets/nested/chunk-1.js': 'chunk',
    'meet/assets/index-abc.js': 'export{}',
    'meet/assets/nested/chunk-1.js': 'chunk',
  };
  assert.doesNotThrow(() => checkMountedAssetMirror(client(t, mirrored)));
  for (const [name, files, pattern] of [
    [
      'mirror missing',
      { 'assets/index-abc.js': 'export{}' },
      /mounted assets must exist/,
    ],
    [
      'mirror stale',
      { ...mirrored, 'meet/assets/index-abc.js': 'old' },
      /mounted asset differs: index-abc\.js/,
    ],
    [
      'mirror incomplete',
      { ...mirrored, 'assets/index-new.js': 'new' },
      /mounted assets must mirror/,
    ],
    [
      'mirror extra',
      { ...mirrored, 'meet/assets/stray.js': 'stray' },
      /mounted assets must mirror/,
    ],
    ['no hashed assets', { 'asset.js': 'x' }, /hashed assets must exist/],
  ])
    assert.throws(
      () => checkMountedAssetMirror(client(t, files)),
      pattern,
      name
    );
});

test('the emitted artifact is rejected without the mounted mirror', async (t) => {
  const { meetFixture, sourceSHA } = await import('./meet-native-fixture.mjs');
  const f = await meetFixture(t);
  assert.doesNotThrow(() => validateOutput(f.app, { sha: sourceSHA }));
  rmSync(join(f.app, 'dist/client/meet'), { recursive: true });
  await f.save();
  assert.throws(
    () => validateOutput(f.app, { sha: sourceSHA }),
    /mounted assets must exist/
  );
});

test('server bundle stays inside the startup budget without client-only modules', (t) => {
  const server = (files) => client(t, files);
  assert.doesNotThrow(() =>
    checkServerStartupBudget(
      server({
        'index.js': 'export{}',
        'assets/chunk-a.js': 'x',
        'a.js.map': '',
      })
    )
  );
  for (const [name, files, pattern] of [
    ['empty', { 'index.js.map': '' }, /server JavaScript must not be empty/],
    [
      'monaco worker',
      { 'index.js': 'x', 'assets/ts.worker-abc.js': 'x' },
      /client-only module in the server bundle: ts\.worker-abc\.js/,
    ],
    [
      'formula engine',
      { 'index.js': 'x', 'assets/formula-abc.js': 'x' },
      /client-only module/,
    ],
    [
      'office stage',
      { 'index.js': 'x', 'assets/meet-sheets-stage-abc.js': 'x' },
      /client-only module/,
    ],
    [
      'over budget',
      { 'index.js': Buffer.alloc(24 * 1024 * 1024 + 1) },
      /over the 25165824 byte startup budget/,
    ],
  ])
    assert.throws(() => checkServerStartupBudget(server(files)), pattern, name);
});

test('the emitted artifact is rejected with a client-only server chunk', async (t) => {
  const { meetFixture, sourceSHA } = await import('./meet-native-fixture.mjs');
  const f = await meetFixture(t);
  writeFileSync(join(f.app, 'dist/ssr/xlsx-abc.js'), 'x');
  await f.save();
  assert.throws(
    () => validateOutput(f.app, { sha: sourceSHA }),
    /client-only module in the server bundle: xlsx-abc\.js/
  );
});
