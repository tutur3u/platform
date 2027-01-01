import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildOf } from '../desktop-nightly/app-info.mjs';
import { updateFeed } from '../desktop-nightly/release-files.mjs';
import {
  assertPublishable,
  buildFor,
  CHECKS,
  LISTS,
  OLDER,
  olderFrom,
  PUBLIC,
  requestFrom,
  SUCCESSOR,
} from './contract.mjs';
import { assertPin, engine, encrypted } from './engine-pin.mjs';
import { assertArchive, assertList, sha256 } from './inspect.mjs';
import { assertFeedIn } from './older.mjs';
import { fixesNow } from './fixes.mjs';
import { APP_TREE } from './source-pin.mjs';
import { receiptFrom } from './receipt.mjs';
import {
  assertFile,
  fetchStableEngine,
  checkRecipient,
  handoverRecipient,
  recipientsFor,
  pathsIn,
  withAge,
} from './transport.mjs';

const env = {
  RELEASE_CHANNEL: 'stable',
  RELEASE_PART: 'release',
  RELEASE_EXPECTED_SHA: 'a'.repeat(40),
  RELEASE_SOURCE_SHA: 'b'.repeat(40),
  RELEASE_VERSION: '1.1.1',
  RELEASE_BUILD: '10101',
  RELEASE_APPROVAL_ID: 'c'.repeat(64),
  RELEASE_CLAIM_ID: 'stable-0001',
};
const sum = 'd'.repeat(64);

test('the build rises above the one that people have', () => {
  const versions = ['1.1.1', '1.1.2', '1.1.99', '1.2.0', '2.0.0'];
  const builds = ['10101', '10102', '10199', '10200', '20000'];
  assert.deepEqual(versions.map(buildFor), builds);
  // The app itself counts its build in the same way.
  assert.deepEqual(versions.map(buildOf), builds);
  // A hundredth one would have the build of the next minor version.
  for (const version of [
    ...Object.keys(OLDER),
    '1.0.4',
    '0.9.9',
    '1.0.100',
    '1.100.0',
    '1.1',
    '1.01.0',
    '1.1.1-beta',
    undefined,
  ])
    assert.throws(() => buildFor(version), undefined, String(version));
});

test('a request for another channel, commit or build is refused', () => {
  const request = requestFrom(env);
  assert.equal(request.source, env.RELEASE_SOURCE_SHA);
  assert.equal(request.tools, env.RELEASE_EXPECTED_SHA);
  for (const other of [
    { RELEASE_CHANNEL: 'nightly' },
    { RELEASE_EXPECTED_SHA: 'main' },
    { RELEASE_SOURCE_SHA: 'B'.repeat(40) },
    { RELEASE_VERSION: '1.0.0', RELEASE_BUILD: '10000' },
    { RELEASE_VERSION: '1.1.0', RELEASE_BUILD: '10100' },
    { RELEASE_BUILD: '10102' },
    { RELEASE_BUILD: '1.1.1' },
    { RELEASE_VERSION: '1.2.0', RELEASE_BUILD: '10200' },
    { RELEASE_VERSION: SUCCESSOR.version, RELEASE_BUILD: SUCCESSOR.build },
    { RELEASE_PART: undefined },
    { RELEASE_APPROVAL_ID: '' },
    { RELEASE_CLAIM_ID: undefined },
  ])
    assert.throws(
      () => requestFrom({ ...env, ...other }),
      undefined,
      JSON.stringify(other)
    );
});

test('the successor has the same source and a number that is never public', () => {
  const release = requestFrom(env);
  assert.deepEqual(requestFrom({ ...env, RELEASE_PART: 'successor' }), {
    ...release,
    version: '1.1.99',
    build: '10199',
  });
  assert.doesNotThrow(() => assertPublishable('1.1.1', '10101'));
  assert.doesNotThrow(() => assertPublishable('1.1.1', 10101));
  for (const [version, build] of [
    ['1.1.99', '10199'],
    ['1.1.99', '10101'],
    ['1.1.1', '10199'],
    ['1.1.1', 10199],
  ])
    assert.throws(() => assertPublishable(version, build), /never public/u);
  for (const [version, build] of [
    ['1.1.0', '10100'],
    ['1.1.1', undefined],
    [undefined, '10101'],
  ])
    assert.throws(() => assertPublishable(version, build), /approved/u);
});

