import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { publishAndroid, publishIos } from './react-native-internal.mjs';
import { receipt } from './react-native-receipt.mjs';
import {
  deliver,
  internalGroupId,
  recheckSource,
  requireSignedFile,
  requireStoreDispatch,
  STORE_PACKAGE,
} from './react-native-store.mjs';

const source = 'a'.repeat(40);
const env = {
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_WORKFLOW_REF:
    'tutur3u/platform/.github/workflows/mobile-deploy-stores.yaml@refs/heads/main',
  RUNNER_ENVIRONMENT: 'github-hosted',
  MOBILE_PLATFORM: 'ios',
  MOBILE_MODE: 'rn_internal_ios',
  MOBILE_RN_UPLOAD: 'true',
  SOURCE_SHA: source,
  MOBILE_BUILD_NAME: '0.27.64',
  MOBILE_BUILD_NUMBER: '1000046',
};

test('a delivery needs the store workflow on main, its own mode and an explicit upload', () => {
  requireStoreDispatch(env);
  // Main may be ahead of the approved commit.
  requireStoreDispatch({ ...env, GITHUB_SHA: 'b'.repeat(40) });
  const workflow = (file, ref = 'refs/heads/main') => ({
    ...env,
    GITHUB_WORKFLOW_REF: `tutur3u/platform/.github/workflows/${file}@${ref}`,
  });
  requireStoreDispatch(workflow('mobile-rn-internal-delivery.yaml'));
  for (const [file, ref] of [
    ['mobile-rn-internal-delivery.yaml', 'refs/heads/other'],
    ['mobile-rn-internal-timer.yaml'],
    ['mobile-internal.yaml'],
  ])
    assert.throws(() => requireStoreDispatch(workflow(file, ref)), file);
  for (const key of Object.keys(env))
    assert.throws(
      () => requireStoreDispatch({ ...env, [key]: undefined }),
      key
    );
  for (const overrides of [
    { MOBILE_RN_UPLOAD: 'false' },
    { MOBILE_MODE: 'release' },
    { MOBILE_MODE: 'rn_internal_android' },
    { MOBILE_PLATFORM: 'android' },
    { GITHUB_REF: 'refs/heads/production' },
    { MOBILE_BUILD_NUMBER: '1000045' },
    { MOBILE_BUILD_NUMBER: '17' },
  ])
    assert.throws(
      () => requireStoreDispatch({ ...env, ...overrides }),
      JSON.stringify(overrides)
    );
});

test('only the checked file is delivered', () => {
  const content = Buffer.from('signed');
  const digest = createHash('sha256').update(content).digest('hex');
  requireSignedFile(content, digest);
  assert.throws(() => requireSignedFile(Buffer.from('other'), digest));
  assert.throws(() => requireSignedFile(content, ''), /missing/);
});

test('the source is checked against main and the ledger before each store write', () => {
  const calls = [];
  const secret = { ...env, GH_TOKEN: 'token', APPLE_TEAM_ID: 'private' };
  recheckSource(secret, (command, args, options) =>
    calls.push([command, ...args, options.env])
  );
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].slice(0, -1), [
    'node',
    'scripts/ci/workflow-release-admission.mjs',
    'apps/mobile-react-native',
    '--require-explicit-source',
    '--source-on-main',
    '--pin-only',
  ]);
  assert.deepEqual(calls[1].slice(0, -1), [
    'node',
    'scripts/app-version/allocate.mjs',
    '--assert-current',
  ]);
  assert.equal(calls[1].at(-1).RELEASE_APP, 'react-native');
  for (const call of calls) assert.equal(call.at(-1).APPLE_TEAM_ID, undefined);
  assert.throws(() =>
    recheckSource(secret, () => {
      throw Error('not on main');
    })
  );
});

test('the tester group is found by its exact name and must be internal', async () => {
  const group = (id, name, isInternalGroup) => ({
    id,
    attributes: { name, isInternalGroup },
  });
  const find = (name, data) =>
    internalGroupId(async () => ({ data }), 'app', name);
  const all = [group('1', 'Team', true), group('2', 'Public', false)];
  assert.equal(await find('Team', all), '1');
  await assert.rejects(find('team', all), /exact/);
  await assert.rejects(find('Public', all), /must be internal/);
  await assert.rejects(find('', all), /required/);
  await assert.rejects(
    find('Team', [...all, group('3', 'Team', true)]),
    /exact/
  );
});

