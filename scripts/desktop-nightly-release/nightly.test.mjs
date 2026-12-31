import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertApproval,
  assertNews,
  requestFrom,
  IDENTIFIER,
  WORKFLOW,
  titleOf,
  sha256,
} from './contract.mjs';
import { assertLock, assertRuns, decide, signers } from './approval.mjs';
import { requirePolicy } from './engine-pin.mjs';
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
const change = {
  id: 'search',
  about: 'tuturuuu',
  kind: 'better',
  text: { en: 'Search finds more files.', vi: 'Tìm kiếm được nhiều tệp hơn.' },
};
const news = { version: '1.1.0', at, number: Number(build), changes: [change] };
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
  ])
    assert.throws(() => check(wrong));
  for (const time of ['2027-01-07T00:59:59Z', approval.until])
    assert.throws(() => check({}, time));
});

test('mixed, missing, reused and formatted news cannot stand for a fresh bilingual line', () => {
  assertNews(news, build);
  for (const text of [
    {},
    { en: 'English' },
    { vi: 'Tiếng Việt' },
    { en: 'same', vi: 'same' },
    ...[
      '',
      ' ',
      '\n',
      '**Heading**',
      '<b>',
      '[x](https://example.com)',
      'Hello\nthere',
    ].map((en) => ({ ...change.text, en })),
  ])
    assert.throws(() =>
      assertNews({ ...news, changes: [{ ...change, text }] }, build)
    );
  for (const invalid of [
    { number: 1 },
    { version: '' },
    { changes: [] },
    { changes: [{ ...change, id: 'small-1' }] },
  ])
    assert.throws(() => assertNews({ ...news, ...invalid }, build));
  for (const prior of [
    change,
    { ...change, id: 'one', text: { ...change.text, vi: 'Khác' } },
    { ...change, id: 'two', text: { ...change.text, en: 'Other' } },
  ])
    assert.throws(() => assertNews(news, build, [{ changes: [prior] }]));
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

test('only this first dispatch, with complete history and a strictly higher build', () => {
  const own = {
    id: 15,
    run_number: 2,
    run_attempt: 1,
    head_sha: env.GITHUB_SHA,
    head_branch: 'main',
    path: '.github/workflows/' + WORKFLOW,
    event: 'workflow_dispatch',
    repository: { full_name: 'tutur3u/platform' },
    actor: { login: 'vhpx' },
    triggering_actor: { login: 'vhpx' },
    display_title: titleOf(request),
  };
  const prior = {
    ...own,
    id: 14,
    run_number: 1,
    display_title: titleOf({ source, build: '27010601' }),
    conclusion: 'failure',
  };
  const check = (changes = {}, rows = [prior, own], count = 2) =>
    assertRuns(
      request,
      env,
      (path) =>
        path === 'actions/runs/15'
          ? { ...own, ...changes }
          : { workflow_runs: rows, total_count: count },
      [news]
    );
  check();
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
  ])
    assert.throws(() => check(changes));
  for (const rows of [
    [own],
    [prior, prior],
    [{ ...prior, conclusion: 'success' }, own],
    ...[build, '27010702'].map((number) => [
      { ...prior, display_title: titleOf({ source, build: number }) },
      own,
    ]),
  ])
    assert.throws(() => check({}, rows));
  assert.throws(() => check({}, [prior, own], 3));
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
  const own = {
    id: 15,
    run_number: 1,
    run_attempt: 1,
    head_sha: env.GITHUB_SHA,
    head_branch: 'main',
    path: workflow,
    event: 'workflow_dispatch',
    repository: { full_name: 'tutur3u/platform' },
    actor: { login: 'vhpx' },
    triggering_actor: { login: 'vhpx' },
    display_title: titleOf(request),
  };
  const run = (change = () => {}) => {
    const state = setup();
    change(state);
    decide(env, {
      prove: () => state.proof,
      file: (path) => {
        if (!Object.hasOwn(state.files, path)) throw new Error('No file');
        return state.files[path];
      },
      history: () => [news],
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