test('an update starts from a public version or from the release', () => {
  const from = (version) => olderFrom({ UPDATE_FROM: version });
  assert.equal(from('1.0.0').engine, '0.7.0');
  assert.equal(from('1.0.3').size, 171517409);
  assert.equal(from('1.0.3').isRelease, false);
  assert.equal(from('1.0.3').list, 'latest/releases.json');
  assert.equal(from('1.0.0').byHand, true);
  assert.equal(from('1.0.3').byHand, false);
  for (const version of ['1.0.0', '1.0.3'])
    assert.equal(from(version).isNative, false);
  // It is public, and it reads the list of the release.
  assert.deepEqual(from('1.1.0'), {
    ...OLDER['1.1.0'],
    isNative: true,
    isRelease: false,
    list: 'native/releases.json',
  });
  assert.deepEqual(from('1.1.1'), {
    byHand: false,
    version: '1.1.1',
    build: '10101',
    isNative: true,
    isRelease: true,
    list: 'native/releases.json',
  });
  for (const version of ['1.1.99', '1.0.6', 'toString', undefined])
    assert.throws(() => from(version), /Unknown older version/u);
});

test('the older app has to look where the release will be', () => {
  const address = `UPDATE_RELEASES_URL = '${PUBLIC.releases}'`;
  const list = '`${UPDATE_RELEASES_URL}latest/releases.json`';
  assert.doesNotThrow(() => assertFeedIn(`${address}; ${list}`));
  for (const other of [
    address,
    list,
    `${address.replace('download', 'nightly')}; ${list}`,
    `${address}; ${list}; 'https://example.com/releases.json'`,
  ])
    assert.throws(() => assertFeedIn(other), undefined, other);
  // Version 1.1.0 reads the other list, and only that one.
  const next = '`${UPDATE_RELEASES_URL}native/releases.json`';
  assert.doesNotThrow(() => assertFeedIn(`${address}; ${next}`, LISTS.release));
  for (const [text, wanted] of [
    [`${address}; ${list}`, LISTS.release],
    [`${address}; ${next}`, LISTS.older],
    [`${address}; ${list}; ${next}`, LISTS.release],
  ])
    assert.throws(() => assertFeedIn(text, wanted), /another list/u);
});

test('the lists are found at once in long stretches without a space', () => {
  const address = `UPDATE_RELEASES_URL = '${PUBLIC.releases}'`;
  const next = '`${UPDATE_RELEASES_URL}native/releases.json`';
  const long = 'x'.repeat(1_000_000);
  const started = performance.now();
  assertFeedIn(`${long} ${address}; ${next} ${long}`, LISTS.release);
  assert.throws(
    () =>
      assertFeedIn(`${address}; ${next} ${long}releases.json`, LISTS.release),
    /another list/u
  );
  assert.ok(performance.now() - started < 5000, 'The search takes too long');
});

test('a pin of the engine without one of its fields is refused', () => {
  assert.doesNotThrow(() => assertPin());
  for (const field of ['size', 'sha256'])
    assert.throws(
      () => assertPin(engine, { ...encrypted, [field]: null }),
      /pin/u
    );
  assert.throws(() => assertPin(engine, engine), /pin/u);
  assert.throws(() => assertPin({ ...engine, lumenFormat: '24' }), /pin/u);
  assert.throws(() => assertPin({ ...engine, name: '0.7.1' }), /pin/u);
  for (const field of ['size', 'sha256', 'lumenFormat', 'name', 'commit'])
    assert.throws(() => assertPin({ ...engine, [field]: undefined }), /pin/u);
});

