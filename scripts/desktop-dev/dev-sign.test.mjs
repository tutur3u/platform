import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { sharedInputs } from '../desktop-canary/prepare.mjs';
import {
  assertAlone,
  assertFirstUse,
  assertSource,
  assertStillApproved,
  decide,
} from './approval.mjs';
import {
  assertArchive,
  assertConfig,
  assertDev,
  assertEngineRecord,
  assertInfo,
  assertKnown,
  electronFiles,
  ruleOf,
} from './audit.mjs';
import {
  assertApproval,
  ENGINE_IDENTIFIER,
  IDENTIFIER,
  requestFrom,
  sha256,
  titleOf,
} from './contract.mjs';
import { engine } from './engine-pin.mjs';
import { CHANGES, make } from './make.mjs';
import { engineIn } from './transport.mjs';

const source = 'a'.repeat(40);
const tree = 'b'.repeat(40);
const main = 'c'.repeat(40);
const env = {
  DEV_SOURCE_SHA: source,
  DEV_BUILD: '1010',
  GITHUB_RUN_ID: '7',
  GITHUB_SHA: main,
};
const request = requestFrom(env);
const now = Date.parse('2026-12-30T05:00:00Z');
const approval = {
  schema: 1,
  kind: 'dev-sign',
  app: IDENTIFIER,
  architecture: 'arm64',
  source_sha: source,
  source_tree: tree,
  build: '1010',
  sign: true,
  publish: false,
  reviews: [{ reviewer: 'reader', source_sha: source, result: 'yes' }],
  valid_from: '2026-12-30T04:00:00Z',
  until: '2026-12-30T10:00:00Z',
};
const text = JSON.stringify(approval);
const approved = (change, at = now) =>
  assertApproval(JSON.stringify({ ...approval, ...change }), request, at);

test('an input is a full commit and a build number', () => {
  for (const change of [
    { DEV_SOURCE_SHA: source.slice(1) },
    { DEV_SOURCE_SHA: 'main' },
    { DEV_SOURCE_SHA: source.toUpperCase() },
    { DEV_BUILD: '' },
    { DEV_BUILD: '01010' },
    { DEV_BUILD: '1010 x' },
  ])
    assert.throws(() => requestFrom({ ...env, ...change }));
});

test('an approval is for one app, commit and build, and it ends', () => {
  assert.equal(approved({}), tree);
  for (const change of [
    { app: 'com.tuturuuu.desktop' },
    { app: 'com.tuturuuu.desktop.canary' },
    { source_sha: main },
    { source_tree: 'x' },
    { build: '1011' },
    { publish: true },
    { reviews: [] },
    { reviews: [{ reviewer: 'reader', source_sha: main, result: 'yes' }] },
    { reviews: [{ reviewer: 'reader', source_sha: source, result: 'no' }] },
    { until: '2026-12-31T05:00:01Z' },
    { until: '2026-02-30T05:00:00Z' },
    { valid_from: '2026-12-30T05:00:01Z' },
    { extra: true },
  ])
    assert.throws(() => approved(change), JSON.stringify(change));
  assert.throws(() => approved({}, Date.parse(approval.until)));
});

const own = {
  id: 7,
  run_number: 2,
  path: '.github/workflows/desktop-dev-sign.yaml',
  event: 'workflow_dispatch',
  head_branch: 'main',
  head_sha: main,
  run_attempt: 1,
  actor: { login: 'vhpx' },
  triggering_actor: { login: 'vhpx' },
  display_title: titleOf(request),
};
const before = {
  id: 6,
  run_number: 1,
  display_title: `dev-sign 1009 ${source}`,
};
const github = (change = {}) => {
  const answers = {
    'contents/scripts/desktop-dev/approvals/1010.json?ref=main': {
      encoding: 'base64',
      content: Buffer.from(text).toString('base64'),
    },
    [`git/commits/${source}`]: { sha: source, tree: { sha: tree } },
    [`commits/${source}/branches-where-head`]: [
      { name: 'dev/1010', commit: { sha: source } },
    ],
    'actions/runs/7': own,
    'actions/workflows/desktop-dev-sign.yaml/runs?per_page=100&page=1': {
      workflow_runs: [own, before],
    },
    ...change,
  };
  return async (path) => {
    assert.ok(Object.hasOwn(answers, path), path);
    return answers[path];
  };
};

