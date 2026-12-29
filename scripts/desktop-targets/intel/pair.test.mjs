import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPair, inspectNative } from './pair.mjs';

test('require both versions of the same app and original engine', () => {
  const expected = { id: 'example.test', engine: 'a'.repeat(64) };
  const pair = ['1', '2'].map((build) => ({
    ...expected,
    version: '0.0.' + build,
    build,
    desktopBuild: build,
  }));
  checkPair(pair, expected);
  assert.throws(() => checkPair(pair.slice(1), expected), /two packages/);
  for (const field of ['id', 'version', 'build', 'desktopBuild', 'engine']) {
    const changed = { ...pair[1], [field]: 'other' };
    assert.throws(
      () => checkPair([pair[0], changed], expected),
      /Unexpected package/
    );
  }
});

test('each executable must be native Intel, including the updater', () => {
  const paths = [];
  inspectNative('Contents', 'Example', (path) => {
    paths.push(path);
    return 'x86_64';
  });
  assert.equal(new Set(paths).size, 15);
  assert.ok(paths.some((path) => path.endsWith('/ShipIt')));
  for (const wrong of paths)
    for (const arch of ['arm64', 'x86_64 arm64', ''])
      assert.throws(
        () =>
          inspectNative('Contents', 'Example', (path) =>
            path === wrong ? arch : 'x86_64'
          ),
        /Expected x86_64/
      );
});