test('the list of updates names exactly this version and zip', () => {
  const zip = { sha256: sum, size: 7 };
  const at = '2027-01-05T06:00:00.000Z';
  const list = updateFeed('1.1.1', at, zip);
  assert.doesNotThrow(() => assertList(list, '1.1.1', zip));
  assert.equal(
    list.releases[0].updateTo.url,
    `${PUBLIC.releases}1.1.1/Tuturuuu-macos-arm64.zip`
  );
  const { updateTo } = list.releases[0];
  for (const other of [
    updateFeed('1.1.2', at, zip),
    updateFeed('1.1.1', at, { ...zip, size: 8 }),
    updateFeed('1.1.1', 'soon', zip),
    { ...list, releases: [...list.releases, ...list.releases] },
    {
      ...list,
      releases: [
        {
          version: '1.1.1',
          updateTo: { ...updateTo, url: 'https://example.com/a.zip' },
        },
      ],
    },
    {},
  ])
    assert.throws(() => assertList(other, '1.1.1', zip));
});

test('an archive of another channel or commit is refused', () => {
  const source = env.RELEASE_SOURCE_SHA;
  const right = [
    'field.1.2.840.113635.100.6.1.13] exists',
    'field.1.2.840.113635.100.6.2.6] exists',
    PUBLIC.releases,
    LISTS.release,
    source,
  ];
  assert.doesNotThrow(() => assertArchive(right.join(' '), source, []));
  assert.throws(
    () =>
      assertArchive(right.join(' '), source, [
        { path: 'dist/main/dev/demo.js' },
      ]),
    /development files/u
  );
  for (const part of right)
    assert.throws(() =>
      assertArchive(right.filter((one) => one !== part).join(' '), source, [])
    );
  for (const foreign of [
    LISTS.older,
    'preview-document',
    'sign-in-preview',
    'previewMenu',
    'com.tuturuuu.desktop.nightly',
    'com.tuturuuu.desktop.canary',
    'field.1.2.840.113635.100.6.1.12]',
    'field.1.2.840.113635.100.6.2.1]',
  ])
    assert.throws(() =>
      assertArchive([...right, foreign].join(' '), source, [])
    );
});

test('the keeper can open the release and the pictures, and never the successor', () => {
  const calls = [];
  const age = withAge(pathsIn('/temp'), (program, args) => calls.push(args));
  for (const part of ['release', 'pictures'])
    assert.deepEqual(recipientsFor(part), [
      checkRecipient(),
      handoverRecipient(),
    ]);
  assert.deepEqual(recipientsFor('successor'), [checkRecipient()]);
  for (const part of ['release', 'successor'])
    age.lock(recipientsFor(part), '/from', '/to');
  assert.deepEqual(calls, [
    [
      ...['-r', checkRecipient(), '-r', handoverRecipient()],
      ...['-o', '/to', '/from'],
    ],
    ['-r', checkRecipient(), '-o', '/to', '/from'],
  ]);
});

