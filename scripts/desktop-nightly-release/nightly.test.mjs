import {
  approval,
  at,
  build,
  env,
  news,
  newsOf,
  own,
  request,
  source,
  told,
  tree,
} from './nightly-fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertApproval,
  assertNews,
  requestFrom,
  IDENTIFIER,
  isOfDay,
  titleOf,
  sha256,
  versionOf,
} from './contract.mjs';
import { assertRuns } from './approval.mjs';
import { engine, requirePolicy, versionOfEngine } from './engine-pin.mjs';
import { FINISHED, openFinished, packFinished } from './transport.mjs';
import { engineIn } from '../desktop-dev/transport.mjs';
import {
  assertConfig,
  assertNightly,
  assertKnown,
  electronFiles,
  assertEngineRecord,
} from './audit.mjs';
import { assertNames, NAMES } from './names.mjs';

test('only a complete source, valid date and two-digit sequence', () => {
  assert.deepEqual(requestFrom(env), request);
  for (const input of [
    '27022901',
    '27023101',
    '2701071',
    '270107100',
    '27a10701',
    '27000701',
  ])
    assert.throws(() => requestFrom({ ...env, NIGHTLY_BUILD: input }));
  for (const input of ['main', source.slice(1), 'A'.repeat(40)])
    assert.throws(() => requestFrom({ ...env, NIGHTLY_SOURCE_SHA: input }));
});

test('one reviewed commit for at most a day, including time waiting to sign', () => {
  const check = (changes = {}, now = at) =>
    assertApproval(
      JSON.stringify({ ...approval, ...changes }),
      request,
      Date.parse(now)
    );
  assert.equal(check(), tree);
  for (const wrong of [
    { schema: 2 },
    { kind: 'dev-sign' },
    { app: 'com.tuturuuu.desktop' },
    { architecture: 'x64' },
    { source_sha: tree },
    { source_tree: '' },
    { build: '27010702' },
    { publish: true },
    { sign: false },
    { extra: true },
    { reviews: [] },
    { reviews: [{ ...approval.reviews[0], result: 'no' }] },
    { reviews: [{ ...approval.reviews[0], source_sha: tree }] },
    { reviews: [{ ...approval.reviews[0], reviewer: '' }] },
    { valid_from: '2027-01-07T00:59:59Z' },
    { until: at },
    { until: '2027-02-30T00:00:00Z' },
    { news: null },
    { news: { ...news, version: '1.1.0' } },
    { news: { ...news, version: '1.1.27010702' } },
  ])
    assert.throws(() => check(wrong));
  for (const time of ['2027-01-07T00:59:59Z', approval.until])
    assert.throws(() => check({}, time));
});

test('an approval names each new change once, with a checksum of the words', () => {
  assertNews(news);
  for (const wrong of [
    { ids: [] },
    { ids: ['search', 'search'] },
    { ids: ['Search'] },
    { ids: undefined },
    { sha256: '' },
    { version: '1.1' },
    { at: '2027-01-07' },
    { changes: [] },
  ])
    assert.throws(() => assertNews({ ...news, ...wrong }));
});

test('a number belongs to the Vietnamese day of the start or the day before', () => {
  // 00:30 in Vietnam on 7 January, and 23:30 on the same day.
  for (const start of ['2027-01-06T17:30:00Z', '2027-01-07T16:30:00Z']) {
    for (const number of ['27010701', '27010699'])
      assert.ok(isOfDay(number, start), number);
    for (const number of ['27010501', '27010801', '99123101'])
      assert.ok(!isOfDay(number, start), number);
  }
  assert.ok(isOfDay('27010101', '2027-01-01T18:00:00Z'));
  assert.ok(isOfDay('26123101', '2026-12-31T18:00:00Z'));
  assert.throws(() => isOfDay(build, undefined));
});

