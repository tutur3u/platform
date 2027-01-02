import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { isNewer, offerIn, UPDATES } from './installed-update.mjs';

const zip = 'a'.repeat(64);
const version = '1.1.27010202';
const named = { version, zip };
const listOf = (to = {}, more = {}) =>
  JSON.stringify({
    currentRelease: version,
    releases: [
      {
        version,
        updateTo: {
          version,
          url: `https://tuturuuu.com/desktop/nightly/${version}/Tuturuuu-Nightly-macos-arm64.zip`,
          sha256: zip,
          size: 5,
          ...to,
        },
      },
    ],
    ...more,
  });

test('the list has to offer the named version and nothing else', () => {
  assert.equal(offerIn(listOf(), 'nightly', named).size, 5);
  const { releases } = JSON.parse(listOf());
  for (const other of [
    listOf({ version: '1.1.27010203' }),
    listOf({ sha256: 'b'.repeat(64) }),
    listOf({ size: 0 }),
    listOf({ url: 'https://example.com/Tuturuuu-Nightly-macos-arm64.zip' }),
    listOf({}, { currentRelease: '1.1.27010203' }),
    listOf({}, { releases: [] }),
    listOf({}, { releases: [...releases, ...releases] }),
    '{}',
  ])
    assert.throws(() => offerIn(other, 'nightly', named), /something else/u);
  assert.throws(() => offerIn(listOf(), 'stable', named), /something else/u);
  assert.throws(() => offerIn(listOf(), 'nightly', { version, zip: '' }));
});

test('an update goes to a newer version only', () => {
  assert.ok(isNewer('1.1.27010202', '1.1.26123103'));
  assert.ok(isNewer('1.10.0', '1.9.9'));
  assert.ok(!isNewer('1.1.0', '1.1.0'));
  assert.ok(!isNewer('1.1.9', '1.2.0'));
  const { version: same } = UPDATES.nightly.older;
  assert.throws(() => offerIn(listOf(), 'nightly', { version: same, zip }));
});

test('the check is started by hand on main and has no secret', async () => {
  const file = '../../.github/workflows/desktop-nightly-installed-update.yaml';
  const check = await readFile(new URL(file, import.meta.url), 'utf8');
  const on = check.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  assert.match(check, /github\.repository == 'tutur3u\/platform'/u);
  assert.match(check, /github\.ref == 'refs\/heads\/main'/u);
  assert.match(check, /github\.ref_protected/u);
  assert.match(check, /persist-credentials: false/u);
  assert.doesNotMatch(check, /secrets\.|github\.token|environment:|: write/u);
  for (const [command] of check.matchAll(/^ +run: .+$/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
  for (const [, reference] of check.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  assert.deepEqual(check.match(/^ +path: .+$/gmu), [
    '          path: ${{ runner.temp }}/pictures.age',
  ]);
});
