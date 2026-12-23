import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  assertInfo,
  DATA_NAME,
  IDENTIFIER,
  PRODUCT,
  VERSION,
} from './app-info.mjs';
import {
  checksums,
  FEED_URL,
  RELEASE_FILES,
  updateFeed,
} from './release-files.mjs';
import { assertRequirement, assertSignatures } from './signature.mjs';

const read = (path) =>
  readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const builder = JSON.parse(
  await read('apps/desktop/app/packaging/electron-builder.json')
);
const info = {
  CFBundleIdentifier: IDENTIFIER,
  CFBundleName: PRODUCT,
  CFBundleShortVersionString: VERSION,
  CFBundleVersion: VERSION,
  CFBundleIconFile: 'icon.icns',
  CFBundleURLTypes: [{ CFBundleURLSchemes: [IDENTIFIER] }],
  ElectronSquirrelPreventDowngrades: true,
  LSFileQuarantineEnabled: true,
  NSAppTransportSecurity: { NSAllowsArbitraryLoads: false },
  NSCameraUsageDescription: builder.mac.extendInfo.NSCameraUsageDescription,
  NSMicrophoneUsageDescription:
    builder.mac.extendInfo.NSMicrophoneUsageDescription,
  ElectronAsarIntegrity: {
    'Resources/app.asar': { algorithm: 'SHA256', hash: 'a'.repeat(64) },
  },
};

test('Info.plist carries our own values, not the ones Electron ships', () => {
  assertInfo(info);
  for (const change of [
    { NSCameraUsageDescription: 'This app needs access to the camera' },
    { NSMicrophoneUsageDescription: undefined },
    { CFBundleIdentifier: 'com.tuturuuu.lumen' },
    { CFBundleIconFile: 'electron.icns' },
    { CFBundleVersion: `${VERSION}.7` },
    { CFBundleURLTypes: [{ CFBundleURLSchemes: [IDENTIFIER, 'https'] }] },
    { ElectronSquirrelPreventDowngrades: false },
    { LSFileQuarantineEnabled: undefined },
    { NSAppTransportSecurity: { NSAllowsArbitraryLoads: true } },
    { ElectronAsarIntegrity: {} },
  ])
    assert.throws(() => assertInfo({ ...info, ...change }));
});

const grants = ['cs.allow-jit', 'device.audio-input', 'device.camera'].map(
  (name) => `com.apple.security.${name}`
);
const signature = {
  details: [
    'CodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+1',
    'Authority=Developer ID Application: Fixture (TEAM123456)',
    'Timestamp=22 Dec 2026 at 18:00:00',
    'TeamIdentifier=TEAM123456',
  ].join('\n'),
  grants: Object.fromEntries(grants.map((key) => [key, true])),
};

async function verifyHelper(change = {}, missing = '') {
  const app = join(await mkdtemp(join(tmpdir(), 'nightly-')), 'App.app');
  try {
    for (const kind of ['', ' (GPU)', ' (Plugin)', ' (Renderer)'])
      if (kind !== missing || !missing)
        await mkdir(
          join(app, 'Contents/Frameworks', `${PRODUCT} Helper${kind}.app`),
          { recursive: true }
        );
    await assertSignatures(app, 'TEAM123456', {
      inspect: (_command, args) => {
        const current = args.at(-1).endsWith('(Renderer).app')
          ? { ...signature, ...change }
          : signature;
        return args.includes('--entitlements')
          ? {
              status: 0,
              // The property list on one line, then the values the parser returns.
              stdout: `<plist><dict>${Object.keys(current.grants)
                .map((key) => `<key>${key}</key>`)
                .join('')}</dict></plist>\n${JSON.stringify(current.grants)}`,
            }
          : { status: 0, stderr: current.details };
      },
      parse: (output) => JSON.parse(output.split('\n')[1]),
    });
  } finally {
    await rm(join(app, '..'), { recursive: true });
  }
}

test('one weak helper signature stops the release', async () => {
  await verifyHelper();
  await assert.rejects(verifyHelper({}, ' (GPU)'));
  for (const [from, to] of [
    ['0x10000(runtime)', '0x2(adhoc)'],
    ['Developer ID Application', 'Apple Development'],
    ['Timestamp=', 'Signed Time='],
    ['TeamIdentifier=TEAM123456', 'TeamIdentifier=OTHER12345'],
  ])
    await assert.rejects(
      verifyHelper({ details: signature.details.replace(from, to) })
    );
  for (const extra of [
    { 'com.apple.security.cs.disable-library-validation': true },
    { 'com.apple.security.get-task-allow': true },
    { 'keychain-access-groups': true },
    { 'com.apple.security.device.camera': false },
  ])
    await assert.rejects(
      verifyHelper({ grants: { ...signature.grants, ...extra } })
    );
});

