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

test('a delivery accepts only an app whose one group is the internal one', async () => {
  const { requireInternalGroup } =
    await import('../../apps/easy-learning-center-react-native/distribution/asc-internal.mjs');
  const group = (changes) => ({
    attributes: {
      name: 'EASY Internal',
      isInternalGroup: true,
      hasAccessToAllBuilds: true,
      ...changes,
    },
  });
  requireInternalGroup([group()]);
  for (const groups of [
    undefined,
    [],
    [group(), group()],
    [group(), group({ name: 'Parents', isInternalGroup: false })],
    [group({ name: 'Parents' })],
    [group({ isInternalGroup: false })],
    [group({ isInternalGroup: undefined })],
    [group({ hasAccessToAllBuilds: false })],
  ]) {
    assert.throws(() => requireInternalGroup(groups));
  }
});

test('the workflow leaves the members of the group to App Store Connect', () => {
  for (const file of [
    '.github/workflows/easy-parent-app-build.yaml',
    `${APP}/distribution/asc-internal.mjs`,
  ]) {
    assert.doesNotMatch(
      fs.readFileSync(path.join(root, file), 'utf8'),
      /GROUP_BINDING|betaTesters/u,
      file
    );
  }
});