test('off and absent pins stop even a valid request, and both engine layers are pinned', () => {
  const bytes = Buffer.from('example');
  const engine = {
    commit: source,
    target: 'darwin-arm64',
    size: bytes.length,
    sha256: sha256(bytes),
    lumenFormat: '23',
    version: '0.8.0',
  };
  const encryptedEngine = { size: 8, sha256: 'f'.repeat(64) };
  const check = (changes) =>
    requirePolicy(
      JSON.stringify({ enabled: true, engine, encryptedEngine, ...changes })
    );
  check({});
  for (const wrong of [
    { enabled: false },
    { engine: null },
    { encryptedEngine: null },
    { encryptedEngine: { size: 2, sha256: '' } },
    ...[
      { size: 0 },
      { commit: '' },
      { version: '' },
      { sha256: '' },
      { target: 'darwin-x64' },
      { lumenFormat: '22' },
    ].map((fields) => ({ engine: { ...engine, ...fields } })),
  ])
    assert.throws(() => check(wrong));
  const frame = (record) =>
    Buffer.concat([Buffer.from(JSON.stringify(record) + '\n'), bytes]);
  assert.deepEqual(engineIn(frame(engine), engine), bytes);
  for (const changes of [
    { commit: tree },
    { size: 1 },
    { target: 'linux-x64' },
    { sha256: encryptedEngine.sha256 },
  ])
    assert.throws(() => engineIn(frame({ ...engine, ...changes }), engine));
  assert.throws(() => engineIn(Buffer.concat([frame(engine), bytes]), engine));
});

