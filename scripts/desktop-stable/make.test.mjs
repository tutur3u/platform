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
import { copiedApp } from './app-copy.mjs';
import { treeOf } from './app-tree.mjs';
import { assertAppTree, assertProvenance } from './release-source.mjs';
import { NEW_SINCE_111, newsFor } from './changes.mjs';
import { PUBLIC } from './contract.mjs';
import { engine } from './engine.mjs';
import { ASKING, assertVersion } from './inspect.mjs';
import {
  assertReady,
  demandedEngine,
  falseDenials,
  isNoticeTrue,
} from './launch-guard.mjs';
import { copySource, makeStable, RELEASE_INPUTS } from './make.mjs';
import { missingSafeguards, NEEDED, OFF } from './safeguards.mjs';

const root = join(import.meta.dirname, '../..');
const APP = 'apps/desktop/app';
const SOURCE = 'c'.repeat(40);
const TREE = 'e'.repeat(40);
const inputs = { ...RELEASE_INPUTS, tree: TREE };
const ONE_FILE = '77c90b773bcdc8967fe0712c45319ee0ac6634a8';

function aCopy(t) {
  const temp = mkdtempSync(join(tmpdir(), 'stable-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const folder = copySource(copiedApp(), join(temp, 'copy'));
  assert.deepEqual(missingSafeguards(folder), []);
  return { folder, source: SOURCE, version: '1.1.2', inputs };
}
const reader = (folder) => (path) => readFileSync(join(folder, path), 'utf8');

appTest('the words of macOS are the ones that packing expects', async (t) => {
  const given = aCopy(t);
  await makeStable(given);
  const { mac, appId, productName, buildVersion } = JSON.parse(
    reader(given.folder)(`${APP}/packaging/electron-builder.json`)
  );
  const info = {
    ...mac.extendInfo,
    CFBundleIdentifier: appId,
    CFBundleName: productName,
    CFBundleShortVersionString: given.version,
    CFBundleVersion: buildVersion,
    CFBundleIconFile: 'icon.icns',
    CFBundleURLTypes: [{ CFBundleURLSchemes: [appId] }],
    NSAppTransportSecurity: { NSAllowsArbitraryLoads: false },
    ElectronAsarIntegrity: {
      'Resources/app.asar': { algorithm: 'SHA256', hash: 'a'.repeat(64) },
    },
  };
  assertVersion(info, given.version);
  for (const key of Object.keys(ASKING))
    assert.throws(
      () => assertVersion({ ...info, [key]: 'Other words' }, given.version),
      new RegExp(`Unexpected ${key} `, 'u')
    );
});

appTest('the Stable copy advances the installed app', async (t) => {
  const given = aCopy(t);
  assert.deepEqual(await makeStable(given), { build: '10102' });
  const read = reader(given.folder);
  const builder = JSON.parse(read(`${APP}/packaging/electron-builder.json`));
  assert.equal(builder.appId, 'com.tuturuuu.desktop');
  assert.equal(builder.productName, 'Tuturuuu');
  assert.deepEqual(builder.protocols[0].schemes, ['com.tuturuuu.desktop']);
  // Version 1.0.0 has 10000 here. macOS would take "1.1.2" for less.
  assert.equal(builder.buildVersion, '10102');
  assert.ok(builder.files.includes('!assets/app-icons/**'));
  // What belongs to the private apps stays out of the archive.
  for (const path of ['main/private-update/**', 'main/val/**'])
    assert.ok(builder.files.includes(`!dist/${path}`), path);
  const { extendInfo } = builder.mac;
  assert.equal(extendInfo.TuturuuuBuild, '10102');
  assert.equal(extendInfo.TuturuuuAppTree, TREE);
  assertProvenance(extendInfo, SOURCE, TREE);
  assert.throws(() =>
    assertProvenance(
      { ...extendInfo, TuturuuuAppTree: '0'.repeat(40) },
      SOURCE,
      TREE
    )
  );
  assert.throws(() => assertProvenance(extendInfo, 'd'.repeat(40), TREE));
  // Without a named tree, no app counts as the reviewed one.
  assert.throws(() => assertProvenance(extendInfo, SOURCE, null));
  assert.equal(extendInfo.LumenDataFormat, engine.lumenFormat);
  assert.match(extendInfo.TuturuuuStoreFormats, /^1(?: \d+)*$/u);
  assert.equal(JSON.parse(read(`${APP}/package.json`)).version, '1.1.2');

  const config = await import(
    pathToFileURL(join(given.folder, APP, 'src/main/config.ts')).href
  );
  assert.equal(config.dataName(true, true), 'Tuturuuu Desktop');
  assert.notEqual(config.dataName(true, false), 'Tuturuuu Desktop');
  assert.equal(config.PROTOCOL_SCHEME, PUBLIC.id);
  assert.equal(config.browserName('Tuturuuu/1.1.2'), 'TuturuuuDesktop/1.1.2');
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
    // A test of the app reads it by its own name.
    assert.ok(existsSync(own));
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
  const { own, kept } = newsFor('1.1.2');
  assert.deepEqual(
    CHANGES.map(({ id }) => id),
    [...own.map(({ id }) => id), ...kept]
  );
  for (const change of CHANGES)
    assert.ok(!change.headline && !change.picture && !change.shows, change.id);
  assert.equal(CHANGES[0].id, 'v112-research-export');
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
      makeStable({ folder, source: SOURCE, version: '1.1.2', inputs }),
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
        makeStable({ folder, source: SOURCE, version: '1.1.2', inputs }),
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
    { version: '1.1.2-beta' },
    { version: '1.0.0' },
    { version: '1.2.0' },
  ])
    await assert.rejects(makeStable({ ...given, ...other }));
  mkdirSync(join(given.folder, '.git'));
  await assert.rejects(makeStable(given), /not on a checkout/u);
  assert.equal(reader(given.folder)(builder), reader(copiedApp())(builder));
});

