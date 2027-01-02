import assert from 'node:assert/strict';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { sharedInputs } from '../desktop-canary/prepare.mjs';
import { assertSignedEntitlements } from '../desktop-deployment/sign-macos.mjs';
import {
  assertAlone,
  assertFirstUse,
  assertSource,
  assertStillApproved,
  decide,
  SIGNERS,
} from './approval.mjs';
import {
  assertArchive,
  assertConfig,
  assertDev,
  assertEngineRecord,
  assertInfo,
  assertKnown,
  electronFiles,
  ENGINE_ENTITLEMENTS,
  ENTITLEMENTS,
  ruleOf,
} from './audit.mjs';
import {
  assertApproval,
  ENGINE_IDENTIFIER,
  IDENTIFIER,
  requestFrom,
  sha256,
  titleOf,
  WORKFLOW,
} from './contract.mjs';
import { engine } from './engine-pin.mjs';
import { CHANGES, make } from './make.mjs';
import {
  assertFutureNames,
  assertNames,
  futureNames,
  NAMES,
  nestedIn,
} from './names.mjs';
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

test('it never signs while another run signs or may still sign', async () => {
  const read =
    (jobs, { workflow = '', status = 'in_progress', event } = {}) =>
    async (path) => {
      if (path.includes('/jobs')) return { jobs, total_count: jobs.length };
      const found =
        path.includes(`/${workflow}`) && path.includes(`status=${status}&`);
      const runs = found ? [{ id: 1, event }] : [];
      return { workflow_runs: runs, total_count: runs.length };
    };
  const job = (name, status) => ({ name, status });
  const canary = { workflow: 'desktop-nightly-release.yaml' };
  const stable = { workflow: 'desktop-stable-one-off.yaml' };
  const skipped = job('Sign and notarize the Mac app', 'completed');
  await assertAlone(read([], { workflow: 'none' }));
  // Signed already, and only waiting for something else.
  await assertAlone(read([skipped, job('canary-sign', 'completed')], canary));
  await assertAlone(read([], { ...canary, event: 'pull_request' }));
  for (const [jobs, run] of [
    [[skipped, job('canary-sign', 'in_progress')], canary],
    [[skipped, job('canary-sign', 'queued')], canary],
    [[skipped, job('signed-keychain-trial', 'waiting')], canary],
    [[skipped, job('canary-build', 'in_progress')], canary],
    [[job('canary-sign', 'completed')], canary],
    [
      [
        job('Sign and notarize (release)', 'completed'),
        job('Sign and notarize (successor)', 'in_progress'),
      ],
      stable,
    ],
    [[job('Find the approval', 'completed')], { ...stable, status: 'waiting' }],
    [[], { ...stable, status: 'queued' }],
    [[], { ...stable, status: 'pending' }],
    [[], { ...stable, status: 'requested' }],
    [[], { workflow: 'desktop-beta.yaml' }],
    [
      [job('sign', 'in_progress')],
      { workflow: 'desktop-stable-promotion.yaml' },
    ],
    [[], { workflow: 'lumen-release.yaml' }],
    [[], { workflow: 'lumen-linux-release.yaml' }],
  ])
    await assert.rejects(assertAlone(read(jobs, run)), /Another app/u);
  // An answer with something missing, and none at all.
  await assert.rejects(
    assertAlone(async () => ({ workflow_runs: [], total_count: 1 }))
  );
  await assert.rejects(assertAlone(async () => ({})));
});

test('it knows every workflow that has the certificate', () => {
  const folder = join(import.meta.dirname, '../../.github/workflows');
  const found = readdirSync(folder).filter((name) =>
    readFileSync(join(folder, name), 'utf8').includes(
      'secrets.MACOS_CERTIFICATE_P12_B64'
    )
  );
  assert.deepEqual(found.sort(), [WORKFLOW, ...Object.keys(SIGNERS)].sort());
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
  const seals = [
    'Contents',
    'Contents/Frameworks/Squirrel.framework/Versions/A',
    'Contents/Frameworks/Tuturuuu (Dev) Helper (GPU).app/Contents',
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

test('every program inside keeps the name that belongs to it', async () => {
  assertNames(NAMES);
  const helper = 'Contents/Frameworks/Tuturuuu (Dev) Helper.app';
  assert.equal(NAMES.get(helper), 'com.tuturuuu.desktop.dev.helper');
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

  const app = mkdtempSync(join(tmpdir(), 'dev-names-'));
  try {
    const program = Buffer.from('cffaedfe0c000001', 'hex');
    for (const path of [...NAMES.keys()].filter(
      (name) => !/\.(?:app|framework)$/u.test(name)
    )) {
      mkdirSync(dirname(join(app, path)), { recursive: true });
      writeFileSync(join(app, path), program);
    }
    writeFileSync(join(app, 'Contents/Resources/icon.icns'), 'icon');
    assert.deepEqual((await nestedIn(app)).sort(), [...NAMES.keys()].sort());
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test(
  'macOS itself would give a helper the name of Canary, and this stops it',
  { skip: process.platform !== 'darwin' },
  async () => {
    const app = mkdtempSync(join(tmpdir(), 'dev-canary-'));
    try {
      const contents = join(
        app,
        'Contents/Frameworks/Tuturuuu (Dev) Helper.app/Contents'
      );
      mkdirSync(join(contents, 'MacOS'), { recursive: true });
      copyFileSync(
        process.execPath,
        join(contents, 'MacOS/Tuturuuu (Dev) Helper')
      );
      writeFileSync(
        join(contents, 'Info.plist'),
        '<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.tuturuuu.desktop.canary</string><key>CFBundleExecutable</key><string>Tuturuuu (Dev) Helper</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>'
      );
      assert.deepEqual(
        [...(await futureNames(app)).values()],
        ['com.tuturuuu.desktop.canary', 'com.tuturuuu.desktop.canary']
      );
      await assert.rejects(assertFutureNames(app));
    } finally {
      rmSync(app, { recursive: true, force: true });
    }
  }
);

test('Dev is not signed with any Keychain group', () => {
  const xml = (group) =>
    `<plist version="1.0"><dict><key>keychain-access-groups</key><array><string>${group}</string></array></dict></plist>`;
  for (const group of [
    '8H6TTBD6T8.*',
    '8H6TTBD6T8.com.tuturuuu.desktop',
    '8H6TTBD6T8.com.tuturuuu.desktop.canary',
    'ABCDE12345.com.example',
  ])
    assert.throws(() => assertSignedEntitlements(xml(group)), /Restricted/u);
  for (const file of [ENTITLEMENTS, ENGINE_ENTITLEMENTS])
    assert.doesNotMatch(
      readFileSync(file, 'utf8'),
      /keychain|application-identifier/u
    );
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
  // These tests run there, and they read the workflows.
  assert.match(
    build,
    /path: tools\n +sparse-checkout: \|\n +\.github\/workflows\n/u
  );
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
    // The licences stand in a folder with the name of the build output.
    write(`${app}/pages/release/notices.ts`, 'licences');
    write(`${app}/release/old.zip`, 'built before');
    const made = join(folder, 'made');
    await make(from, made, request);
    assert.ok(existsSync(join(made, app, 'pages/release/notices.ts')));
    assert.ok(!existsSync(join(made, app, 'release')));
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