test('the app names the version of its pinned engine, never its commit', () => {
  // Read from the package at this commit. A new pin needs both again.
  assert.deepEqual(
    [engine.commit, versionOfEngine()],
    ['38c0cf224a1b303787b1b5ad70960aab55b05f1a', '0.7.3']
  );
  for (const version of [undefined, source, '0.8', 'v0.8.0'])
    assert.throws(() => versionOfEngine({ ...engine, version }));
  // The note is written once and read back from the finished app.
  for (const file of ['make.mjs', 'audit.mjs']) {
    const text = readFileSync(join(import.meta.dirname, file), 'utf8');
    assert.match(text, /engine: versionOfEngine\(/u);
    assert.doesNotMatch(text, /engine: engine\.commit/u);
  }
});

/** A run of the day before, which failed. */
const prior = {
  ...own,
  id: 14,
  run_number: 4,
  created_at: '2027-01-06T01:30:00Z',
  display_title: titleOf({ source, build: '27010601' }),
  conclusion: 'failure',
};
const record = told('27010601', '2027-01-06');
const checkRuns = (
  rows,
  { changes = {}, earlier = [], count, first, keptBack, offers } = {}
) =>
  assertRuns(
    request,
    env,
    (path) => {
      if (path === 'actions/runs/15') return { ...own, ...changes };
      if (path === 'actions/runs/14/attempts/1') return first;
      if (path.startsWith('contents/'))
        return {
          type: 'file',
          encoding: 'base64',
          content: Buffer.from(
            JSON.stringify({ news: newsOf(record) })
          ).toString('base64'),
        };
      return { workflow_runs: rows, total_count: count ?? rows.length };
    },
    earlier,
    { keptBack, offers }
  );

test('only this first dispatch, with a higher number than every one used', () => {
  checkRuns([prior, own]);
  for (const changes of [
    { id: 1 },
    { run_attempt: 2 },
    { head_sha: tree },
    { head_branch: 'other' },
    { path: 'other' },
    { event: 'push' },
    { repository: { full_name: 'else' } },
    { actor: { login: 'else' } },
    { triggering_actor: { login: 'else' } },
    { display_title: 'other' },
    { created_at: '2027-01-09T01:30:00Z' },
    { created_at: undefined },
  ])
    assert.throws(() => checkRuns([prior, own], { changes }));
  const earlierToday = { ...prior, created_at: own.created_at };
  for (const rows of [
    [],
    [prior],
    [prior, prior, own],
    // The same number, and a higher one of the same day.
    ...[build, '27010702'].map((number) => [
      { ...earlierToday, display_title: titleOf({ source, build: number }) },
      own,
    ]),
    [own, { ...own, id: 16, run_number: 6 }],
  ])
    assert.throws(() => checkRuns(rows));
  assert.throws(() => checkRuns([prior, own], { count: 3 }));
});

test('a finished build needs its history, with the words of its approval', () => {
  const rows = [{ ...prior, conclusion: 'success' }, own];
  checkRuns(rows, { earlier: [record] });
  assert.throws(() => checkRuns(rows), /missing in history/u);
  const other = { ...record, changes: told('27010602', '2027-01-06').changes };
  assert.throws(() => checkRuns(rows, { earlier: [other] }), /other words/u);
});

test('with the public offers, a build that is not among them was never offered', () => {
  const rows = [{ ...prior, conclusion: 'success' }, own];
  const offers = { releases: [], blocked: [] };
  const before = [{ number: '27010601', source, signed: true }];
  assert.deepEqual(checkRuns(rows, { offers }), before);
  // An offered one has its words in the list, and no approval has to name them.
  const other = { ...record, changes: told('27010602', '2027-01-06').changes };
  offers.releases.push({ build: 27010601 });
  checkRuns(rows, { offers, earlier: [other] });
  const same = [
    {
      ...rows[0],
      created_at: own.created_at,
      display_title: own.display_title,
    },
    own,
  ];
  assert.throws(() => checkRuns(same, { offers }), /already used/u);
});

test('a signed build that nobody got needs no history, and its number stays used', () => {
  const rows = [{ ...prior, conclusion: 'success' }, own];
  const keptBack = new Map([['27010601', prior.id]]);
  checkRuns(rows, { keptBack });
  // Another run with that number, or another number, still needs its history.
  for (const other of [
    new Map([['27010601', 13]]),
    new Map([['27010602', prior.id]]),
  ])
    assert.throws(
      () => checkRuns(rows, { keptBack: other }),
      /missing in history/u
    );
  assert.throws(
    () => checkRuns(rows, { keptBack, earlier: [record] }),
    /kept or taken back/u
  );
  const used = titleOf({ source, build });
  assert.throws(
    () =>
      checkRuns(
        [{ ...rows[0], created_at: own.created_at, display_title: used }, own],
        { keptBack: new Map([[build, prior.id]]) }
      ),
    /already used/u
  );
});

test('starting a finished run again does not hide that its build is missing', () => {
  const tried = { ...prior, run_attempt: 1, status: 'completed' };
  const done = { ...tried, conclusion: 'success' };
  // The second try is refused, or still open.
  for (const conclusion of ['failure', 'cancelled', null]) {
    const rows = [{ ...prior, run_attempt: 2, conclusion }, own];
    assert.throws(
      () => checkRuns(rows, { first: done }),
      /missing in history/u
    );
    checkRuns(rows, { first: done, earlier: [record] });
    // A build that failed the first time was never told, so none is missing.
    checkRuns(rows, { first: tried });
    for (const wrong of [
      undefined,
      { ...tried, id: 13 },
      { ...tried, run_attempt: 2 },
      { ...tried, status: 'in_progress' },
    ])
      assert.throws(() => checkRuns(rows, { first: wrong }));
  }
  for (const run_attempt of [undefined, 0, '1'])
    assert.throws(() => checkRuns([{ ...prior, run_attempt }, own]));
});

test('a start that was refused uses no number and blocks nobody', () => {
  const far = titleOf({ source, build: '99123101' });
  const later = titleOf({ source, build: '27010799' });
  const today = { ...prior, created_at: own.created_at };
  for (const refused of [
    // By somebody else, also with a number that fits the day.
    { ...today, actor: { login: 'else' }, display_title: far },
    { ...today, actor: { login: 'else' }, display_title: later },
    // By the right person with a day that is far away.
    { ...today, display_title: far },
    { ...today, display_title: 'nightly-sign 1 main' },
  ]) {
    checkRuns([refused, own]);
    // It can't have finished. If it says so, something is wrong.
    assert.throws(
      () => checkRuns([{ ...refused, conclusion: 'success' }, own]),
      /wrongly let in/u
    );
  }
  // Trying again as somebody else doesn't free a number.
  const again = { ...today, triggering_actor: { login: 'else' } };
  assert.throws(() => checkRuns([{ ...again, display_title: later }, own]));
});

test('deleted runs block nothing, and history still keeps their numbers', () => {
  checkRuns([own]);
  checkRuns([own], { earlier: [record] });
  for (const number of [build, '27010702'])
    assert.throws(
      () => checkRuns([own], { earlier: [told(number, '2027-01-07')] }),
      /already told/u
    );
});

test('the zip and the disk image travel together, and nothing else opens', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'nightly-finished-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const at = (...names) => join(folder, ...names);
  for (const name of FINISHED) writeFileSync(at(name), name);
  packFinished(folder, at('good.tar'));
  mkdirSync(at('open'));
  openFinished(at('good.tar'), at('open'));
  assert.deepEqual(readdirSync(at('open')).sort(), [...FINISHED].sort());
  for (const name of FINISHED)
    assert.equal(readFileSync(at('open', name), 'utf8'), name);
  // A file that is there already stays as it is.
  writeFileSync(at('open', FINISHED[0]), 'mine');
  try {
    openFinished(at('good.tar'), at('open'));
  } catch {}
  assert.equal(readFileSync(at('open', FINISHED[0]), 'utf8'), 'mine');

  const pack = (name, ...files) =>
    execFileSync('/usr/bin/tar', ['-cf', at(name), '-C', folder, ...files]);
  writeFileSync(at('more'), 'more');
  pack('one.tar', FINISHED[0]);
  pack('more.tar', ...FINISHED, 'more');
  pack('turned.tar', ...FINISHED.toReversed());
  rmSync(at(FINISHED[1]));
  symlinkSync('/etc/hosts', at(FINISHED[1]));
  pack('link.tar', ...FINISHED);
  rmSync(at(FINISHED[1]));
  linkSync(at(FINISHED[0]), at(FINISHED[1]));
  pack('hard.tar', ...FINISHED);
  for (const name of ['one', 'more', 'turned', 'link', 'hard']) {
    const into = at('into-' + name);
    mkdirSync(into);
    assert.throws(() => openFinished(at(name + '.tar'), into), name);
    assert.deepEqual(readdirSync(into), [], name);
  }
});

