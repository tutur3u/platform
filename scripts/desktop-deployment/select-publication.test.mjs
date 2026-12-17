import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { selectVerifiedPlatforms } from './select-publication.mjs';

const source = 'a'.repeat(40),
  run = '42',
  name = 'Tuturuuu-linux-x64.deb';
async function fixture(callback) {
  const directory = await mkdtemp(join(tmpdir(), 'desktop-selection-'));
  try {
    await callback(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
const sha256 = createHash('sha256').update('verified fixture').digest('hex');
const tested = { linux: sha256 };
async function linux(directory) {
  const bytes = Buffer.from('verified fixture');
  await writeFile(join(directory, name), bytes);
  await writeFile(
    join(directory, 'verified-linux.json'),
    JSON.stringify({
      platform: 'linux',
      source,
      run,
      name,
      verification: 'deb-package-verified',
      sha256,
    })
  );
}
test('successful platform can publish when another selected build has no artifact', async () =>
  fixture(async (dir) => {
    await linux(dir);
    assert.deepEqual(
      await selectVerifiedPlatforms(dir, source, run, 'macos,linux', tested),
      ['linux']
    );
  }));
test('present unverified platform cannot be silently excluded', async () =>
  fixture(async (dir) => {
    await linux(dir);
    await writeFile(join(dir, 'Tuturuuu-macos-universal.dmg'), 'unverified');
    await assert.rejects(
      selectVerifiedPlatforms(dir, source, run, 'macos,linux', tested),
      /exactly match/
    );
  }));
test('unknown or unselected artifact blocks publication', async () =>
  fixture(async (dir) => {
    await linux(dir);
    await assert.rejects(
      selectVerifiedPlatforms(dir, source, run, 'macos', tested),
      /Unexpected/
    );
  }));
test('no successful artifacts and mismatched run fail closed', async () =>
  fixture(async (dir) => {
    await assert.rejects(
      selectVerifiedPlatforms(dir, source, run, 'linux', tested),
      /No verified/
    );
    await linux(dir);
    await assert.rejects(
      selectVerifiedPlatforms(dir, source, '43', 'linux', tested),
      /does not match/
    );
  }));
test('a package without the digest its test job reported never publishes', async () =>
  fixture(async (dir) => {
    await linux(dir);
    for (const digest of [undefined, '', 'b'.repeat(64)])
      await assert.rejects(
        selectVerifiedPlatforms(dir, source, run, 'linux', {
          linux: digest,
          macos: sha256,
        }),
        /linux package differs from the tested one/
      );
  }));

test('the publisher learns which platforms were asked for and which passed', async () =>
  fixture(async (root) => {
    const directory = join(root, 'desktop-artifacts');
    await mkdir(directory);
    await linux(directory);
    const { status, stderr } = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./select-publication.mjs', import.meta.url))],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          RUNNER_TEMP: root,
          GITHUB_SHA: source,
          GITHUB_RUN_ID: run,
          GITHUB_ENV: join(root, 'env'),
          GITHUB_STEP_SUMMARY: join(root, 'summary'),
          DESKTOP_BETA_PLATFORMS: 'windows,linux',
          TESTED_LINUX_SHA256: sha256,
        },
      }
    );
    assert.equal(status, 0, stderr);
    assert.equal(
      await readFile(join(root, 'env'), 'utf8'),
      'DESKTOP_REQUESTED_PLATFORMS=windows,linux\nDESKTOP_BETA_PLATFORMS=linux\n'
    );
  }));