test('a run needs the same approval on main, its commit and a new number', async () => {
  const options = { now: () => now };
  await decide(env, text, { ...options, read: github() });
  const runs =
    'actions/workflows/desktop-dev-sign.yaml/runs?per_page=100&page=1';
  for (const change of [
    {
      'contents/scripts/desktop-dev/approvals/1010.json?ref=main': {
        encoding: 'base64',
        content: Buffer.from(`${text} `).toString('base64'),
      },
    },
    { [`git/commits/${source}`]: { sha: source, tree: { sha: main } } },
    { [`commits/${source}/branches-where-head`]: [] },
    { 'actions/runs/7': { ...own, run_attempt: 2 } },
    { 'actions/runs/7': { ...own, head_branch: 'dev/1010' } },
    { 'actions/runs/7': { ...own, triggering_actor: { login: 'other' } } },
    { 'actions/runs/7': { ...own, display_title: 'dev-sign 1011' } },
    // A used number, also after a failure, and a deleted run.
    {
      [runs]: {
        workflow_runs: [
          own,
          {
            ...before,
            conclusion: 'failure',
            display_title: 'dev-sign 1010 x',
          },
        ],
      },
    },
    { [runs]: { workflow_runs: [own] } },
    { [runs]: { workflow_runs: [before] } },
  ])
    await assert.rejects(
      decide(env, text, { ...options, read: github(change) }),
      JSON.stringify(change)
    );
  // The answer of GitHub took until the approval was over.
  let looks = 0;
  const late = () => (looks++ ? Date.parse(approval.until) : now);
  await assert.rejects(decide(env, text, { read: github(), now: late }));
  for (const check of [
    () => assertStillApproved(text, request, async () => ({})),
    () => assertSource(request, tree, async () => ({})),
    () => assertFirstUse(request, env, async () => ({})),
  ])
    await assert.rejects(check());
});

test('it waits for nobody, but never signs beside another signer', async () => {
  const read = (job) => async (path) =>
    path.includes('/jobs')
      ? { jobs: [job], total_count: 1 }
      : { workflow_runs: [{ id: 1 }], total_count: 1 };
  await assertAlone(read({ name: 'canary-build', status: 'in_progress' }));
  await assertAlone(read({ name: 'canary-sign', status: 'queued' }));
  for (const name of [
    'canary-sign',
    'signed-keychain-trial',
    'Sign and notarize (release)',
    'Sign and notarize the Mac app',
  ])
    await assert.rejects(assertAlone(read({ name, status: 'in_progress' })));
  await assert.rejects(
    assertAlone(async () => ({ workflow_runs: [], total_count: 1 }))
  );
});

const info = {
  CFBundleIdentifier: IDENTIFIER,
  CFBundleName: 'Tuturuuu (Dev)',
  CFBundleExecutable: 'Tuturuuu (Dev)',
  CFBundleIconFile: 'icon.icns',
  TuturuuuBuild: '1010',
  TuturuuuLocalDev: true,
  LumenDataFormat: engine.lumenFormat,
  ElectronSquirrelPreventDowngrades: true,
  LSFileQuarantineEnabled: true,
  CFBundleURLTypes: [{ CFBundleURLSchemes: [IDENTIFIER] }],
  NSAppTransportSecurity: { NSAllowsArbitraryLoads: false },
  ElectronAsarIntegrity: {
    'Resources/app.asar': { algorithm: 'SHA256', hash: tree },
  },
};
const config = {
  BUNDLE_ID: "'com.tuturuuu.desktop.dev'",
  PROTOCOL_SCHEME: "'com.tuturuuu.desktop.dev'",
  PRODUCT_NAME: "'Tuturuuu (Dev)'",
  DATA_NAME: "'Tuturuuu Dev'",
  SWITCHED_DATA_NAME: "'Tuturuuu Dev Test'",
  UPDATE_FEED_URL: 'null',
  BROWSER_SIGN_IN_READY: 'false',
};
const configText = (values) =>
  Object.entries(values)
    .map(([name, value]) => `export const ${name} = ${value};`)
    .join('\n');