test('Nightly cannot use another app’s storage, scheme, updater or channel', () => {
  const fields = {
    PRODUCT_NAME: "'Tuturuuu (Nightly)'",
    BUNDLE_ID: "'com.tuturuuu.desktop.nightly'",
    PROTOCOL_SCHEME: "'com.tuturuuu.desktop.nightly'",
    DATA_NAME: "'Tuturuuu Nightly'",
    SWITCHED_DATA_NAME: "'Tuturuuu Nightly Test'",
    UPDATE_RELEASES_URL: "'https://tuturuuu.com/desktop/nightly/'",
    UPDATE_FEED_URL: '`${UPDATE_RELEASES_URL}latest/releases.json`',
    DOWNLOAD_URL: 'UPDATE_RELEASES_URL',
    BROWSER_SIGN_IN_READY: 'false',
  };
  const render = (obj) =>
    Object.entries(obj)
      .map(([key, value]) => 'export const ' + key + ' = ' + value + ';')
      .join('\n');
  assertConfig(render(fields));
  for (const key of Object.keys(fields))
    assert.throws(() => assertConfig(render({ ...fields, [key]: 'null' })));
  const files = {
    'dist/main/main.js': "'./no-dev.js' setAsDefaultProtocolClient",
    'dist/main/lumen-start.js': '  keychain: isPackaged,',
    'dist/shared/news/entries.js': "export const CHANNEL = 'nightly';",
  };
  assertNightly((file) => files[file]);
  for (const path of Object.keys(files))
    assert.throws(() =>
      assertNightly((file) => (file === path ? '' : files[file]))
    );
  assert.throws(() =>
    assertEngineRecord({ TuturuuuEngineSHA256: source }, 'built')
  );
});
test('an unknown or missing file stops the signer', () => {
  const module =
    'node_modules/better-sqlite3-multiple-ciphers/prebuilds/darwin-arm64.node';
  const files = [
    ...electronFiles(),
    'Contents/Resources/LICENSE.electron.txt',
    'Contents/Resources/LICENSES.chromium.html',
    'Contents/Resources/app.asar',
    `Contents/Resources/app.asar.unpacked/${module}`,
    'Contents/Resources/icon.icns',
    'Contents/Resources/lumen/guardian.cjs',
  ];
  assert.ok(files.includes('Contents/MacOS/Tuturuuu (Nightly)'));
  assert.ok(!files.some((path) => path.includes('Canary')));
  const program = 'Contents/Resources/lumen/lumen';
  const seals = [
    'Contents',
    'Contents/Frameworks/Squirrel.framework/Versions/A',
    'Contents/Frameworks/Tuturuuu (Nightly) Helper (GPU).app/Contents',
  ].map((folder) => `${folder}/_CodeSignature/CodeResources`);
  const ticket = 'Contents/CodeResources';
  assertKnown([...files, ...seals], 'built');
  assertKnown([...files, program, ...seals], 'whole');
  assertKnown([...files, program, ...seals, ticket], 'signed');
  for (const [found, phase] of [
    [[...files, program], 'built'],
    [files, 'whole'],
    [[...files, program, 'Contents/Helpers/extra'], 'whole'],
    [[...files, program, ticket], 'whole'],
    [[...files, 'Contents/Helpers/_CodeSignature/CodeResources'], 'built'],
    [[...files, 'Contents/_CodeSignature/CodeDirectory'], 'built'],
    [files.slice(1), 'built'],
  ])
    assert.throws(() => assertKnown(found, phase));
});
test('every program inside keeps the name that belongs to it', async () => {
  assertNames(NAMES);
  const helper = 'Contents/Frameworks/Tuturuuu (Nightly) Helper.app';
  assert.equal(NAMES.get(helper), 'com.tuturuuu.desktop.nightly.helper');
  for (const [path, name] of [
    [helper, 'com.tuturuuu.desktop.canary'],
    [helper, 'com.tuturuuu.desktop'],
    [helper, IDENTIFIER],
    [`Contents/Frameworks/Mantle.framework`, 'com.tuturuuu.desktop.canary'],
    ['Contents/Helpers/extra', 'extra'],
  ])
    assert.throws(() => assertNames(new Map([...NAMES, [path, name]])));
  const less = new Map(NAMES);
  less.delete(helper);
  assert.throws(() => assertNames(less));
  // Only without a certificate, and only behind a name without a dot.
  const numbered = (path) =>
    new Map([...NAMES, [path, `${NAMES.get(path)}-${source}`]]);
  const shipIt =
    'Contents/Frameworks/Squirrel.framework/Versions/A/Resources/ShipIt';
  assertNames(numbered(shipIt), true);
  assert.throws(() => assertNames(numbered(shipIt)));
  assert.throws(() => assertNames(numbered(helper), true));
});

test('the version of a Nightly has the form that installed copies accept', () => {
  // The app has a test that it takes each of these after the one before.
  for (const build of ['27010101', '27010102', '27123199', '28010101'])
    assert.equal(versionOf({ build }), `1.1.${build}`);
});