test('Play receives the public package once and a rerun does not repeat it', async () => {
  const calls = [];
  const served = [];
  const options = {
    id: STORE_PACKAGE,
    number: '1000046',
    file: 'signed.aab',
    notes: 'notes',
    recheck: () => calls.push('recheck'),
    resume: true,
    present: async (number, id) => served.includes(`${id}:${number}`),
    upload: async (number, file, notes, id) => {
      calls.push(`upload ${id}`);
      served.push(`${id}:${number}`);
    },
  };
  assert.equal(await publishAndroid(options), 'uploaded');
  assert.deepEqual(calls, ['recheck', 'upload com.tuturuuu.app.mobile']);
  assert.equal(await publishAndroid(options), 'already-present');
  assert.equal(calls.length, 2);
});

test('a TestFlight rerun continues with the build of the first attempt', async (t) => {
  const old = process.env.MOBILE_BUILD_NAME;
  t.after(() => {
    if (old === undefined) delete process.env.MOBILE_BUILD_NAME;
    else process.env.MOBILE_BUILD_NAME = old;
  });
  process.env.MOBILE_BUILD_NAME = '0.27.64';
  const groupId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  let uploads = 0;
  let audience = 'INTERNAL_ONLY';
  const apple = async (path) => {
    if (path.includes('betaGroups?limit'))
      return {
        data: [
          {
            id: groupId,
            attributes: { isInternalGroup: true, hasAccessToAllBuilds: false },
          },
        ],
      };
    if (path.includes('betaTesters')) return { data: [{ id: 'tester' }] };
    if (path.includes('include=betaGroups'))
      return {
        data: { relationships: { betaGroups: { data: [{ id: groupId }] } } },
      };
    return {
      data: [
        {
          id: 'build',
          attributes: {
            version: '1000046',
            buildAudienceType: audience,
            expired: false,
            processingState: 'VALID',
          },
          relationships: {
            buildBetaDetail: { data: { id: 'detail' } },
            preReleaseVersion: { data: { id: 'version' } },
          },
        },
      ],
      included: [
        {
          id: 'detail',
          type: 'buildBetaDetails',
          attributes: { internalBuildState: 'IN_BETA_TESTING' },
        },
        {
          id: 'version',
          type: 'preReleaseVersions',
          attributes: { version: '0.27.64' },
        },
      ],
    };
  };
  const options = {
    apple,
    appId: 'app',
    groupId,
    number: '1000046',
    recheck: () => {},
    pause: async () => {},
    upload: async () => {
      uploads++;
    },
  };
  assert.equal(
    await publishIos({ ...options, resume: true }),
    'already-present'
  );
  assert.equal(uploads, 0);
  await assert.rejects(publishIos(options), /fresh/);
  // A build that external testers could receive is never continued.
  audience = 'APP_STORE_ELIGIBLE';
  await assert.rejects(publishIos({ ...options, resume: true }));
});

test('a delivery sends the checked file and stops for a newer Flutter build', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mobile-rn-deliver-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'signed');
  writeFileSync(file, 'signed');
  const digest = createHash('sha256').update('signed').digest('hex');
  const calls = [];
  const note = (name, value) => async (options) => {
    calls.push(name);
    if (name === 'publishIos')
      assert.deepEqual(options.automatic, {
        groupId: '490a5c7f-33f7-43c7-b10c-de5c94689c0a',
        testers: 2,
      });
    if (name.startsWith('publish')) assert.equal(options.number, '1000046');
    return value;
  };
  const group = {
    id: 'group',
    attributes: { name: 'Team', isInternalGroup: true },
  };
  const stores = {
    recheckSource() {},
    uploadIpa() {},
    connectApple: async () => ({
      apple: async () => ({ data: [group] }),
      appId: 'app',
    }),
    assertNewestIosBuild: async (_apple, _app, number, internalOnly) => {
      assert.equal(number, '1000046');
      assert(!internalOnly, 'Flutter builds are not internal-only');
      calls.push('newest');
    },
    publishIos: note('publishIos', 'uploaded'),
    publishAndroid: note('publishAndroid', 'uploaded'),
  };
  const ios = {
    ...env,
    MOBILE_RN_SIGNED_SHA256: digest,
    TESTFLIGHT_INTERNAL_GROUP_NAME: 'Team',
  };
  const android = {
    ...ios,
    MOBILE_PLATFORM: 'android',
    MOBILE_MODE: 'rn_internal_android',
  };
  assert.equal(await deliver(ios, file, stores), 'uploaded');
  assert.deepEqual(calls.splice(0), ['newest', 'publishIos']);
  assert.equal(await deliver(android, file, stores), 'uploaded');
  assert.deepEqual(calls.splice(0), ['publishAndroid']);

  for (const platform of [ios, android])
    for (const other of ['0'.repeat(64), undefined])
      await assert.rejects(
        deliver({ ...platform, MOBILE_RN_SIGNED_SHA256: other }, file, stores)
      );
  assert.deepEqual(calls, [], 'another file reaches no store');
  await assert.rejects(
    deliver(ios, file, {
      ...stores,
      assertNewestIosBuild: async () => {
        throw Error('newer build');
      },
    }),
    /newer build/
  );
  assert.deepEqual(calls, []);
});

