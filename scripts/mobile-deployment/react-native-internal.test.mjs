import assert from 'node:assert/strict';
import test from 'node:test';
import {
  publishAndroid,
  publishIos,
  requireDispatch,
  requireGroup,
} from './react-native-internal.mjs';

const number = '17';
const sha = 'a'.repeat(40);
const groupId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const target = {
  id: groupId,
  attributes: { isInternalGroup: true, hasAccessToAllBuilds: false },
};
const recheck = () => {};
const env = {
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_SHA: sha,
  SOURCE_SHA: sha,
  GITHUB_RUN_NUMBER: number,
  MOBILE_BUILD_NUMBER: number,
  MOBILE_PLATFORM: 'ios',
  GITHUB_RUN_ATTEMPT: '1',
  RUNNER_ENVIRONMENT: 'github-hosted',
  MOBILE_RN_INTERNAL_ENABLED: 'true',
};

test('delivery requires explicit approval, current main and a fresh build', () => {
  requireDispatch(env, sha);
  requireDispatch({ ...env, MOBILE_PLATFORM: 'android' }, sha);
  for (const key of Object.keys(env)) {
    assert.throws(
      () => requireDispatch({ ...env, [key]: undefined }, sha),
      key
    );
  }
  assert.throws(() => requireDispatch(env, 'b'.repeat(40)));
  for (const overrides of [
    { GITHUB_RUN_ATTEMPT: '2' },
    { MOBILE_RN_INTERNAL_ENABLED: 'false' },
    { MOBILE_PLATFORM: 'production' },
    { GITHUB_REF: 'refs/tags/main' },
    { MOBILE_BUILD_NUMBER: '01', GITHUB_RUN_NUMBER: '01' },
    { MOBILE_BUILD_NUMBER: '18' },
    { GITHUB_EVENT_NAME: 'pull_request' },
  ])
    assert.throws(() => requireDispatch({ ...env, ...overrides }, sha));
});

test('Play delivers the dev package once and confirms the served version', async () => {
  const id = 'com.tuturuuu.app.mobile.dev';
  const calls = [];
  const options = {
    number,
    file: 'signed.aab',
    notes: 'notes',
    recheck,
    present: async (...args) => {
      calls.push(args);
      return calls.length === 3;
    },
    upload: async (...args) => {
      calls.push(args);
    },
  };
  await publishAndroid(options);
  assert.deepEqual(calls, [
    [number, id],
    [number, 'signed.aab', 'notes', id, recheck],
    [number, id],
  ]);
  await assert.rejects(
    publishAndroid({ ...options, present: async () => true }),
    /fresh/
  );
  assert.equal(calls.length, 3);
  await assert.rejects(
    publishAndroid({ ...options, present: async () => false }),
    /did not confirm/
  );
  await assert.rejects(
    publishAndroid({
      ...options,
      present: async () => false,
      recheck: () => {
        throw Error('stale');
      },
    }),
    /stale/
  );
  assert.equal(calls.length, 4);
});

test('TestFlight rejects unknown, external, empty or ambiguous automatic audiences', async () => {
  for (const groups of [
    [],
    [{ ...target, attributes: { isInternalGroup: false } }],
    [
      {
        ...target,
        attributes: { isInternalGroup: true, hasAccessToAllBuilds: true },
      },
    ],
    [
      target,
      {
        id: 'other',
        attributes: { isInternalGroup: true, hasAccessToAllBuilds: true },
      },
    ],
    [target, { id: 'other', attributes: {} }],
  ])
    await assert.rejects(
      requireGroup(async () => ({ data: groups }), 'app', groupId)
    );
  await assert.rejects(
    requireGroup(
      async (path) => ({ data: path.includes('betaTesters') ? [] : [target] }),
      'app',
      groupId
    ),
    /No internal tester/
  );
});

function appleFixture(overrides = {}) {
  const calls = [];
  let uploaded = false;
  let assigned = false;
  const apple = async (path, options) => {
    if (path.startsWith('/v1/apps/app/betaGroups?')) return { data: [target] };
    if (path.includes('/betaTesters?')) return { data: [{ id: 'tester' }] };
    if (path.startsWith('/v1/builds?')) {
      const params = new URL(path, 'https://store.invalid').searchParams;
      assert.equal(params.get('filter[app]'), 'app');
      assert.equal(params.get('filter[preReleaseVersion.platform]'), 'IOS');
      if (!uploaded || !params.has('filter[version]')) return { data: [] };
      assert.equal(params.get('filter[version]'), number);
      return {
        data: [
          {
            id: 'build',
            attributes: {
              version: number,
              processingState: 'VALID',
              expired: false,
              buildAudienceType: 'INTERNAL_ONLY',
              ...overrides,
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
            attributes: {
              internalBuildState: assigned
                ? 'IN_BETA_TESTING'
                : 'READY_FOR_BETA_TESTING',
            },
          },
          {
            id: 'version',
            type: 'preReleaseVersions',
            attributes: { version: '0.1.0' },
          },
        ],
      };
    }
    if (path === '/v1/builds/build?include=betaGroups') {
      calls.push('read');
      return {
        data: {
          relationships: {
            betaGroups: { data: assigned ? [{ id: groupId }] : [] },
          },
        },
      };
    }
    assert.equal(path, '/v1/builds/build/relationships/betaGroups');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), {
      data: [{ type: 'betaGroups', id: groupId }],
    });
    calls.push('assign');
    assigned = true;
    return {};
  };
  return {
    calls,
    options: {
      apple,
      appId: 'app',
      groupId,
      number,
      pause: async () => {},
      recheck,
      upload: async () => {
        uploaded = true;
        calls.push('upload');
      },
    },
  };
}

test('TestFlight requires internal-only, matching build, ready state and a confirmed recipient', async (t) => {
  const old = process.env.MOBILE_BUILD_NAME;
  t.after(() => {
    if (old === undefined) delete process.env.MOBILE_BUILD_NAME;
    else process.env.MOBILE_BUILD_NAME = old;
  });
  process.env.MOBILE_BUILD_NAME = '0.1.0';
  const { calls, options } = appleFixture();
  await publishIos(options);
  assert.deepEqual(calls, ['upload', 'read', 'assign', 'read']);
  await assert.rejects(publishIos(options), /fresh/);
  for (const attrs of [
    { buildAudienceType: 'APP_STORE_ELIGIBLE' },
    { expired: true },
    { version: '19' },
    { processingState: 'FAILED' },
    { processingState: 'PROCESSING' },
  ]) {
    const bad = appleFixture(attrs);
    await assert.rejects(publishIos(bad.options));
    assert.deepEqual(bad.calls, ['upload']);
  }
  const stale = appleFixture();
  let checks = 0;
  await assert.rejects(
    publishIos({
      ...stale.options,
      recheck: () => {
        if (++checks > 1) throw Error('stale');
      },
    }),
    /stale/
  );
  assert.deepEqual(stale.calls, ['upload', 'read']);
});
