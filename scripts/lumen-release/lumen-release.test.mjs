import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  fixture,
  prepareFixture,
  validIdentities,
  withMacosSigning,
} from '../desktop-deployment/developer-id-fixture.mjs';
import { RELEASE_FILES, updateFeed, writeChecksums } from './release-files.mjs';

const identifier = 'com.tuturuuu.lumen';
const entitlements = join(import.meta.dirname, 'entitlements.plist');
const signedEntitlements = await readFile(entitlements, 'utf8');
const mach = Buffer.from([0xcf, 0xfa, 0xed, 0xfe]);

async function signFixture({
  request = {},
  details = `Identifier=${identifier}\nTeamIdentifier=TEAM123456\n`,
  signed = signedEntitlements,
  status = 'Accepted',
} = {}) {
  const commands = [];
  let failure;
  await fixture(async (directory) => {
    const app = join(directory, 'Lumen.app');
    await prepareFixture(app, identifier);
    const contents = join(app, 'Contents');
    const framework = join(contents, 'Frameworks/Electron Framework.framework');
    const helper = join(contents, 'Frameworks/Electron Helper.app');
    const resources = join(contents, 'Resources/app');
    for (const path of [framework, helper, resources, join(contents, 'MacOS')])
      await mkdir(path, { recursive: true });
    for (const path of [
      join(framework, 'library.dylib'),
      join(helper, 'Electron Helper'),
      join(resources, 'lumen-darwin-arm64'),
      join(contents, 'MacOS/Lumen'),
    ])
      await writeFile(path, mach);
    await symlink('library.dylib', join(framework, 'Current'));
    try {
      await withMacosSigning(
        async (signer) => {
          await signer.signStandaloneApp(app, {
            identifier,
            entitlements,
            ...request,
          });
          await signer.notarize(join(directory, 'Lumen.dmg'));
          signer.stapleApp(app);
        },
        {
          execute(command, args) {
            commands.push([
              command,
              ...args.map((item) => item.replace(directory, '')),
            ]);
            if (args[0] === 'find-identity') return validIdentities;
            if (args[0] === 'notarytool') return JSON.stringify({ status });
            return '';
          },
          inspect: (_command, args) =>
            args.includes('--entitlements')
              ? { status: 0, stdout: signed, stderr: '' }
              : { status: 0, stderr: details },
        }
      );
    } catch (error) {
      failure = error;
    }
  });
  const signedPaths = commands
    .filter(([command, first]) => command === 'codesign' && first === '--force')
    .map((args) => [args.at(-1), args.includes('--entitlements')]);
  return { commands, failure, signedPaths };
}

test('every executable is signed inside out and only executables get entitlements', async () => {
  const { commands, failure, signedPaths } = await signFixture();
  assert.equal(failure, undefined);
  const granted = Object.fromEntries(signedPaths);
  const frameworks = '/Lumen.app/Contents/Frameworks';
  assert.equal(granted[`${frameworks}/Electron Framework.framework`], false);
  assert.equal(
    granted[`${frameworks}/Electron Framework.framework/library.dylib`],
    false
  );
  assert.equal(granted[`${frameworks}/Electron Helper.app`], true);
  assert.equal(
    granted['/Lumen.app/Contents/Resources/app/lumen-darwin-arm64'],
    true
  );
  assert.deepEqual(signedPaths.slice(-2), [
    ['/Lumen.app', true],
    ['/Lumen.dmg', false],
  ]);
  assert.ok(!signedPaths.some(([path]) => path.endsWith('/Current')));
  assert.ok(
    commands.some(
      ([command, ...args]) =>
        command === 'spctl' &&
        args.includes('execute') &&
        args.at(-1) === '/Lumen.app'
    )
  );
  // The provisioning profile belongs to another app.
  assert.ok(!commands.some((args) => args.join().includes('provisionprofile')));
});

test('an unexpected identity, entitlement or notary result stops the release', async () => {
  for (const options of [
    { request: { identifier: 'com.tuturuuu.app.mobile' } },
    { request: { identifier: 'com.example.lumen' } },
    { details: `Identifier=${identifier}\nTeamIdentifier=OTHER12345\n` },
    {
      details: 'Identifier=com.tuturuuu.other\nTeamIdentifier=TEAM123456\n',
    },
    {
      signed: signedEntitlements.replace(
        'com.apple.security.cs.allow-jit',
        'com.apple.security.get-task-allow'
      ),
    },
    { status: 'Invalid' },
  ]) {
    const { commands, failure } = await signFixture(options);
    assert.match(failure?.message ?? '', /^macOS signing failed at /u);
    assert.ok(!commands.some((args) => args.includes('staple')));
  }
});

test('the update feed names exactly the published version', () => {
  const feed = updateFeed('0.5.0', '2026-12-22T00:00:00.000Z');
  assert.equal(feed.currentRelease, '0.5.0');
  assert.equal(
    feed.releases[0].updateTo.url,
    'https://github.com/tutur3u/lumen-releases/releases/download/v0.5.0/Lumen-macos-arm64.zip'
  );
  for (const version of ['v0.5.0', '0.5', '0.05.0', '0.5.0/..'])
    assert.throws(() => updateFeed(version, ''));
});

test('checksums cover the complete set of files and refuse anything else', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lumen-release-'));
  try {
    for (const name of RELEASE_FILES)
      await writeFile(join(directory, name), name);
    await writeFile(join(directory, 'extra'), '');
    await assert.rejects(writeChecksums(directory));
    await rm(join(directory, 'extra'));
    await writeChecksums(directory);
    const sums = await readFile(join(directory, 'SHA256SUMS'), 'utf8');
    assert.equal(sums.trim().split('\n').length, RELEASE_FILES.length);
    assert.match(sums, /^[0-9a-f]{64} {2}Lumen-macos-arm64\.dmg\n/u);
  } finally {
    await rm(directory, { recursive: true });
  }
});

const workflow = await readFile(
  new URL('../../.github/workflows/lumen-release.yaml', import.meta.url),
  'utf8'
);
const [build, sign] = workflow.split('\n  build:\n')[1].split('\n  sign:\n');

test('only a chosen commit on main is released, by hand', () => {
  const on = workflow.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  for (const job of [build, sign]) {
    const condition = job.match(/^ {4}if: (.+)$/mu)[1];
    assert.match(condition, /github\.ref == 'refs\/heads\/main'/u);
    assert.match(condition, /github\.repository == 'tutur3u\/platform'/u);
  }
  assert.match(build, /github\.sha == inputs\.expected_sha/u);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/mu);
  assert.doesNotMatch(workflow, /: write/u);
  assert.equal(
    workflow.split('persist-credentials: false').length,
    workflow.split('actions/checkout@').length
  );
});

test('credentials reach one step of a job that runs no dependency code', () => {
  assert.doesNotMatch(build, /secrets\.|vars\.|environment:/u);
  assert.match(sign, /^ {4}environment: desktop-beta$/mu);
  const steps = sign.split('\n      - ');
  const privileged = steps.filter((step) => /secrets\./u.test(step));
  assert.equal(privileged.length, 1);
  assert.match(
    privileged[0],
    /\n {8}run: node scripts\/lumen-release\/sign\.mjs$/u
  );
  assert.deepEqual(sign.match(/^ {8}run: .+$/gmu), [
    '        run: node scripts/lumen-release/sign.mjs',
  ]);
  for (const [, reference] of workflow.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
});
