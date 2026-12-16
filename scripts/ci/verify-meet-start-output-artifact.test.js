const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const test = require('node:test');
const {
  checkMountedAssetMirror,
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