test('only the names of Dev pass, without an address for updates', () => {
  assertInfo(info, '1010');
  assertConfig(configText(config));
  for (const change of [
    { CFBundleIdentifier: 'com.tuturuuu.desktop' },
    { CFBundleIdentifier: 'com.tuturuuu.desktop.canary' },
    { CFBundleName: 'Tuturuuu' },
    { TuturuuuBuild: '1009' },
    { CFBundleURLTypes: [{ CFBundleURLSchemes: ['com.tuturuuu.desktop'] }] },
    { NSAppTransportSecurity: { NSAllowsArbitraryLoads: true } },
  ])
    assert.throws(() => assertInfo({ ...info, ...change }, '1010'));
  for (const change of [
    { BUNDLE_ID: "'com.tuturuuu.desktop.canary'" },
    { DATA_NAME: "'Tuturuuu Canary'" },
    { UPDATE_FEED_URL: "'https://example.invalid'" },
    { BROWSER_SIGN_IN_READY: 'true' },
  ])
    assert.throws(() => assertConfig(configText({ ...config, ...change })));
  assert.throws(() =>
    assertConfig(`${configText(config)}\nconst BUNDLE_ID = 'x';`)
  );
  assert.equal(ENGINE_IDENTIFIER, 'com.tuturuuu.desktop.dev.engine');
  assert.match(ruleOf(IDENTIFIER), /identifier "com\.tuturuuu\.desktop\.dev"/u);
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
  assert.ok(files.includes('Contents/MacOS/Tuturuuu (Dev)'));
  assert.ok(!files.some((path) => path.includes('Canary')));
  const program = 'Contents/Resources/lumen/lumen';
  const seal = 'Contents/_CodeSignature/CodeResources';
  assertKnown(files, 'built');
  assertKnown([...files, program], 'whole');
  assertKnown([...files, program, seal], 'signed');
  for (const [found, phase] of [
    [[...files, program], 'built'],
    [files, 'whole'],
    [[...files, program, 'Contents/Helpers/extra'], 'whole'],
    [[...files, program, seal], 'whole'],
    [files.slice(1), 'built'],
  ])
    assert.throws(() => assertKnown(found, phase));
  const inside = [
    { path: module, unpacked: true },
    { path: 'dist/main/main.js', unpacked: false },
  ];
  assertArchive(inside);
  for (const extra of [
    { path: 'dist/extra.node', unpacked: true },
    { path: 'src/main.ts', unpacked: false },
  ])
    assert.throws(() => assertArchive([...inside, extra]));
});

test('the workflow keeps the reviewed commit away from the credentials', () => {
  const file = readFileSync(
    join(import.meta.dirname, '../../.github/workflows/desktop-dev-sign.yaml'),
    'utf8'
  );
  const at = (name) => file.indexOf(`\n  ${name}:\n`);
  const [admit, build, sign] = [
    file.slice(at('admit'), at('build')),
    file.slice(at('build'), at('sign')),
    file.slice(at('sign')),
  ];
  assert.ok(admit && build && sign);
  for (const job of [admit, build]) {
    assert.doesNotMatch(job, /secrets\.|environment:/u);
  }
  assert.doesNotMatch(build, /GH_TOKEN|github\.token|cache@|turbo/iu);
  // Main alone, and nothing of the commit but the finished app.
  assert.doesNotMatch(sign, /ref:|inputs\.source_sha|bun |npm |make\.mjs/u);
  assert.match(sign, /environment: desktop-beta/u);
  assert.doesNotMatch(
    file,
    /contents: write|id-token|self-hosted|gh release|pull_request|schedule:/u
  );
  assert.equal(
    file.split('persist-credentials: false').length,
    file.split('actions/checkout@').length
  );
  const steps = sign.split('\n      - ');
  const index = (part) => steps.findIndex((step) => step.includes(part));
  const first = steps.findIndex((step) => step.includes('secrets.'));
  assert.ok(index('approval.mjs check') > 0 && first > 0);
  assert.ok(index('approval.mjs check') < first);
  assert.ok(index('approval.mjs alone') < index('sign.mjs sign'));
  assert.ok(index('sign.mjs whole') < index('MACOS_CERTIFICATE'));
  // An action by its full commit only.
  for (const [, version] of file.matchAll(/uses: [^@\s]+@(\S+)/gu))
    assert.match(version, /^[a-f0-9]{40}$/u);
});

