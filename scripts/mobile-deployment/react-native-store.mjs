#!/usr/bin/env node
// Delivers one signed React Native build of com.tuturuuu.app.mobile to Google
// Play internal or to one internal TestFlight group.
//
//   react-native-store.mjs <signed file>
//
// The track, the package and the audience are fixed here and in the functions
// it calls. No input or repository variable can name another destination.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { REACT_NATIVE_BUILD_ABOVE } from '../app-version/ledger.mjs';
import { assertNewestIosBuild } from './build-test-notes.mjs';
import {
  publishAndroid,
  publishIos,
  uploadIpa,
} from './react-native-internal.mjs';
import { connectApple, listAppleResources } from './verify-store.mjs';

export const STORE_PACKAGE = 'com.tuturuuu.app.mobile';
const WORKFLOW =
  'tutur3u/platform/.github/workflows/mobile-deploy-stores.yaml@refs/heads/main';
const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const NOTES =
  'Internal test of the new Tuturuuu app. Check sign-in, navigation, language and appearance.\n';

export function requireStoreDispatch(env) {
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.GITHUB_WORKFLOW_REF, WORKFLOW);
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.match(env.MOBILE_PLATFORM ?? '', /^(android|ios)$/);
  assert.equal(env.MOBILE_MODE, `rn_internal_${env.MOBILE_PLATFORM}`);
  assert.equal(env.MOBILE_RN_UPLOAD, 'true', 'This run only prepares a build');
  assert.match(env.SOURCE_SHA ?? '', /^[0-9a-f]{40}$/);
  assert.match(env.MOBILE_BUILD_NAME ?? '', /^\d{1,5}\.\d{1,5}\.\d{1,5}$/);
  assert.match(env.MOBILE_BUILD_NUMBER ?? '', /^[1-9]\d{0,8}$/);
  assert(
    Number(env.MOBILE_BUILD_NUMBER) > REACT_NATIVE_BUILD_ABOVE,
    'The build number does not come from the release ledger'
  );
}

export function requireSignedFile(content, digest) {
  assert.match(digest ?? '', /^[0-9a-f]{64}$/, 'The signed digest is missing');
  assert.equal(
    createHash('sha256').update(content).digest('hex'),
    digest,
    'This is not the file that was checked'
  );
}

/** Finds the one internal group with exactly this name. */
export async function internalGroupId(apple, appId, name) {
  assert(name?.trim(), 'An exact TestFlight group name is required');
  const groups = await listAppleResources(
    apple,
    `/v1/apps/${appId}/betaGroups?limit=200`
  );
  const matches = groups.filter((group) => group.attributes?.name === name);
  assert.equal(matches.length, 1, 'Expected one exact TestFlight group match');
  assert.equal(
    matches[0].attributes.isInternalGroup,
    true,
    'The TestFlight group must be internal'
  );
  return matches[0].id;
}

/**
 * Runs right before every store write. The commit must still be part of main
 * and hold the newest React Native ledger entry; main itself may have moved on.
 */
export function recheckSource(env, run = execFileSync) {
  requireStoreDispatch(env);
  const base = Object.fromEntries(
    [
      'PATH',
      'HOME',
      'RUNNER_TEMP',
      'GH_TOKEN',
      'SOURCE_SHA',
      'OBSERVED_MAIN_HEAD',
      ...Object.keys(env).filter((name) =>
        /^GITHUB_(?!ENV$|OUTPUT$)/.test(name)
      ),
    ]
      .filter((name) => env[name] !== undefined)
      .map((name) => [name, env[name]])
  );
  const options = { cwd: ROOT, stdio: 'inherit', timeout: 180_000 };
  run(
    'node',
    [
      'scripts/ci/workflow-release-admission.mjs',
      'apps/mobile-react-native',
      '--require-explicit-source',
      '--source-on-main',
      '--pin-only',
    ],
    { ...options, env: base }
  );
  run('node', ['scripts/app-version/allocate.mjs', '--assert-current'], {
    ...options,
    env: { ...base, GITHUB_TOKEN: env.GH_TOKEN, RELEASE_APP: 'react-native' },
  });
}

async function main() {
  const env = process.env;
  const recheck = () => recheckSource(env);
  requireStoreDispatch(env);
  const file = resolve(process.argv[2]);
  requireSignedFile(readFileSync(file), env.MOBILE_RN_SIGNED_SHA256);
  const number = env.MOBILE_BUILD_NUMBER;
  // One ledger number belongs to one commit, so a rerun may continue.
  const common = { number, recheck, resume: true };
  if (env.MOBILE_PLATFORM === 'android') {
    const notes = mkdtempSync(join(tmpdir(), 'mobile-rn-notes-'));
    try {
      writeFileSync(join(notes, 'whatsnew-en-US'), NOTES);
      await publishAndroid({ ...common, id: STORE_PACKAGE, file, notes });
    } finally {
      rmSync(notes, { recursive: true, force: true });
    }
  } else {
    const { apple, appId } = await connectApple(STORE_PACKAGE);
    const groupId = await internalGroupId(
      apple,
      appId,
      env.TESTFLIGHT_INTERNAL_GROUP_NAME
    );
    // publishIos compares internal-only builds; this covers the Flutter ones.
    await assertNewestIosBuild(apple, appId, number);
    await publishIos({
      ...common,
      apple,
      appId,
      groupId,
      upload: () => uploadIpa(file),
    });
  }
  console.log(
    `Verified ${env.MOBILE_PLATFORM} internal build ${number} for ${STORE_PACKAGE}.`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
