import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { nextDesktopVersion } from './release-version.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const lease = [
  'node',
  join(root, 'scripts/ci/deploy-coordinator-client.mjs'),
  'check',
];
const source = 'a'.repeat(40);
const name = 'Tuturuuu-linux-x64.deb';
const sha256 = createHash('sha256').update('synthetic package').digest('hex');
const pubspec = await readFile(join(root, 'apps/mobile/pubspec.yaml'), 'utf8');
const pubspecVersion = pubspec.match(/^version: (\d+\.\d+\.\d+)\+/m)[1];
// A legacy run-suffixed beta already used the pubspec version.
const history = [
  `desktop-v${pubspecVersion}-19000000000\t${'b'.repeat(40)}\tfalse`,
];
const version = nextDesktopVersion(pubspec, [
  `desktop-v${pubspecVersion}-19000000000`,
]);
const build = '1000001';
const tag = `desktop-v${version}-${build}`;

async function runPublication(
  change = {},
  view = { databaseId: 456 },
  platform = 'linux',
  verification = 'deb-package-verified',
  {
    desktopVersion = version,
    desktopBuild = build,
    releases = history,
    stale = false,
    refuseCreate = false,
    refusePublish = '',
    uncertainEdit = false,
    expected = source,
    tested = sha256,
    evidence = 'c'.repeat(64),
    moved = false,
    requested,
    ref = 'refs/heads/main',
    event = 'workflow_dispatch',
  } = {}
) {
  const name = {
    windows: 'Tuturuuu-windows-x64-setup.exe',
    macos: 'Tuturuuu-macos-universal.dmg',
    linux: 'Tuturuuu-linux-x64.deb',
  }[platform];
  const temp = await mkdtemp(join(tmpdir(), 'desktop-draft-test-'));
  try {
    const directory = join(temp, 'desktop-artifacts');
    await mkdir(directory);
    const output = join(temp, 'output');
    const state = join(temp, 'release-state');
    await writeFile(output, '');
    await writeFile(state, 'absent');
    await writeFile(join(directory, name), 'synthetic package');
    await writeFile(
      join(directory, `verified-${platform}.json`),
      JSON.stringify({
        platform,
        name,
        sha256,
        source,
        run: '123',
        verification,
      })
    );
    const fixture = {
      releases,
      view,
      release: {
        id: 456,
        tag_name: `desktop-v${desktopVersion}-${desktopBuild}`,
        target_commitish: source,
        draft: true,
        prerelease: true,
        assets: [{ name, state: 'uploaded', digest: `sha256:${sha256}` }],
        ...change,
      },
    };
    await writeFile(join(temp, 'fixture.json'), JSON.stringify(fixture));
    // The publisher reaches gh and git through DESKTOP_COMMAND_STUB_ROOT.
    // A direct PATH lookup is a separate fail-closed stub so a missed call
    // site cannot use the real CLI. Windows resolves `gh.cmd`, not a shebang.
    // The ledger recheck runs through the same stub root.
    await writeFile(
      join(temp, 'node.mjs'),
      `import fs from 'node:fs';
import assert from 'node:assert/strict';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.TEST_CALLS, JSON.stringify(['node', ...args]) + '\\n');
if (args[1] === 'check') {
  assert.equal(process.env.DEPLOY_COORDINATOR_MODE, 'enforce');
  assert.equal(process.env.DEPLOY_COORDINATOR_ORIGIN, 'https://deploy.tuturuuu.com');
  assert.equal(process.env.DC_PROJECT, 'desktop-beta');
  assert.equal(process.env.DC_ENVIRONMENT, 'production');
  const draft = fs.readFileSync(process.env.TEST_STATE, 'utf8') === 'draft';
  const refusal = draft ? process.env.TEST_REFUSE_PUBLISH : process.env.TEST_REFUSE_CREATE;
  if (refusal) { console.error('lease refused: ' + refusal); process.exit(1); }
}
if (process.env.TEST_MOVED === 'true' && process.argv.includes('--recheck')) process.exit(1);
if (process.env.TEST_STALE === 'true' && args.includes('--assert-current')) { console.error('stale'); process.exit(1); }
`
    );
    await writeFile(
      join(temp, 'git.mjs'),
      "console.error('direct desktop command lookup is refused');\nprocess.exit(1);\n"
    );
    await writeFile(
      join(temp, 'gh.mjs'),
      `import fs from 'node:fs';
if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || process.env.GH_ENTERPRISE_TOKEN || process.env.GITHUB_ENTERPRISE_TOKEN) {
  console.error('stub received a GitHub token');
  process.exit(2);
}
const args = process.argv.slice(2);
const fixture = JSON.parse(fs.readFileSync(process.env.TEST_FIXTURE, 'utf8'));
fs.appendFileSync(process.env.TEST_CALLS, JSON.stringify(args) + '\\n');
if (args[0] === 'api' && args[1] === '--paginate') { for (const line of fixture.releases) console.log(line); process.exit(0); }
if (args[0] === 'release' && args[1] === 'create') {
  fs.writeFileSync(process.env.TEST_STATE, args.includes('--draft') ? 'draft' : 'public');
  process.exit(0);
}
if (args[0] === 'release' && args[1] === 'view') { console.log(JSON.stringify(fixture.view)); process.exit(0); }
if (args[0] === 'api' && args[1] === 'repos/tutur3u/platform/releases/456') { console.log(JSON.stringify(fixture.release)); process.exit(0); }
if (args[0] === 'release' && args[1] === 'edit') {
  if (args.includes('--draft=false')) fs.writeFileSync(process.env.TEST_STATE, 'public');
  process.exit(process.env.TEST_UNCERTAIN_EDIT === 'true' ? 1 : 0);
}
console.error('gh: Not Found (HTTP 404)'); process.exit(1);
`
    );
    if (process.platform === 'win32') {
      const cmd =
        '@echo off\r\necho direct desktop command lookup is refused 1>&2\r\nexit /b 1\r\n';
      await writeFile(join(temp, 'gh.cmd'), cmd);
      await writeFile(join(temp, 'git.cmd'), cmd);
    } else {
      const shell =
        '#!/bin/sh\necho direct desktop command lookup is refused >&2\nexit 1\n';
      await writeFile(join(temp, 'gh'), shell, { mode: 0o700 });
      await writeFile(join(temp, 'git'), shell, { mode: 0o700 });
    }
    const env = { ...process.env };
    for (const key of [
      'GH_TOKEN',
      'GITHUB_TOKEN',
      'GH_ENTERPRISE_TOKEN',
      'GITHUB_ENTERPRISE_TOKEN',
    ])
      delete env[key];
    const result = spawnSync(
      process.execPath,
      [join(root, 'scripts/desktop-deployment/publish.mjs')],
      {
        cwd: root,
        encoding: 'utf8',
        env: {
          ...env,
          PATH: `${temp}${delimiter}${env.PATH ?? ''}`,
          DESKTOP_COMMAND_STUB_ROOT: temp,
          RUNNER_TEMP: temp,
          EXPECTED_SHA: expected,
          [`TESTED_${platform.toUpperCase()}_SHA256`]: tested,
          BETA_EVIDENCE: evidence,
          GITHUB_EVENT_NAME: event,
          GITHUB_REF: ref,
          GITHUB_REPOSITORY: 'tutur3u/platform',
          GITHUB_SHA: source,
          GITHUB_RUN_ID: '123',
          GITHUB_OUTPUT: output,
          DEPLOY_COORDINATOR_MODE: 'observe',
          DEPLOY_COORDINATOR_ORIGIN: 'https://wrong.invalid',
          DC_PROJECT: 'wrong',
          DC_ENVIRONMENT: 'staging',
          DESKTOP_BETA_PLATFORMS: platform,
          DESKTOP_REQUESTED_PLATFORMS: requested ?? platform,
          DESKTOP_VERSION: desktopVersion,
          DESKTOP_BUILD: desktopBuild,
          TEST_FIXTURE: join(temp, 'fixture.json'),
          TEST_STALE: String(stale),
          TEST_STATE: state,
          TEST_REFUSE_CREATE: refuseCreate ? 'STOP' : '',
          TEST_REFUSE_PUBLISH: refusePublish,
          TEST_UNCERTAIN_EDIT: String(uncertainEdit),
          TEST_MOVED: String(moved),
          TEST_CALLS: join(temp, 'calls.jsonl'),
        },
      }
    );
    const calls = (
      await readFile(join(temp, 'calls.jsonl'), 'utf8').catch(() => '')
    )
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(JSON.parse);
    return {
      result,
      calls,
      output: await readFile(output, 'utf8'),
      state: await readFile(state, 'utf8'),
      notes: await readFile(
        join(temp, 'desktop-release-notes.md'),
        'utf8'
      ).catch(() => ''),
    };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

test('desktop publisher rejects other refs, events and missing evidence before calling gh', async () => {
  for (const options of [
    { expected: 'b'.repeat(40) },
    { evidence: '' },
    { evidence: 'c'.repeat(63) },
    { ref: 'refs/heads/production' },
    { ref: 'refs/heads/Main' },
    { ref: 'refs/heads/other' },
    { ref: 'refs/tags/main' },
    { event: 'push' },
    { event: 'pull_request' },
  ]) {
    const { result, calls } = await runPublication(
      {},
      undefined,
      'linux',
      'deb-package-verified',
      options
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /originate from main/);
    assert.deepEqual(calls, []);
  }
});

test('actual publisher verifies a draft by database ID when tag REST lookup is 404', async () => {
  const { result, calls } = await runPublication();
  assert.equal(result.status, 0, result.stderr);
  assert.ok(
    calls.some(
      (args) => args[0] === 'release' && args[1] === 'view' && args[2] === tag
    )
  );
  assert.ok(
    calls.some(
      (args) =>
        args[0] === 'api' && args[1] === 'repos/tutur3u/platform/releases/456'
    )
  );
  assert.ok(
    !calls.some((args) =>
      args.some((value) => value.includes('/releases/tags/'))
    )
  );
  assert.deepEqual(calls.at(-1), [
    'release',
    'edit',
    tag,
    '--repo',
    'tutur3u/platform',
    '--draft=false',
    '--prerelease',
    '--latest=false',
  ]);
  const create = calls.find(
    (args) => args[0] === 'release' && args[1] === 'create'
  );
  assert.equal(create[2], tag);
  assert.match(create[2], /-1000001$/);
  assert.ok(create.includes(`Tuturuuu ${version} desktop beta`));
  assert.ok(create.includes('--draft'));
  assert.ok(!create.includes('--clobber'));
});

test('publication refuses a missing identity or an existing ledger tag', async () => {
  for (const options of [
    { desktopVersion: '' },
    { desktopBuild: '' },
    { desktopBuild: '0' },
    { releases: [...history, `${tag}\t${'c'.repeat(40)}\ttrue`] },
    { releases: [...history, `${tag}\t${'c'.repeat(40)}\tfalse`] },
  ]) {
    const { result, calls } = await runPublication(
      {},
      undefined,
      'linux',
      'deb-package-verified',
      options
    );
    assert.notEqual(result.status, 0, JSON.stringify(options));
    assert.ok(!calls.some((args) => args[0] === 'release'));
  }
});

test('release notes keep the run ID and source in build details, not the tag', async () => {
  const { result, notes } = await runPublication();
  assert.equal(result.status, 0, result.stderr);
  for (const heading of [
    'Highlights',
    'Fixes',
    'Known issues',
    'Downloads',
    'Verify your download',
  ])
    assert.match(notes, new RegExp(`^## ${heading}$`, 'm'));
  assert.match(notes, /\| Linux \| \[Tuturuuu-linux-x64\.deb\]/);
  assert.match(notes, /\| 1 MB \|/);
  assert.match(notes, /actions\/runs\/123\)/);
  assert.match(notes, new RegExp(`commit/${source}`));
  assert.match(notes, /can't see it in the in-app updater/);
});

test('wrong release identity or asset set never reaches publication', async () => {
  for (const change of [
    { id: 457 },
    { tag_name: 'another-release' },
    { target_commitish: 'b'.repeat(40) },
    { draft: false },
    { prerelease: false },
    { assets: [] },
    {
      assets: [{ name, state: 'uploaded', digest: `sha256:${'b'.repeat(64)}` }],
    },
    {
      assets: [
        {
          name: 'another-package',
          state: 'uploaded',
          digest: `sha256:${sha256}`,
        },
      ],
    },
    { assets: [{ name, state: 'new', digest: `sha256:${sha256}` }] },
    {
      assets: [
        { name, state: 'uploaded', digest: `sha256:${sha256}` },
        { name: 'unowned' },
      ],
    },
  ]) {
    const { result, calls } = await runPublication(change);
    assert.notEqual(result.status, 0, JSON.stringify(change));
    assert.ok(
      !calls.some((args) => args[0] === 'release' && args[1] === 'edit')
    );
  }
});

test('invalid database IDs are rejected before REST lookup or publication', async () => {
  for (const databaseId of [
    undefined,
    0,
    -1,
    '456',
    1.5,
    Number.MAX_SAFE_INTEGER + 1,
    '456/another',
  ]) {
    const { result, calls } = await runPublication({}, { databaseId });
    assert.notEqual(result.status, 0);
    assert.ok(
      !calls.some(
        (args) =>
          (args[0] === 'api' && args[1] !== '--paginate') || args[1] === 'edit'
      )
    );
  }
});

function publishMac(options) {
  return runPublication(
    {},
    undefined,
    'macos',
    'developer-id-notarized-stapled',
    options
  );
}

test('missing or mismatched Mac launch proof stops before any release operation', async () => {
  for (const tested of ['', '0'.repeat(64)]) {
    const { result, calls, output, state } = await publishMac({ tested });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /differs from the tested one/);
    assert.deepEqual(calls, []);
    assert.equal(output, '');
    assert.equal(state, 'absent');
  }
});

test('Mac-only draft publishes only the verified universal disk image', async () => {
  const { result, calls, notes, output, state } = await publishMac();
  assert.equal(result.status, 0, result.stderr);
  const create = calls.findIndex((args) => args[1] === 'create');
  assert.ok(create > 0 && calls[create].includes('--draft'));
  assert.deepEqual(calls[create - 1], lease);
  assert.ok(calls.at(-4).includes('--assert-current'));
  assert.ok(calls.at(-3).includes('--recheck'));
  assert.deepEqual(calls.at(-2), lease);
  assert.equal(state, 'public');
  // The page check expects exactly the bytes this run made public.
  assert.equal(output, `packages=macos:${sha256}\n`);
  assert.match(notes, /\| macOS \| \[Tuturuuu-macos-universal\.dmg\]/);
  assert.match(notes, /Developer ID signed, notarized, and stapled/);
  assert.match(notes, new RegExp(sha256));
  assert.doesNotMatch(notes, /Tuturuuu-(?:windows|linux)-/);
  assert.ok(calls.at(-1).includes('--draft=false'));
  // The download page offers macOS only for the exact launched bytes.
  const markers = [
    ...notes.matchAll(/^<!-- tuturuuu-desktop-macos-installed (\{.*\}) -->$/gm),
  ];
  assert.equal(markers.length, 1);
  assert.equal(JSON.parse(markers[0][1]).sha256, sha256);

  const other = await runPublication(
    {},
    undefined,
    'macos',
    'unsigned-windows'
  );
  assert.notEqual(other.result.status, 0);
  assert.ok(!other.calls.some((args) => args.includes('--draft=false')));
});

test('a rerun reports the published bytes, not the ones it rebuilt', async () => {
  const digest = '7'.repeat(64);
  const record = JSON.stringify({
    tag,
    packages: [{ name, sha256: digest, verification: 'deb-package-verified' }],
  });
  const { result, calls, notes, output } = await runPublication(
    {
      draft: false,
      body: `<!-- tuturuuu-desktop-packages ${record} -->`,
      assets: [
        { name, state: 'uploaded', digest: `sha256:${digest}`, size: 10 },
      ],
    },
    undefined,
    'linux',
    'deb-package-verified',
    { releases: [`${tag}\t${source}\tfalse`, ...history] }
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(output, `packages=linux:${digest}\n`);
  assert.ok(notes.includes(digest) && !notes.includes(sha256));
  assert.doesNotMatch(notes, /not re-verified/);
  assert.ok(!calls.some((args) => ['create', 'upload'].includes(args[1])));
});

test('the notes name a platform whose test failed', async () => {
  const { result, notes } = await publishMac({ requested: 'windows,macos' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(notes, /- Not included in this release: Windows\. /);
  const unknown = await publishMac({ requested: '' });
  assert.notEqual(unknown.result.status, 0);
  assert.equal(unknown.state, 'absent');
});

test('a refused lease before Mac upload leaves no release to clean up', async () => {
  const { result, calls, state, output } = await publishMac({
    refuseCreate: true,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /lease refused: STOP/);
  assert.deepEqual(calls.at(-1), lease);
  assert.ok(
    calls.every((args) => args[0] === 'node' || args[1] === '--paginate')
  );
  assert.equal(state, 'absent');
  assert.equal(output, '');
});

for (const reason of ['STOP', 'EXPIRED', 'UNAVAILABLE']) {
  test(`Mac draft stays private when the final lease check reports ${reason}`, async () => {
    const { result, calls, state, output } = await publishMac({
      refusePublish: reason,
    });
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.includes('lease refused: ' + reason));
    const create = calls.findIndex((args) => args[1] === 'create');
    assert.ok(create > 0 && calls[create].includes('--draft'));
    assert.deepEqual(calls[create - 1], lease);
    assert.deepEqual(
      calls
        .slice(create + 1)
        .map((args) => (args[0] === 'node' ? args.at(-1) : args[1])),
      [
        'view',
        'repos/tutur3u/platform/releases/456',
        '--paginate',
        '--assert-current',
        '--recheck',
        'check',
      ]
    );
    assert.deepEqual(calls.at(-1), lease);
    assert.equal(state, 'draft');
    assert.equal(output, '');
  });
}

test('a lost acknowledgement after a public edit never requests deletion', async () => {
  const { result, calls, state, output } = await publishMac({
    uncertainEdit: true,
  });
  assert.notEqual(result.status, 0);
  assert.deepEqual(calls.at(-2), lease);
  assert.ok(calls.at(-1).includes('--draft=false'));
  assert.equal(state, 'public');
  assert.equal(output, '');
});

test('actual Windows release notes disclose unsigned trust and checksum without claiming Authenticode', async () => {
  const { result, notes } = await runPublication(
    {},
    undefined,
    'windows',
    'unsigned-windows'
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(notes, /Windows packages are UNSIGNED/);
  assert.match(notes, /\| Windows \| \[Tuturuuu-windows-x64-setup\.exe\]/);
  assert.match(notes, /SmartScreen/);
  assert.match(notes, /More info, then Run anyway/);
  assert.match(notes, /in-app updater requires publisher signatures/);
  assert.match(notes, new RegExp(sha256));
  assert.doesNotMatch(
    notes,
    /Windows packages have timestamped Authenticode signatures/
  );
  const signed = await runPublication(
    {},
    undefined,
    'windows',
    'authenticode-timestamped'
  );
  assert.equal(signed.result.status, 0, signed.result.stderr);
  assert.match(
    signed.notes,
    /Windows packages have timestamped Authenticode signatures/
  );
  assert.doesNotMatch(signed.notes, /Windows packages are UNSIGNED/);
});

test('a leftover draft never blocks the next ledger build; a reused tag is refused', async () => {
  const reserved = [...history, `${tag}\t${'c'.repeat(40)}\ttrue`];
  const queued = await runPublication(
    {},
    undefined,
    'linux',
    'deb-package-verified',
    { desktopBuild: '1000002', releases: reserved }
  );
  assert.equal(queued.result.status, 0, queued.result.stderr);
  assert.equal(
    queued.calls.find((args) => args[1] === 'create')[2],
    `desktop-v${version}-1000002`
  );
  // A draft holding the tag, or a published tag from another commit, is never
  // reused. Only this commit's published beta may be topped up.
  for (const line of [
    `${tag}\t${source}\ttrue`,
    `${tag}\t${'d'.repeat(40)}\tfalse`,
  ]) {
    const stale = await runPublication(
      {},
      undefined,
      'linux',
      'deb-package-verified',
      { releases: [...history, line] }
    );
    assert.notEqual(stale.result.status, 0);
    assert.ok(!stale.calls.some((args) => args[0] === 'release'));
  }
});

test('a rerun never publishes below a newer shipped desktop build', async () => {
  const newer = await runPublication(
    {},
    undefined,
    'linux',
    'deb-package-verified',
    {
      releases: [
        ...history,
        `desktop-v${version}-1000009\t${'e'.repeat(40)}\tfalse`,
      ],
    }
  );
  assert.notEqual(newer.result.status, 0);
  assert.ok(!newer.calls.some((args) => args[0] === 'release'));
  // A legacy run-ID suffix is not a ledger build.
  const legacy = await runPublication(
    {},
    undefined,
    'linux',
    'deb-package-verified',
    {
      releases: [
        ...history,
        `desktop-v0.26.0-19000000001\t${'e'.repeat(40)}\tfalse`,
      ],
    }
  );
  assert.equal(legacy.result.status, 0, legacy.result.stderr);
});

test('a stale ledger stops a draft from going public', async () => {
  const ok = await runPublication();
  assert.equal(ok.result.status, 0, ok.result.stderr);
  const recheck = ok.calls.findIndex(
    (args) => args[0] === 'node' && args.includes('--assert-current')
  );
  const publicEdit = ok.calls.findIndex((args) =>
    args.includes('--draft=false')
  );
  const pin = ok.calls.findIndex(
    (args) => args[0] === 'node' && args.includes('--recheck')
  );
  assert.ok(recheck !== -1 && recheck < pin && pin < publicEdit);
  const moved = await runPublication(
    {},
    undefined,
    'linux',
    'deb-package-verified',
    { moved: true }
  );
  assert.notEqual(moved.result.status, 0);
  assert.ok(moved.calls.some((args) => args.includes('--draft')));
  assert.ok(!moved.calls.some((args) => args.includes('--draft=false')));
  assert.equal(moved.output, `draft_tag=${tag}\n`);
  const stale = await runPublication(
    {},
    undefined,
    'linux',
    'deb-package-verified',
    {
      stale: true,
    }
  );
  assert.notEqual(stale.result.status, 0);
  assert.ok(stale.calls.at(-1).includes('--assert-current'));
  assert.equal(stale.state, 'draft');
  assert.equal(stale.output, `draft_tag=${tag}\n`);
  assert.ok(!stale.calls.some((args) => args.includes('--draft=false')));
});