test('a group with the right name but another ID receives nothing', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mobile-rn-group-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'signed');
  writeFileSync(file, 'signed');
  let uploads = 0;
  await assert.rejects(
    deliver(
      {
        ...env,
        MOBILE_RN_SIGNED_SHA256: createHash('sha256')
          .update('signed')
          .digest('hex'),
        TESTFLIGHT_INTERNAL_GROUP_NAME: 'Internal',
      },
      file,
      {
        recheckSource() {},
        assertNewestIosBuild: async () => {},
        publishIos,
        uploadIpa: () => uploads++,
        connectApple: async () => ({
          appId: 'app',
          apple: async (path) => ({
            data: path.startsWith('/v1/builds?')
              ? []
              : path.includes('/betaTesters?')
                ? [{ id: '1' }, { id: '2' }]
                : [
                    {
                      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
                      attributes: {
                        name: 'Internal',
                        isInternalGroup: true,
                        hasAccessToAllBuilds: true,
                      },
                    },
                  ],
          }),
        }),
      }
    ),
    /not the approved TestFlight group/
  );
  assert.equal(uploads, 0);
});

test('the receipt says what happened and never claims an unconfirmed upload', () => {
  const values = {
    ...env,
    GITHUB_RUN_ID: '77',
    GITHUB_RUN_ATTEMPT: '2',
    MOBILE_RN_COMPILED_SHA256: '1'.repeat(64),
    MOBILE_RN_SIGNED_SHA256: '2'.repeat(64),
    MOBILE_RN_CERTIFICATE_SHA256: '3'.repeat(64),
  };
  const result = (overrides) => receipt({ ...values, ...overrides }).result;
  assert.equal(result({ DELIVERY_RESULT: 'uploaded' }), 'uploaded');
  assert.equal(
    result({ DELIVERY_RESULT: 'already-present' }),
    'already-present'
  );
  assert.equal(result({ DELIVERY_RESULT: '' }), 'unconfirmed');
  // The upload step did not run at all.
  assert.equal(result({ DELIVERY_OUTCOME: 'skipped' }), 'stopped');
  for (const DELIVERY_OUTCOME of ['failure', 'cancelled', 'success'])
    assert.equal(result({ DELIVERY_OUTCOME }), 'unconfirmed');
  assert.equal(result({ MOBILE_RN_UPLOAD: 'false' }), 'prepared');
  assert.throws(() => result({ DELIVERY_RESULT: 'other' }));
  assert.throws(() => result({ MOBILE_RN_SIGNED_SHA256: '' }));
});

test('no delivery code can name another track or an external audience', () => {
  const code = readFileSync(
    new URL('./react-native-store.mjs', import.meta.url),
    'utf8'
  );
  assert.doesNotMatch(
    code,
    /GOOGLE_PLAY_BETA_TRACKS|TESTFLIGHT_BETA|EXTERNAL|publishPlayBeta|production['"/]|betaAppReview/
  );
  const play = readFileSync(
    new URL('./play-beta.mjs', import.meta.url),
    'utf8'
  );
  const upload = play.slice(
    play.indexOf('export async function uploadInternal'),
    play.indexOf('export async function internalHasBuild')
  );
  assert.deepEqual(
    [...new Set(upload.match(/\/tracks\/[^`]+/g))],
    ['/tracks/internal']
  );
});