appTest('the app of Stable starts only the engine of Stable', async (t) => {
  const launch = 'src/main/engine/verified-launch.ts';
  const given = aCopy(t);
  assert.deepEqual(await demandedEngine(given.folder), [
    'com.tuturuuu.desktop.lumen',
  ]);
  await assertReady(given.folder);
  const text = reader(given.folder)(`${APP}/${launch}`);
  for (const [file, from, to] of [
    // Another name, or a rule that any signer could meet.
    [launch, /desktop\.lumen'/u, "desktop.engine'"],
    [launch, /'anchor apple generic',/gu, ''],
    [launch, /8H6TTBD6T8/gu, 'AAAAAAAAAA'],
    ['src/main/lumen-start.ts', /'TuturuuuEngineCDHash'/u, "'Other'"],
    ['src/main/lumen-start.ts', /signedIdentity\(engine, run\)/u, "''"],
  ]) {
    const other = aCopy(t);
    const path = join(other.folder, APP, file);
    const before = readFileSync(path, 'utf8');
    const after = before.replace(from, to);
    assert.notEqual(after, before, String(from));
    writeFileSync(path, after);
    await assert.rejects(
      makeStable(other),
      /would not start the engine|only the recorded engine/u,
      String(from)
    );
  }
  assert.ok(text.includes("'com.tuturuuu.desktop.lumen'"));
});

test('the apps of the source before this one never get another version', async () => {
  for (const version of ['1.1.2', '1.1.99', '1.2.0'])
    await assert.rejects(
      makeStable({ folder: root, source: SOURCE, version }),
      new RegExp(`This source is 1\\.1\\.1, not ${version}`, 'u')
    );
});

test('a different source tree stops Stable before preparing the app', () => {
  assertAppTree(TREE, TREE);
  for (const [tree, expected] of [
    ['0'.repeat(40), TREE],
    [undefined, TREE],
    // Nothing is named yet.
    [null, null],
    [undefined, undefined],
    [TREE, null],
  ])
    assert.throws(() => assertAppTree(tree, expected), /app tree differs/u);
});

test('the tree of a copy is what Git calls it', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'stable-tree-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(join(folder, APP), { recursive: true });
  writeFileSync(join(folder, APP, 'one.txt'), 'one\n');
  // What `git mktree` says for this one file.
  assert.equal(treeOf(folder), ONE_FILE);
});

