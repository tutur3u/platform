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
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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
/**
 * The approved TestFlight audience. The group receives every build from the
 * upload itself, a setting App Store Connect fixes when a group is created.
 * Another group, or another number of testers, needs a reviewed change here.
 */
export const APPROVED_TESTFLIGHT_GROUP = Object.freeze({
  groupId: '490a5c7f-33f7-43c7-b10c-de5c94689c0a',
  testers: 2,
});
/** The only workflows that can deliver this app. */
const WORKFLOWS = [
  'mobile-deploy-stores.yaml',
  'mobile-rn-internal-delivery.yaml',
].map((file) => `tutur3u/platform/.github/workflows/${file}@refs/heads/main`);
const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const NOTES =
  'Internal test of the new Tuturuuu app. Check sign-in, navigation, language and appearance.\n';

export function requireStoreDispatch(env) {
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert(
    WORKFLOWS.includes(env.GITHUB_WORKFLOW_REF),
    'This workflow may not deliver'
  );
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

const STORES = {
  assertNewestIosBuild,
  connectApple,
  publishAndroid,
  publishIos,
  recheckSource,
  uploadIpa,
};

/** Returns `uploaded`, or `already-present` when an earlier attempt sent it. */
export async function deliver(env, path, stores = STORES) {
  const recheck = () => stores.recheckSource(env);
  requireStoreDispatch(env);
  const file = resolve(path);
  requireSignedFile(readFileSync(file), env.MOBILE_RN_SIGNED_SHA256);
  const number = env.MOBILE_BUILD_NUMBER;
  // One ledger number belongs to one commit, so a rerun may continue.
  const common = { number, recheck, resume: true };
  if (env.MOBILE_PLATFORM === 'android') {
    const notes = mkdtempSync(join(tmpdir(), 'mobile-rn-notes-'));
    try {
      writeFileSync(join(notes, 'whatsnew-en-US'), NOTES);
      return await stores.publishAndroid({
        ...common,
        id: STORE_PACKAGE,
        file,
        notes,
      });
    } finally {
      rmSync(notes, { recursive: true, force: true });
    }
  }
  const { apple, appId } = await stores.connectApple(STORE_PACKAGE);
  const groupId = await internalGroupId(
    apple,
    appId,
    env.TESTFLIGHT_INTERNAL_GROUP_NAME
  );
  // publishIos compares internal-only builds; this covers the Flutter ones.
  await stores.assertNewestIosBuild(apple, appId, number);
  return stores.publishIos({
    ...common,
    apple,
    appId,
    groupId,
    automatic: APPROVED_TESTFLIGHT_GROUP,
    upload: () => stores.uploadIpa(file),
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const result = await deliver(process.env, process.argv[2]);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `result=${result}\n`);
  console.log(
    `Verified ${process.env.MOBILE_PLATFORM} internal build ${process.env.MOBILE_BUILD_NUMBER} for ${STORE_PACKAGE} (${result}).`
  );
}
