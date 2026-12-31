const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const APP = 'apps/easy-learning-center-react-native';
const root = path.resolve(__dirname, '../..');

test('Apple build numbers reject unrecognized versions and include all previous builds', async () => {
  const { nextBuild } =
    await import('../../apps/easy-learning-center-react-native/distribution/asc-internal.mjs');
  assert.equal(nextBuild([]), '2');
  assert.equal(nextBuild(['2', '41', '7']), '42');
  assert.throws(() => nextBuild(['1.3']));
  assert.throws(() => nextBuild(['999999999']));
});

test('the signed bundle and copied IPA both require the Xcode internal-only boolean', () => {
  for (const name of ['verify-ipa.sh', 'upload-internal.sh']) {
    const contents = fs.readFileSync(
      path.join(root, APP, 'distribution', name),
      'utf8'
    );
    assert.match(
      contents,
      /plutil -extract TFInternalTestingOnly raw -expect bool -o -/u
    );
    assert.doesNotMatch(contents, /DTXcodeBuildDistribution/u);
  }
});

test('every check names its problem', () => {
  const folder = path.join(root, APP, 'distribution');
  for (const name of fs.readdirSync(folder)) {
    if (!name.endsWith('.sh')) continue;
    assert.doesNotMatch(
      fs.readFileSync(path.join(folder, name), 'utf8'),
      /^\s*(?:\[\[.*\]\]|\(\(.*\)\))\s*$/mu,
      name
    );
  }
});

test('internal delivery binds the complete approved tester set regardless of order', async () => {
  const { audienceBinding } =
    await import('../../apps/easy-learning-center-react-native/distribution/asc-internal.mjs');
  const { createHash } = require('node:crypto');
  const digest = (value) => createHash('sha256').update(value).digest('hex');
  const members = (...ids) => ids.map((id) => ({ id }));
  const binding = (...ids) => audienceBinding('group', members(...ids));
  assert.equal(binding('a'), digest('group:a'));
  assert.equal(binding('b', 'a'), digest('group:a:b'));
  assert.equal(binding('c', 'a', 'b'), binding('b', 'c', 'a'));
  assert.equal(binding('d', 'b', 'a', 'c'), digest('group:a:b:c:d'));
  assert.notEqual(binding('a', 'b', 'c', 'd'), binding('a', 'b', 'c', 'e'));
  assert.notEqual(binding('a', 'b'), binding('a', 'c'));
  assert.notEqual(binding('a', 'b'), binding('a'));
  assert.notEqual(
    binding('a', 'b'),
    audienceBinding('other', members('a', 'b'))
  );
  for (const ids of [
    [],
    ['a', 'a'],
    ['a:b'],
    [''],
    [undefined],
    ['a', 'b', 'c', 'd', 'e'],
  ]) {
    assert.throws(() => binding(...ids));
  }
});
