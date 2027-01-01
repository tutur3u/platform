import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { appRoot, appTest } from './app-fixture.mjs';
import { pathToFileURL } from 'node:url';
import {
  APP_TREE,
  assertAppTree,
  assertProvenance,
  BASE_TREE,
} from './source-pin.mjs';
import { fixedApp } from './fixed-app.mjs';
import { applyFixes, FIXES, treeOf } from './fixes.mjs';
import { newsFor } from './changes.mjs';
import { PUBLIC } from './contract.mjs';
import { engine } from './engine-pin.mjs';
import { copySource, makeStable } from './make.mjs';
import { missingSafeguards, NEEDED, OFF } from './safeguards.mjs';

const root = join(import.meta.dirname, '../..');
const APP = 'apps/desktop/app';
const SOURCE = 'c'.repeat(40);
const ONE_FILE = '77c90b773bcdc8967fe0712c45319ee0ac6634a8';

function aCopy(t) {
  const temp = mkdtempSync(join(tmpdir(), 'stable-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const folder = copySource(fixedApp(), join(temp, 'copy'));
  assert.deepEqual(missingSafeguards(folder), []);
  return { folder, source: SOURCE, version: '1.1.1' };
}
const reader = (folder) => (path) => readFileSync(join(folder, path), 'utf8');

appTest('the Stable copy advances the installed app', async (t) => {
  const given = aCopy(t);
  assert.deepEqual(await makeStable(given), { build: '10101' });
  const read = reader(given.folder);
  const builder = JSON.parse(read(`${APP}/packaging/electron-builder.json`));
  assert.equal(builder.appId, 'com.tuturuuu.desktop');
  assert.equal(builder.productName, 'Tuturuuu');
  assert.deepEqual(builder.protocols[0].schemes, ['com.tuturuuu.desktop']);
  // Version 1.0.0 has 10000 here. macOS would take "1.1.1" for less.
  assert.equal(builder.buildVersion, '10101');
  assert.ok(builder.files.includes('!assets/app-icons/**'));
  // What belongs to the private apps stays out of the archive.
  for (const path of ['main/private-update/**', 'main/val/**'])
    assert.ok(builder.files.includes(`!dist/${path}`), path);
  const { extendInfo } = builder.mac;
  assert.equal(extendInfo.TuturuuuBuild, '10101');
  assert.equal(extendInfo.TuturuuuAppTree, APP_TREE);
  assertProvenance(extendInfo, SOURCE);
  assert.throws(() =>
    assertProvenance({ ...extendInfo, TuturuuuAppTree: '0'.repeat(40) }, SOURCE)
  );
  assert.throws(() => assertProvenance(extendInfo, 'd'.repeat(40)));
  assert.equal(extendInfo.LumenDataFormat, engine.lumenFormat);
  assert.match(extendInfo.TuturuuuStoreFormats, /^1(?: \d+)*$/u);
  assert.equal(JSON.parse(read(`${APP}/package.json`)).version, '1.1.1');

  const config = await import(
    pathToFileURL(join(given.folder, APP, 'src/main/config.ts')).href
  );
  assert.equal(config.dataName(true, true), 'Tuturuuu Desktop');
  assert.notEqual(config.dataName(true, false), 'Tuturuuu Desktop');
  assert.equal(config.PROTOCOL_SCHEME, PUBLIC.id);
  assert.equal(config.browserName('Tuturuuu/1.1.1'), 'TuturuuuDesktop/1.1.1');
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

appTest(
  'the Stable copy packs its own icon if the source has one',
  async (t) => {
    const icon = (given) =>
      readFileSync(join(given.folder, APP, 'packaging/icon.icns'));
    const older = aCopy(t);
    rmSync(join(older.folder, APP, 'packaging/icon-stable.icns'), {
      force: true,
    });
    const before = icon(older);
    await makeStable(older);
    assert.deepEqual(icon(older), before);

    const given = aCopy(t);
    const own = join(given.folder, APP, 'packaging/icon-stable.icns');
    writeFileSync(own, 'the icon of Stable');
    await makeStable(given);
    assert.equal(icon(given).toString(), 'the icon of Stable');
    assert.ok(!existsSync(own));
  }
);

appTest('the checkout keeps its own name, version and build', async (t) => {
  const files = ['package.json', 'packaging/electron-builder.json'];
  const before = files.map((file) => reader(appRoot)(`${APP}/${file}`));
  await makeStable(aCopy(t));
  assert.deepEqual(
    files.map((file) => reader(appRoot)(`${APP}/${file}`)),
    before
  );
  assert.throws(() => copySource(appRoot, join(appRoot, 'copy')), /outside/u);
});

appTest('"What\'s new" has its own short list, without pictures', async (t) => {
  const given = aCopy(t);
  await makeStable(given);
  // `make.mjs` has loaded the long list, so this asks under another address.
  const { href } = pathToFileURL(
    join(given.folder, APP, 'src/shared/news/changes.ts')
  );
  const { CHANGES } = await import(`${href}?written`);
  const { own, kept } = newsFor('1.1.1');
  assert.deepEqual(
    CHANGES.map(({ id }) => id),
    [...own.map(({ id }) => id), ...kept]
  );
  for (const change of CHANGES)
    assert.ok(!change.headline && !change.picture && !change.shows, change.id);
  assert.equal(CHANGES[0].id, 'v110-research-export');
  assert.deepEqual(CHANGES[0].text, own[0].text);
  assert.throws(() => newsFor('1.2.0'), /no words/u);
  assert.throws(() => newsFor('1.10.0'), /no words/u);
});

appTest('Stable requires the 1.0 data prompt', async (t) => {
  const { folder } = aCopy(t);
  assert.deepEqual(missingSafeguards(folder), []);
  for (const { name, file } of NEEDED) {
    const path = join(folder, APP, file);
    const text = readFileSync(path, 'utf8');
    writeFileSync(path, '');
    assert.deepEqual(missingSafeguards(folder), [name]);
    await assert.rejects(
      makeStable({ folder, source: SOURCE, version: '1.1.1' }),
      (error) => error.message.includes(name)
    );
    writeFileSync(path, text);
  }
});

appTest('nothing that is off for everybody can be on in it', async (t) => {
  const { folder } = aCopy(t);
  for (const [file, names] of Object.entries(OFF))
    for (const name of names) {
      const path = join(folder, APP, file);
      const text = readFileSync(path, 'utf8');
      const off = `export const ${name}: boolean = false;`;
      assert.ok(text.includes(off), name);
      writeFileSync(path, text.replace(off, off.replace('false', 'true')));
      await assert.rejects(
        makeStable({ folder, source: SOURCE, version: '1.1.1' }),
        new RegExp(name, 'u')
      );
      writeFileSync(path, text);
    }
});

appTest('bad preparation inputs leave the copy intact', async (t) => {
  const given = aCopy(t);
  const builder = `${APP}/packaging/electron-builder.json`;
  for (const other of [
    { source: 'c'.repeat(39) },
    { source: undefined },
    { version: '1.1' },
    { version: '1.1.1-beta' },
    { version: '1.0.0' },
    { version: '1.2.0' },
  ])
    await assert.rejects(makeStable({ ...given, ...other }));
  mkdirSync(join(given.folder, '.git'));
  await assert.rejects(makeStable(given), /not on a checkout/u);
  assert.equal(reader(given.folder)(builder), reader(fixedApp())(builder));
});

appTest('Stable refuses sources that require a launch pin', async (t) => {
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

test('fixes go only onto the pinned app', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'stable-fixes-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(join(folder, APP), { recursive: true });
  writeFileSync(join(folder, APP, 'one.txt'), 'one\n');
  // What `git mktree` says for this one file.
  assert.equal(treeOf(folder), ONE_FILE);
  assert.throws(() => applyFixes(folder), /copied app differs/u);
  assert.equal(readFileSync(join(folder, APP, 'one.txt'), 'utf8'), 'one\n');
  // Only the code of the app and its tests: no package, lock or packaging file.
  const names = readFileSync(FIXES, 'utf8').matchAll(/^diff --git (.+)$/gmu);
  for (const [, both] of names)
    assert.ok(
      both
        .split(' ')
        .every((name) =>
          /^[ab]\/apps\/desktop\/app\/(?:pages\/)?(?:src|test)\/[\w./-]+$/u.test(
            name
          )
        ),
      both
    );
});

appTest('the fixes give exactly the reviewed app', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'stable-fixes-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  assert.equal(treeOf(fixedApp()), APP_TREE);
  const other = join(temp, 'other.patch');
  const text = readFileSync(FIXES, 'utf8');
  const changed = text.replace(/^\+(?!\+\+)(.+)$/mu, '+$1 ');
  assert.notEqual(changed, text);
  writeFileSync(other, changed);
  const folder = copySource(appRoot, join(temp, 'app'));
  assert.equal(treeOf(folder), BASE_TREE);
  assert.throws(() => applyFixes(folder, other), /app tree differs/u);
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
          TREE: BASE_TREE,
          RELEASE_CHANNEL: 'stable',
          RELEASE_PART: 'release',
          RELEASE_EXPECTED_SHA: SOURCE,
          RELEASE_SOURCE_SHA: SOURCE,
          RELEASE_VERSION: '1.1.1',
          RELEASE_BUILD: '10101',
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

test('the GitHub notes and first in-app warning agree in both languages', () => {
  const notes = readFileSync(
    join(import.meta.dirname, 'release-notes-1.1.1.md'),
    'utf8'
  );
  const [warning, ...others] = newsFor('1.1.1').own;
  const fixed = others.filter(({ kind }) => kind === 'fixed');
  assert.equal(fixed.length, 2);
  for (const { text } of [warning, ...fixed])
    for (const message of [text.en, text.vi])
      assert.ok(notes.includes(message), message);
  for (const message of [warning.text.en, warning.text.vi]) {
    assert.match(message, /TAR/u);
    // Nobody has tried an export of an older version, so none is advised.
    assert.doesNotMatch(message, /\b1\.0\.\d/u);
  }
});

test('moving main only skips app comparisons outside a release', (t) => {
  if (process.platform === 'win32') return t.skip('POSIX Git fixture');
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'stable-source-')));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const scripts = join(temp, 'scripts/desktop-stable');
  mkdirSync(scripts, { recursive: true });
  mkdirSync(join(temp, '.git'));
  for (const file of ['app-fixture.mjs', 'source-pin.mjs'])
    writeFileSync(
      join(scripts, file),
      readFileSync(join(import.meta.dirname, file))
    );
  writeFileSync(
    join(temp, 'git'),
    `#!/bin/sh
if [ "$1" = -C ]; then
  [ "$2" = "$GITHUB_WORKSPACE/source" ] || exit 2
  shift 2
  case "$*" in
    'rev-parse HEAD') echo "$RELEASE_SOURCE_SHA" ;;
    'rev-parse HEAD:apps/desktop/app') echo "$NAMED_TREE" ;;
    'status --porcelain --untracked-files=all --ignored -- apps/desktop/app') exit 0 ;;
    *) exit 2 ;;
  esac
else
  echo "$TOOLS_TREE"
fi
`,
    { mode: 0o700 }
  );
  const moved = 'b'.repeat(40);
  const run = (channel, tools, named) =>
    spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import {appRoot,appTest} from './app-fixture.mjs'; appTest('compare', () => console.log('read=' + appRoot));",
      ],
      {
        cwd: scripts,
        encoding: 'utf8',
        env: {
          PATH: temp,
          GITHUB_WORKSPACE: temp,
          RELEASE_CHANNEL: channel,
          TOOLS_TREE: tools,
          NAMED_TREE: named,
          RELEASE_SOURCE_SHA: SOURCE,
        },
      }
    );
  const later = run('', moved, BASE_TREE);
  assert.equal(later.status, 0, later.stderr);
  assert.doesNotMatch(later.stdout, /read=/u);
  assert.match(later.stdout, /Requires the Stable/u);
  assert.ok(run('', BASE_TREE, moved).stdout.includes('read=' + temp));
  const release = run('stable', moved, BASE_TREE);
  assert.equal(release.status, 0, release.stderr);
  assert.ok(release.stdout.includes('read=' + join(temp, 'source')));
  const wrong = run('stable', BASE_TREE, moved);
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /app tree differs/u);
});
