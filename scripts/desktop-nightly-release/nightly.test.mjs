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
  WORKFLOW,
  isOfDay,
  titleOf,
  sha256,
  versionOf,
} from './contract.mjs';
import { assertLock, assertRuns, decide, signers } from './approval.mjs';
import { requirePolicy, versionOfEngine } from './engine-pin.mjs';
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

const source = 'a'.repeat(40);
const tree = 'b'.repeat(40);
const build = '27010701';
const env = {
  NIGHTLY_BUILD: build,
  NIGHTLY_SOURCE_SHA: source,
  GITHUB_RUN_ID: '15',
  GITHUB_SHA: 'c'.repeat(40),
};
const request = { source, build };
const at = '2027-01-07T01:00:00Z';
/** What people were told with a build, and what its approval says about it. */
const told = (number, day) => ({
  version: '1.1.' + number,
  number: Number(number),
  at: day + 'T01:00:00Z',
  changes: [
    {
      id: 'search-' + number,
      about: 'tuturuuu',
      kind: 'better',
      text: { en: 'Search ' + number, vi: 'Tìm kiếm ' + number },
    },
  ],
});
const newsOf = (record) => ({
  version: record.version,
  at: record.at,
  ids: record.changes.map(({ id }) => id),
  sha256: sha256(JSON.stringify(record)),
});
const news = newsOf(told(build, '2027-01-07'));
const approval = {
  schema: 1,
  kind: 'nightly-sign',
  app: IDENTIFIER,
  architecture: 'arm64',
  source_sha: source,
  source_tree: tree,
  build,
  sign: true,
  publish: false,
  news,
  valid_from: at,
  until: '2027-01-08T01:00:00Z',
  reviews: [{ reviewer: 'reader', result: 'yes', source_sha: source }],
};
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

