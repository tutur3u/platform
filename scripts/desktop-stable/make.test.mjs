import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { APP_TREE, assertAppTree, assertProvenance } from './source-pin.mjs';
import { newsFor } from './changes.mjs';
import { PUBLIC } from './contract.mjs';
import { engine } from './engine-pin.mjs';
import { copySource, makeStable } from './make.mjs';
import { missingSafeguards, NEEDED, OFF } from './safeguards.mjs';

const root = join(import.meta.dirname, '../..');
const APP = 'apps/desktop/app';
const SOURCE = 'c'.repeat(40);

function aCopy(t) {
  const temp = mkdtempSync(join(tmpdir(), 'stable-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const folder = copySource(root, join(temp, 'copy'));
  assert.deepEqual(missingSafeguards(folder), []);
  return { folder, source: SOURCE, version: '1.1.0' };
}
const reader = (folder) => (path) => readFileSync(join(folder, path), 'utf8');

test('the made source is the app that people have, one version on', async (t) => {
  const given = aCopy(t);
  assert.deepEqual(await makeStable(given), { build: '10100' });
  const read = reader(given.folder);
  const builder = JSON.parse(read(`${APP}/packaging/electron-builder.json`));
  assert.equal(builder.appId, 'com.tuturuuu.desktop');
  assert.equal(builder.productName, 'Tuturuuu');
  assert.deepEqual(builder.protocols[0].schemes, ['com.tuturuuu.desktop']);
  // Version 1.0.0 has 10000 here. macOS would take "1.1.0" for less.
  assert.equal(builder.buildVersion, '10100');
  assert.ok(builder.files.includes('!assets/app-icons/**'));
  // What belongs to the private apps stays out of the archive.
  for (const path of ['main/private-update/**', 'main/val/**'])
    assert.ok(builder.files.includes(`!dist/${path}`), path);
  const { extendInfo } = builder.mac;
  assert.equal(extendInfo.TuturuuuBuild, '10100');
  assert.equal(extendInfo.TuturuuuAppTree, APP_TREE);
  assertProvenance(extendInfo, SOURCE);
  assert.throws(() =>
    assertProvenance({ ...extendInfo, TuturuuuAppTree: '0'.repeat(40) }, SOURCE)
  );
  assert.throws(() => assertProvenance(extendInfo, 'd'.repeat(40)));
  assert.equal(extendInfo.LumenDataFormat, engine.lumenFormat);
  assert.match(extendInfo.TuturuuuStoreFormats, /^1(?: \d+)*$/u);
  assert.equal(JSON.parse(read(`${APP}/package.json`)).version, '1.1.0');

  const config = await import(
    pathToFileURL(join(given.folder, APP, 'src/main/config.ts')).href
  );
  assert.equal(config.dataName(true, true), 'Tuturuuu Desktop');
  assert.notEqual(config.dataName(true, false), 'Tuturuuu Desktop');
  assert.equal(config.PROTOCOL_SCHEME, PUBLIC.id);
  assert.equal(config.browserName('Tuturuuu/1.1.0'), 'TuturuuuDesktop/1.1.0');
  assert.equal(
    config.UPDATE_FEED_URL,
    'https://tuturuuu.com/desktop/download/native/releases.json'
  );
  assert.ok(
    read(`${APP}/src/main/main.ts`).includes(
      "if (app.isPackaged || !app.commandLine.hasSwitch('user-data-dir'))"
    )
  );
  assert.match(
    read(`${APP}/src/shared/news/entries.ts`),
    /^export const CHANNEL: Channel = 'stable';$/mu
  );
  const { SOURCE: about } = await import(
    pathToFileURL(join(given.folder, APP, 'src/shared/build.ts')).href
  );
  assert.deepEqual(about, {
    commit: SOURCE,
    engine: engine.name,
    format: Number(engine.lumenFormat),
  });
  // Only the signing job has the engine.
  assert.ok(!existsSync(join(given.folder, APP, 'engine/lumen')));
  assert.equal(
    JSON.parse(read(`${APP}/packaging/engine.json`)).sha256[
      'lumen-darwin-arm64'
    ],
    engine.sha256
  );
});

test('the checkout keeps its own name, version and build', async (t) => {
  const files = ['package.json', 'packaging/electron-builder.json'];
  const before = files.map((file) => reader(root)(`${APP}/${file}`));
  await makeStable(aCopy(t));
  assert.deepEqual(
    files.map((file) => reader(root)(`${APP}/${file}`)),
    before
  );
  assert.throws(() => copySource(root, join(root, 'copy')), /outside/u);
});

test('"What\'s new" has its own short list, without pictures', async (t) => {
  const given = aCopy(t);
  await makeStable(given);
  // `make.mjs` has loaded the long list, so this asks under another address.
  const { href } = pathToFileURL(
    join(given.folder, APP, 'src/shared/news/changes.ts')
  );
  const { CHANGES } = await import(`${href}?written`);
  const { own, kept } = newsFor('1.1.0');
  assert.deepEqual(
    CHANGES.map(({ id }) => id),
    [...own.map(({ id }) => id), ...kept]
  );
  for (const change of CHANGES)
    assert.ok(!change.headline && !change.picture && !change.shows, change.id);
  // A repair tells the same, and a version without words is not made.
  assert.equal(newsFor('1.1.3'), newsFor('1.1.0'));
  assert.throws(() => newsFor('1.2.0'), /no words/u);
  assert.throws(() => newsFor('1.10.0'), /no words/u);
});

test('a source without the question for data of 1.0 is refused', async (t) => {
  const { folder } = aCopy(t);
  assert.deepEqual(missingSafeguards(folder), []);
  for (const { name, file } of NEEDED) {
    const path = join(folder, APP, file);
    const text = readFileSync(path, 'utf8');
    writeFileSync(path, '');
    assert.deepEqual(missingSafeguards(folder), [name]);
    await assert.rejects(
      makeStable({ folder, source: SOURCE, version: '1.1.0' }),
      (error) => error.message.includes(name)
    );
    writeFileSync(path, text);
  }
});

test('nothing that is off for everybody can be on in it', async (t) => {
  const { folder } = aCopy(t);
  for (const [file, names] of Object.entries(OFF))
    for (const name of names) {
      const path = join(folder, APP, file);
      const text = readFileSync(path, 'utf8');
      const off = `export const ${name}: boolean = false;`;
      assert.ok(text.includes(off), name);
      writeFileSync(path, text.replace(off, off.replace('false', 'true')));
      await assert.rejects(
        makeStable({ folder, source: SOURCE, version: '1.1.0' }),
        new RegExp(name, 'u')
      );
      writeFileSync(path, text);
    }
});

test('a wrong version, commit or folder stops it before any change', async (t) => {
  const given = aCopy(t);
  const builder = `${APP}/packaging/electron-builder.json`;
  for (const other of [
    { source: 'c'.repeat(39) },
    { source: undefined },
    { version: '1.1' },
    { version: '1.1.0-beta' },
    { version: '1.0.0' },
    { version: '1.2.0' },
  ])
    await assert.rejects(makeStable({ ...given, ...other }));
  mkdirSync(join(given.folder, '.git'));
  await assert.rejects(makeStable(given), /not on a checkout/u);
  assert.equal(reader(given.folder)(builder), reader(root)(builder));
});

test('the Stable signer refuses sources that require a launch pin', async (t) => {
  for (const name of ['engine/verified-launch.ts', 'lumen-start.ts']) {
    const given = aCopy(t);
    writeFileSync(
      join(given.folder, APP, 'src/main', name),
      name === 'lumen-start.ts' ? 'authorizeBuild()' : ''
    );
    await assert.rejects(
      makeStable(given),
      /signed engine identity and launch pin/u
    );
  }
});

test('a different source tree stops Stable before preparing the app', () => {
  assertAppTree(APP_TREE);
  assert.throws(() => assertAppTree('0'.repeat(40)), /app tree differs/);
  assert.throws(() => assertAppTree(undefined), /app tree differs/);
});

test('the command rejects a different or dirty checkout before copying', (t) => {
  if (process.platform === 'win32')
    return t.skip('The signing job uses a POSIX shell');
  const temp = mkdtempSync(join(tmpdir(), 'stable-git-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  // Supply only the three Git answers used by the command, even in a source archive.
  writeFileSync(
    join(temp, 'git'),
    `#!/bin/sh
[ "$1" = -C ] && [ "$2" = "$CHECKOUT" ] || exit 2
shift 2
case "$*" in
  'rev-parse HEAD') echo "$COMMIT" ;;
  'rev-parse HEAD:apps/desktop/app') echo "$TREE" ;;
  'status --porcelain --untracked-files=all --ignored -- apps/desktop/app') echo "$DIRTY" ;;
  *) exit 2 ;;
esac
`,
    { mode: 0o700 }
  );
  const destination = join(temp, 'made');
  for (const [change, reason] of [
    [{ COMMIT: 'a'.repeat(40) }, /not the requested commit/u],
    [{ TREE: '0'.repeat(40) }, /app tree differs/u],
    [{ DIRTY: ' M apps/desktop/app/package.json' }, /local changes/u],
    [{ DIRTY: '!! apps/desktop/app/temp' }, /local changes/u],
  ]) {
    const result = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'make.mjs'), root, destination],
      {
        encoding: 'utf8',
        env: {
          PATH: temp,
          CHECKOUT: root,
          COMMIT: SOURCE,
          TREE: APP_TREE,
          RELEASE_CHANNEL: 'stable',
          RELEASE_PART: 'release',
          RELEASE_EXPECTED_SHA: SOURCE,
          RELEASE_SOURCE_SHA: SOURCE,
          RELEASE_VERSION: '1.1.0',
          RELEASE_BUILD: '10100',
          RELEASE_APPROVAL_ID: 'd'.repeat(64),
          RELEASE_CLAIM_ID: 'stable-0001',
          ...change,
        },
      }
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
    assert.equal(existsSync(destination), false);
  }
});