test('a key is only input, and a file is compared by size and sum', async (t) => {
  const calls = [];
  const age = withAge(pathsIn('/temp'), (program, args, options) => {
    calls.push({ program, args, options });
  });
  age.open('  AGE-SECRET-KEY-MADE-UP \n', '/from', '/to');
  assert.equal(calls.length, 1);
  for (const { args, options } of calls) {
    assert.ok(!args.join(' ').includes('SECRET'));
    assert.deepEqual(options.env, { PATH: '/usr/bin:/bin' });
    assert.equal(options.input, 'AGE-SECRET-KEY-MADE-UP\n');
  }
  assert.throws(() => age.lock([''], '/from', '/to'), /recipient/u);
  assert.throws(() => age.lock(['ssh-ed25519 AAAA'], '/a', '/b'), /recipient/u);

  const folder = mkdtempSync(join(tmpdir(), 'stable-file-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const canary = join(import.meta.dirname, '../desktop-canary');
  assert.throws(() => checkRecipient(folder));
  for (const name of ['signing', 'return']) {
    cpSync(join(canary, `${name}.agepub`), join(folder, 'check.agepub'));
    assert.throws(() => checkRecipient(folder), /key of Canary/u);
  }
  const own = `age1${'q'.repeat(58)}`;
  writeFileSync(join(folder, 'check.agepub'), `${own}\n`);
  assert.equal(checkRecipient(folder), own);
  writeFileSync(join(folder, 'handover.agepub'), `${own}\n`);
  assert.throws(() => handoverRecipient(folder), /key of the checks/u);
  cpSync(join(canary, 'return.agepub'), join(folder, 'handover.agepub'));
  assert.throws(() => handoverRecipient(folder), /key of Canary/u);
  const path = join(folder, 'file');
  writeFileSync(path, 'made up');
  const right = sha256('made up');
  await assertFile(path, right, 7);
  await assert.rejects(assertFile(path, right, 8), /size/u);
  await assert.rejects(assertFile(path, sum), /another/u);
  await assert.rejects(assertFile(path, undefined), /missing/u);
});

test('a receipt needs every check and allows no publishing', () => {
  const passed = Object.fromEntries(CHECKS.map((name) => [name, 'success']));
  const given = {
    ...env,
    GITHUB_RUN_ID: '42',
    JOB_RESULTS: JSON.stringify(passed),
    RELEASE_TAR_SHA256: sum,
    RELEASE_SEALED_SHA256: sum,
    SUCCESSOR_TAR_SHA256: sum,
    SUCCESSOR_SEALED_SHA256: sum,
  };
  const receipt = receiptFrom(given);
  assert.equal(
    receipt.migrationCheck,
    'skipped-desktop-no-server-database-change'
  );
  assert.equal(receipt.published, false);
  assert.equal(receipt.build, '10101');
  assert.equal(receipt.source, env.RELEASE_SOURCE_SHA);
  assert.equal(receipt.version, '1.1.1');
  assert.deepEqual(receipt.fixes, fixesNow());
  assert.equal(receipt.fixes.app_tree, APP_TREE);
  assert.match(receipt.fixes.sha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual(
    receipt.updated_from.map(({ version, by }) => [version, by]),
    [
      ['1.0.0', 'the disk image, by hand'],
      ['1.0.3', 'its own updater'],
      ['1.1.0', 'its own updater'],
    ]
  );
  assert.equal(receipt.successor.version, '1.1.99');
  assert.equal(receipt.sha256.successor_tar, sum);
  // It is written before the deletion, so it may not claim it.
  assert.equal(receipt.successor.deleted, undefined);
  assert.match(receipt.successor.deletion, /Delete the private files/u);
  for (const name of CHECKS)
    for (const result of ['failure', 'skipped', 'cancelled', undefined])
      assert.throws(
        () =>
          receiptFrom({
            ...given,
            JOB_RESULTS: JSON.stringify({ ...passed, [name]: result }),
          }),
        new RegExp(name, 'u')
      );
  for (const name of [
    'RELEASE_TAR_SHA256',
    'RELEASE_SEALED_SHA256',
    'SUCCESSOR_TAR_SHA256',
    'SUCCESSOR_SEALED_SHA256',
  ])
    assert.throws(() => receiptFrom({ ...given, [name]: '' }), /checksum/u);
});

test('only the pinned Stable download is accepted', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'stable-engine-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const url = 'https://example.invalid/stable';
  const pin = { size: 3, sha256: sha256('abc') };
  let downloads = 0;
  const get = (address, body = 'abc', status = 200) =>
    fetchStableEngine(
      { STABLE_ENGINE_URL: address, CANARY_ENGINE_URL: url },
      join(folder, String(downloads)),
      async (target, options) => {
        downloads++;
        assert.equal(target.href, url);
        assert.equal(options.redirect, 'error');
        return new Response(body, { status });
      },
      pin
    );
  for (const bad of [
    undefined,
    '',
    '   ',
    'invalid',
    'http://example.invalid',
    url + '#part',
  ])
    await assert.rejects(get(bad));
  assert.equal(downloads, 0);
  await assert.rejects(get(url, 'abc', 302), /unavailable/u);
  await assert.rejects(get(url, 'ab'), /size/u);
  await assert.rejects(get(url, 'abcd'), /too large/u);
  await assert.rejects(get(url, 'xyz'), /another/u);
  await get(url);
  assert.equal(downloads, 5);
});