test('only the pinned engine comes out of its encrypted copy', () => {
  const program = Buffer.from('a program\nof two lines');
  const pin = {
    size: program.length,
    sha256: sha256(program),
    target: 'darwin-arm64',
    commit: source,
  };
  const frame = (record, bytes = program) =>
    Buffer.concat([Buffer.from(`${JSON.stringify(record)}\n`), bytes]);
  assert.deepEqual(engineIn(frame({ ...pin, contract: 1 }), pin), program);
  for (const bad of [
    program,
    frame({ ...pin, commit: main }),
    frame({ ...pin, target: 'darwin-x64' }),
    frame(pin, Buffer.from('b program\nof two lines')),
    frame(pin, Buffer.concat([program, program])),
  ])
    assert.throws(() => engineIn(bad, pin));
});

test('nothing but the signer says which engine the app may start', () => {
  assertEngineRecord(info, 'built');
  assertEngineRecord(info, 'whole');
  for (const phase of ['built', 'whole'])
    assert.throws(() =>
      assertEngineRecord({ ...info, TuturuuuEngineSHA256: tree }, phase)
    );
});

test('the source becomes Dev and nothing else', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'dev-make-'));
  try {
    const from = join(folder, 'source');
    const app = 'apps/desktop/app';
    const write = (path, content) => {
      mkdirSync(dirname(join(from, path)), { recursive: true });
      writeFileSync(join(from, path), content);
    };
    for (const file of sharedInputs) write(file, '');
    write(`${app}/package.json`, '{"version":"0.1.0"}');
    write(
      `${app}/src/shared/build.ts`,
      'export const SOURCE: Source = { commit: null, engine: null, format: null };\n'
    );
    for (const [file, changes] of Object.entries(CHANGES))
      if (file.endsWith('.ts'))
        write(
          `${app}/${file}`,
          [...changes.map(([text]) => text), "'Tuturuuu Nightly'"].join('\n')
        );
    write(
      `${app}/packaging/electron-builder.json`,
      JSON.stringify({
        appId: 'com.tuturuuu.desktop.nightly',
        files: CHANGES['packaging/electron-builder.json'].map(([text]) =>
          JSON.parse(text)
        ),
        mac: { identity: null, extendInfo: {} },
      })
    );
    write(
      'scripts/desktop-canary/template/desktop-canary/news.mjs',
      "import { writeFileSync } from 'node:fs';\nexport const writeNews = async (folder, own, given) => writeFileSync(`${folder}/news.json`, JSON.stringify(given));\n"
    );
    const made = join(folder, 'made');
    await make(from, made, request);
    const read = (path) => readFileSync(join(made, path), 'utf8');
    const config = read(`${app}/src/main/config.ts`);
    assert.match(config, /UPDATE_FEED_URL: string \| null = null;/u);
    assert.match(config, /'Tuturuuu Dev'/u);
    assert.doesNotMatch(config, /nightly/iu);
    assert.match(read(`${app}/src/shared/build.ts`), new RegExp(source, 'u'));
    const builder = JSON.parse(read(`${app}/packaging/electron-builder.json`));
    assert.equal(builder.appId, IDENTIFIER);
    assert.equal(builder.mac.extendInfo.TuturuuuBuild, '1010');
    assert.equal(JSON.parse(read('news.json')).number, 1010);
    // A source that has changed there stops it.
    write(`${app}/src/main/lumen-start.ts`, '    keychain: true,\n');
    await assert.rejects(make(from, join(folder, 'other'), request));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('an app with the rules of another channel is not Dev', () => {
  const files = {
    'dist/main/main.js': "import { plannerRules } from './dev/planner.js';",
    'dist/main/lumen-start.js': '        keychain: false,',
    'dist/shared/news/entries.js': "export const CHANNEL = 'dev';",
  };
  assertDev((name) => files[name]);
  for (const [name, text] of Object.entries({
    'dist/main/main.js': "import { plannerRules } from './no-dev.js';",
    'dist/main/lumen-start.js': '        keychain: isPackaged,',
    'dist/shared/news/entries.js': "export const CHANNEL = 'canary';",
  }))
    assert.throws(() => assertDev((one) => ({ ...files, [name]: text })[one]));
});