test('a different, unnamed or dirty checkout is rejected before copying', (t) => {
  if (process.platform === 'win32')
    return t.skip('The signing job uses a POSIX shell');
  const temp = mkdtempSync(join(tmpdir(), 'stable-git-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  // Supply only the three Git answers used here, even in a source archive.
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
  const given = { PATH: temp, CHECKOUT: root, COMMIT: SOURCE, TREE };
  const { href } = pathToFileURL(
    join(import.meta.dirname, 'release-source.mjs')
  );
  const look = (env, pinned = { commit: SOURCE, tree: TREE }) =>
    spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import {assertSource} from '${href}'; assertSource(process.env.CHECKOUT, '${SOURCE}', ${JSON.stringify(pinned)});`,
      ],
      { encoding: 'utf8', env: { ...given, ...env } }
    );
  const right = look({});
  assert.equal(right.status, 0, right.stderr);
  for (const [change, reason, pinned] of [
    [{ COMMIT: 'a'.repeat(40) }, /not the requested commit/u],
    [{ TREE: '0'.repeat(40) }, /app tree differs/u],
    [{ DIRTY: ' M apps/desktop/app/package.json' }, /local changes/u],
    [{ DIRTY: '!! apps/desktop/app/temp' }, /local changes/u],
    [{}, /not the commit of the release/u, { commit: TREE, tree: TREE }],
    [{}, /not the commit of the release/u, { commit: null, tree: null }],
    [{}, /app tree differs/u, { commit: SOURCE, tree: null }],
  ]) {
    const result = look(change, pinned);
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
  }
  // The command asks this before it makes a folder.
  const destination = join(temp, 'made');
  const result = spawnSync(
    process.execPath,
    [join(import.meta.dirname, 'make.mjs'), root, destination],
    {
      encoding: 'utf8',
      env: {
        ...given,
        RELEASE_CHANNEL: 'stable',
        RELEASE_PART: 'release',
        RELEASE_EXPECTED_SHA: SOURCE,
        RELEASE_SOURCE_SHA: SOURCE,
        RELEASE_VERSION: '1.1.2',
        RELEASE_BUILD: '10102',
        RELEASE_APPROVAL_ID: 'd'.repeat(64),
        RELEASE_CLAIM_ID: 'stable-0001',
      },
    }
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not the commit of the release/u);
  assert.equal(existsSync(destination), false);
});

test('the first notice may not deny what works, in either language', () => {
  const [{ text }] = newsFor('1.1.2').own.slice(1);
  const strings = (en, vi) => `olderDetail:\n '${en}',\n olderDetail: '${vi}',`;
  const both = [text.en, text.vi];
  assert.ok(isNoticeTrue(strings(...both)));
  // A word about going back belongs to the notice too.
  assert.ok(isNoticeTrue(strings(`${text.en}\\n\\nTo go back, …`, text.vi)));
  const old = [
    [0, 'You can’t yet import or export a library.'],
    [0, 'You can’t add files as sources.'],
    [0, 'You can’t create or restore a library backup here.'],
    [0, 'You also can’t use skills.'],
    [0, 'You can’t install local models.'],
    [1, 'Bạn chưa thể nhập hoặc xuất thư viện.'],
    [1, 'Bạn chưa thể thêm tệp làm nguồn.'],
    [1, 'Bạn chưa thể tạo bản sao lưu.'],
    [1, 'Bạn cũng chưa thể dùng kỹ năng.'],
    [1, 'Bạn cũng chưa thể cài đặt mô hình cục bộ.'],
  ];
  for (const [at, claim] of old) {
    const given = [...both];
    given[at] = `${given[at]} ${claim}`;
    assert.equal(isNoticeTrue(strings(...given)), false, claim);
  }
  // One that was moved away or is in one language only is not read as true.
  assert.equal(isNoticeTrue(`olderDetail: '${text.en}'`), false);
});

appTest(
  'the GitHub notes say what the app says, in both languages',
  async () => {
    const notes = readFileSync(
      join(import.meta.dirname, 'release-notes-1.1.2.md'),
      'utf8'
    );
    const [research, limits] = newsFor('1.1.2').own;
    const { CHANGES } = await import(
      pathToFileURL(join(copiedApp(), APP, 'src/shared/news/changes.ts')).href
    );
    const told = NEW_SINCE_111.map((id) =>
      CHANGES.find((one) => one.id === id)
    );
    for (const { text } of [research, limits, ...told])
      for (const message of [text.en, text.vi])
        assert.ok(notes.includes(message), message);
    assert.match(research.text.en, /TAR .* open Settings → Data/u);
    assert.match(research.text.vi, /TAR.* mở Cài đặt → Dữ liệu/u);
    for (const { text } of [research, limits])
      for (const message of [text.en, text.vi])
        assert.deepEqual(falseDenials(message), []);
  }
);

appTest(
  'the app and its notes agree on whether Stable shares a screen',
  async (t) => {
    const given = aCopy(t);
    await makeStable(given);
    const at = (path) =>
      pathToFileURL(join(given.folder, APP, 'src', path)).href;
    // In a process of its own: this one has loaded files from before the change.
    const answer = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { canShareScreen } from '${at('main/screen-share/rules.ts')}';
import { CHANNEL } from '${at('shared/news/entries.ts')}';
import { CHANGES } from '${at('shared/news/changes.ts')}';
const canShare = canShareScreen('darwin', '26.0');
console.log(JSON.stringify({ CHANNEL, CHANGES, canShare }));`,
      ],
      { encoding: 'utf8' }
    );
    assert.equal(answer.status, 0, answer.stderr);
    const { CHANNEL, CHANGES, canShare } = JSON.parse(answer.stdout);
    assert.equal(CHANNEL, 'stable');
    const notes = readFileSync(
      join(import.meta.dirname, 'release-notes-1.1.2.md'),
      'utf8'
    );
    const told = {
      en: /\bshar(?:e|es|ed|ing)\b[^.]*\b(?:screen|window)/iu,
      vi: /chia sẻ[^.]*(?:màn hình|cửa sổ)/iu,
    };
    for (const [language, words] of Object.entries(told)) {
      const isInApp = CHANGES.some(({ text }) => words.test(text[language]));
      assert.equal(isInApp, canShare, `"What's new", ${language}`);
      assert.equal(words.test(notes), canShare, `GitHub notes, ${language}`);
    }
  }
);

test('moving main only skips app comparisons outside a release', (t) => {
  if (process.platform === 'win32') return t.skip('POSIX Git fixture');
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'stable-source-')));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const scripts = join(temp, 'scripts/desktop-stable');
  mkdirSync(scripts, { recursive: true });
  mkdirSync(join(temp, '.git'));
  for (const file of ['app-fixture.mjs', 'release-source.mjs'])
    writeFileSync(
      join(scripts, file),
      readFileSync(join(import.meta.dirname, file))
    );
  writeFileSync(
    join(scripts, 'release-source.json'),
    JSON.stringify({ commit: SOURCE, tree: TREE })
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
  const later = run('', moved, TREE);
  assert.equal(later.status, 0, later.stderr);
  assert.doesNotMatch(later.stdout, /read=/u);
  assert.match(later.stdout, /Requires the app tree/u);
  assert.ok(run('', TREE, moved).stdout.includes('read=' + temp));
  const release = run('stable', moved, TREE);
  assert.equal(release.status, 0, release.stderr);
  assert.ok(release.stdout.includes('read=' + join(temp, 'source')));
  const wrong = run('stable', TREE, moved);
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /app tree differs/u);
});