test('the feed names one version with its digest, in the pinned place', async () => {
  const file = { sha256: 'b'.repeat(64), size: 7 };
  const { currentRelease, releases } = updateFeed('0.1.0', '', file);
  assert.equal(currentRelease, '0.1.0');
  assert.equal(releases[0].version, '0.1.0');
  assert.equal(
    releases[0].updateTo.url,
    'https://github.com/tutur3u/platform/releases/download/desktop-nightly-v0.1.0/Tuturuuu-Nightly-macos-arm64.zip'
  );
  assert.equal(releases[0].updateTo.sha256, file.sha256);
  assert.equal(releases[0].updateTo.size, 7);
  for (const version of ['v0.1.0', '0.1', '0.01.0', '0.1.0-nightly.1'])
    assert.throws(() => updateFeed(version, '', file));
  assert.throws(() => updateFeed('0.1.0', '', { ...file, sha256: '' }));
  const config = await read('apps/desktop/app/src/main/config.ts');
  const base = config.match(/UPDATE_RELEASES_URL =\s*'([^']+)'/u)[1];
  assert.equal(FEED_URL, `${base}latest/releases.json`);
});

test('an update keeps access to the saved sign-in key', () => {
  const rule =
    'designated => identifier "com.tuturuuu.desktop" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = TEAM123456';
  assertRequirement(`${rule}\n`, 'TEAM123456');
  assertRequirement(`# ${rule}\n`, 'TEAM123456');
  for (const other of [
    '',
    '# designated => cdhash H"0123456789012345678901234567890123456789"',
    rule.replace('com.tuturuuu.desktop', 'com.tuturuuu.lumen'),
    rule.replace('TEAM123456', 'OTHER12345'),
    `cdhash H"00" or ${rule}`,
    rule.replace(' and certificate leaf', ' or certificate leaf'),
  ])
    assert.throws(() => assertRequirement(other, 'TEAM123456'));
});

test('checksums refuse any other set of files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nightly-'));
  try {
    for (const name of RELEASE_FILES)
      await writeFile(join(directory, name), name);
    assert.equal((await checksums(directory)).trim().split('\n').length, 3);
    await writeFile(join(directory, 'extra'), '');
    await assert.rejects(checksums(directory));
  } finally {
    await rm(directory, { recursive: true });
  }
});

test('the app and its release check agree on where the data stays', async () => {
  const config = await read('apps/desktop/app/src/main/config.ts');
  assert.ok(config.includes(`PRODUCT_NAME = '${PRODUCT}'`));
  assert.ok(config.includes(`DATA_NAME = '${DATA_NAME}'`));
});

const workflow = await read('.github/workflows/desktop-nightly-release.yaml');
const [build, rest] = workflow.split('\n  build:\n')[1].split('\n  sign:\n');
const [sign, smoke] = rest.split('\n  smoke:\n');

test('only a chosen commit on main is released, by hand and read-only', () => {
  const on = workflow.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  for (const job of [build, sign, smoke]) {
    const condition = job.match(/^ {4}if: (.+)$/mu)[1];
    assert.match(condition, /github\.repository == 'tutur3u\/platform'/u);
    assert.match(condition, /github\.ref == 'refs\/heads\/main'/u);
    assert.match(condition, /github\.sha == inputs\.expected_sha/u);
  }
  assert.equal(workflow.match(/permissions:/gu).length, 1);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/mu);
  assert.equal(
    workflow.split('persist-credentials: false').length,
    workflow.split('actions/checkout@').length
  );
  for (const [, reference] of workflow.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
});

test('credentials reach one step of a job that runs no dependency code', () => {
  for (const job of [build, smoke])
    assert.doesNotMatch(job, /secrets\.|vars\.|environment:/u);
  assert.match(sign, /^ {4}environment: desktop-beta$/mu);
  const privileged = sign
    .split('\n      - ')
    .filter((step) => /secrets\./u.test(step));
  assert.equal(privileged.length, 1);
  assert.deepEqual(sign.match(/^ {8}run: .+$/gmu), [
    '        run: node scripts/desktop-nightly/sign.mjs',
  ]);
});