test('the app is built for the version that its engine says, never for a commit', () => {
  assert.equal(versionOfEngine(), '0.7.0');
  const known = { commit: source, sha256: 'a'.repeat(64), size: 7 };
  assert.equal(versionOfEngine(known, { ...known, name: '0.8.0' }), '0.8.0');
  for (const changes of [
    { commit: tree },
    { sha256: 'b'.repeat(64) },
    { size: 8 },
    { name: source },
    { name: undefined },
  ])
    assert.throws(() =>
      versionOfEngine(known, { ...known, name: '0.8.0', ...changes })
    );
  // The note is written once and read back from the finished app.
  for (const file of ['make.mjs', 'audit.mjs']) {
    const text = readFileSync(join(import.meta.dirname, file), 'utf8');
    assert.match(text, /engine: versionOfEngine\(/u);
    assert.doesNotMatch(text, /engine: engine\.commit/u);
  }
});

const own = {
  id: 15,
  run_number: 5,
  run_attempt: 1,
  head_sha: env.GITHUB_SHA,
  head_branch: 'main',
  path: '.github/workflows/' + WORKFLOW,
  event: 'workflow_dispatch',
  repository: { full_name: 'tutur3u/platform' },
  actor: { login: 'vhpx' },
  triggering_actor: { login: 'vhpx' },
  created_at: '2027-01-07T01:30:00Z',
  display_title: titleOf(request),
};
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
  { changes = {}, earlier = [], count, first, keptBack } = {}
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
    keptBack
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

test('one changed answer about the commit, main, its files or the lock refuses the run', () => {
  const policy = 'scripts/desktop-nightly-release/policy.json';
  const approved = `scripts/desktop-nightly-release/approvals/${build}.json`;
  const workflow = '.github/workflows/' + WORKFLOW;
  const now = Date.now();
  const time = (hours) =>
    new Date(now + hours * 3600_000).toISOString().replace(/\.\d+Z$/u, 'Z');
  const pin = {
    size: 7,
    sha256: 'd'.repeat(64),
    commit: source,
    target: 'darwin-arm64',
    lumenFormat: '23',
  };
  const locked = (jobs) =>
    'jobs:\n' +
    jobs
      .map(
        (job) =>
          `  ${job}:\n    concurrency:\n      group: desktop-developer-id\n      queue: max\n`
      )
      .join('');
  const setup = () => ({
    proof: { ok: true, source, dispatch: env.GITHUB_SHA },
    commit: { sha: source, tree: { sha: tree } },
    files: {
      [policy]: JSON.stringify({
        enabled: true,
        engine: pin,
        encryptedEngine: pin,
      }),
      [approved]: JSON.stringify({
        ...approval,
        valid_from: time(-1),
        until: time(1),
      }),
      ...Object.fromEntries(
        Object.entries(signers).map(([name, jobs]) => [
          '.github/workflows/' + name,
          locked(jobs),
        ])
      ),
    },
    // What GitHub has, by path and commit, where it differs from this checkout.
    elsewhere: {},
  });
  const run = (change = () => {}) => {
    const state = setup();
    change(state);
    decide(env, {
      prove: () => state.proof,
      file: (path) => {
        if (!Object.hasOwn(state.files, path)) throw new Error('No file');
        return state.files[path];
      },
      history: () => [],
      read(path) {
        if (path === 'actions/runs/15') return own;
        if (path.startsWith('actions/workflows/'))
          return { workflow_runs: [own], total_count: 1 };
        if (path === 'git/commits/' + source) return state.commit;
        const key = path.replace('contents/', '');
        const text = state.elsewhere[key] ?? state.files[key.split('?')[0]];
        return {
          type: 'file',
          encoding: 'base64',
          content: Buffer.from(text).toString('base64'),
        };
      },
    });
  };
  run();
  const rewrite = (path, changes) => (state) => {
    state.files[path] = JSON.stringify({
      ...JSON.parse(state.files[path]),
      ...changes,
    });
  };
  for (const change of [
    rewrite(policy, { enabled: false }),
    rewrite(policy, { engine: null }),
    rewrite(policy, { encryptedEngine: null }),
    // Such as one that ended while the job waited for the certificate.
    rewrite(approved, { until: time(-0.5) }),
    rewrite(approved, { valid_from: time(0.5) }),
    rewrite(approved, { until: time(24) }),
    (state) => delete state.files[approved],
    (state) => (state.proof.ok = false),
    (state) => (state.proof.source = tree),
    (state) => (state.proof.dispatch = tree),
    (state) => (state.commit.sha = tree),
    (state) => (state.commit.tree.sha = source),
    (state) => (state.elsewhere[`${workflow}?ref=${source}`] = 'other'),
    ...[policy, approved, workflow].map(
      (path) => (state) => (state.elsewhere[path + '?ref=main'] = 'other')
    ),
    ...Object.keys(signers).map((name) => (state) => {
      const path = '.github/workflows/' + name;
      state.files[path] = state.files[path].replace('queue: max', '');
    }),
  ])
    assert.throws(() => run(change));
});

test('the manual workflow locks its signer and only transfers encrypted files', () => {
  const folder = join(import.meta.dirname, '../../.github/workflows');
  const read = (name) => readFileSync(join(folder, name), 'utf8');
  const yaml = read(WORKFLOW);
  assert.deepEqual(
    readdirSync(folder)
      .filter((name) =>
        read(name).includes('secrets.MACOS_CERTIFICATE_P12_B64')
      )
      .sort(),
    Object.keys(signers).sort()
  );
  assertLock(yaml, 'sign');
  for (const token of ['queue: max', 'group: desktop-developer-id', '  sign:'])
    assert.throws(() => assertLock(yaml.replaceAll(token, 'other'), 'sign'));
  assert.doesNotMatch(
    yaml,
    /\bwrite\b|actions\/cache|workflow_call|pull_request|^  (?:schedule|push):/mu
  );
  for (const match of yaml.matchAll(/uses: (.+)/gu))
    assert.match(match[1], /@[0-9a-f]{40}(?: |$)/u);
  const unsigned = yaml.split('\n  build:\n')[1].split('\n  sign:\n')[0];
  assert.doesNotMatch(unsigned, /secrets\.|environment:|github.token/u);
  const signer = yaml.split('\n  sign:\n')[1].split('\n  verify:\n')[0];
  assert.doesNotMatch(signer, /bun install|inputs.source_sha/u);
  assert.match(
    signer,
    /approval.mjs check[\s\S]+secrets.NIGHTLY_ENGINE_URL[\s\S]+approval.mjs check[\s\S]+secrets.MACOS_CERTIFICATE_P12_B64[\s\S]+approval.mjs check[\s\S]+lock-signed/u
  );
  assert.equal(yaml.match(/path: .*\.age$/gmu)?.length, 2);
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
