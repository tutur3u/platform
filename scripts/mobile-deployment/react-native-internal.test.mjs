import assert from 'node:assert/strict';
import test from 'node:test';
import { inspect } from 'node:util';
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

const automaticNumber = '1000047';
const automaticVersion = '0.27.65';
const automatic = { groupId, testers: 2 };
const group = (attributes = {}, id = groupId) => ({
  id,
  attributes: {
    isInternalGroup: true,
    hasAccessToAllBuilds: true,
    ...attributes,
  },
});
const testers = (count) =>
  Array.from({ length: count }, (_, id) => ({ id: `tester-${id}` }));

/**
 * App Store Connect with one automatic group. `at` changes the answers from the
 * given reading of the groups on, `listed` is what the build shows as attached.
 */
function appStore({
  groups = [group()],
  people = testers(2),
  listed = [],
  state = 'IN_BETA_TESTING',
  at,
  uploadError,
  present = false,
} = {}) {
  const calls = [];
  let uploaded = present;
  let readings = 0;
  const now = () => (at && readings >= at.reading ? at : {});
  const apple = async (path, options) => {
    assert.equal(options, undefined, 'An automatic group is never written to');
    if (path.startsWith('/v1/apps/app/betaGroups?')) {
      readings++;
      return { data: now().groups ?? groups };
    }
    if (path.includes('/betaTesters?')) {
      assert.match(path, /fields\[betaTesters\]=inviteType&/);
      return { data: now().people ?? people };
    }
    if (path === '/v1/builds/build?include=betaGroups')
      return { data: { relationships: { betaGroups: { data: listed } } } };
    assert(path.startsWith('/v1/builds?'), path);
    const query = new URL(path, 'https://store.invalid').searchParams;
    if (!uploaded || !query.has('filter[version]')) return { data: [] };
    assert.equal(query.get('filter[version]'), automaticNumber);
    return {
      data: [
        {
          id: 'build',
          attributes: {
            version: automaticNumber,
            processingState: 'VALID',
            expired: false,
            buildAudienceType: 'INTERNAL_ONLY',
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
          attributes: { internalBuildState: state },
        },
        {
          id: 'version',
          type: 'preReleaseVersions',
          attributes: { version: automaticVersion },
        },
      ],
    };
  };
  return {
    calls,
    options: {
      apple,
      appId: 'app',
      groupId,
      number: automaticNumber,
      automatic,
      resume: true,
      pause: async () => {},
      recheck: () => {},
      upload: async () => {
        calls.push('upload');
        if (uploadError) throw uploadError;
        uploaded = true;
      },
    },
  };
}

function useBuildName(t, name) {
  const old = process.env.MOBILE_BUILD_NAME;
  t.after(() => {
    if (old === undefined) delete process.env.MOBILE_BUILD_NAME;
    else process.env.MOBILE_BUILD_NAME = old;
  });
  process.env.MOBILE_BUILD_NAME = name;
}

test('the approved automatic group gets the build from the upload alone', async (t) => {
  useBuildName(t, automaticVersion);
  for (const [name, listed] of [
    ['Apple lists the group on the build', [{ id: groupId }]],
    ['Apple does not list the group on the build', []],
  ]) {
    const store = appStore({ listed });
    assert.equal(await publishIos(store.options), 'uploaded', name);
    assert.deepEqual(store.calls, ['upload'], name);
  }
  const rerun = appStore({ present: true });
  assert.equal(await publishIos(rerun.options), 'already-present');
  assert.deepEqual(rerun.calls, []);
});

test('nothing is uploaded to an audience that was not approved', async (t) => {
  useBuildName(t, automaticVersion);
  const other = 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee';
  const external = group({ isInternalGroup: false }, other);
  for (const [name, setup = {}, change = {}] of [
    ['no approval for an automatic group', {}, { automatic: undefined }],
    ['another ID', { groups: [group({}, other)] }, { groupId: other }],
    ['no group', { groups: [] }],
    ['no answer about the groups'],
    ['external', { groups: [group({ isInternalGroup: false })] }],
    ['unknown type', { groups: [group({ isInternalGroup: undefined })] }],
    [
      'no longer automatic',
      { groups: [group({ hasAccessToAllBuilds: false })] },
    ],
    [
      'unknown access',
      { groups: [group({ hasAccessToAllBuilds: undefined })] },
    ],
    ['access as text', { groups: [group({ hasAccessToAllBuilds: 'true' })] }],
    ['second automatic group', { groups: [group(), group({}, other)] }],
    [
      'second internal group',
      { groups: [group(), group({ hasAccessToAllBuilds: false }, other)] },
    ],
    [
      'other group of unknown type',
      { groups: [group(), group({ isInternalGroup: undefined }, other)] },
    ],
    ['three testers', { people: testers(3) }],
    ['one tester', { people: testers(1) }],
    ['no testers', { people: [] }],
  ]) {
    const store = appStore(setup);
    if (name === 'no answer about the groups') {
      const { apple } = store.options;
      store.options.apple = async (path) =>
        path.includes('/betaGroups?') ? {} : apple(path);
    }
    await assert.rejects(
      publishIos({ ...store.options, ...change }),
      { name: 'AssertionError' },
      name
    );
    assert.deepEqual(store.calls, [], name);
  }
  const store = appStore({ groups: [group(), external] });
  assert.equal(await publishIos(store.options), 'uploaded');
});

test('an incomplete list from Apple stops the run', async (t) => {
  useBuildName(t, automaticVersion);
  const next = 'https://api.appstoreconnect.apple.com/v1/next';
  for (const list of ['/betaGroups?', '/betaTesters?'])
    for (const [name, first, second] of [
      ['a second page without data', { links: { next } }, {}],
      ['another total', { meta: { paging: { total: 3 } } }],
      ['no data', { data: undefined }],
      ['a repeated entry', { links: { next } }, 'repeat'],
    ]) {
      const store = appStore();
      const { apple } = store.options;
      let page;
      store.options.apple = async (path, options) => {
        if (path === '/v1/next') return second === 'repeat' ? page : second;
        page = await apple(path, options);
        return path.includes(list) ? { ...page, ...first } : page;
      };
      await assert.rejects(
        publishIos(store.options),
        /incomplete list/,
        `${list} ${name}`
      );
      assert.deepEqual(store.calls, [], name);
    }
});

test('no error names a group or tester ID', async (t) => {
  useBuildName(t, automaticVersion);
  const other = 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee';
  const failing = appStore();
  const { apple } = failing.options;
  failing.options.apple = async (path, options) => {
    if (path.includes('/betaTesters?')) throw Error(`failed (503, ${path})`);
    return apple(path, options);
  };
  const wrong = appStore({ groups: [group({}, other)] });
  const swapped = appStore({
    at: { reading: 2, people: [{ id: 'tester-0' }, { id: 'new' }] },
  });
  for (const options of [
    failing.options,
    { ...wrong.options, groupId: other },
    swapped.options,
  ])
    await assert.rejects(publishIos(options), (error) => {
      assert.doesNotMatch(inspect(error), /-cccc-dddd-|tester-0/);
      return true;
    });
});

test('a rerun for a build that is present warns about a changed audience', async (t) => {
  useBuildName(t, automaticVersion);
  const store = appStore({ present: true, people: testers(3) });
  await assert.rejects(
    publishIos(store.options),
    /^Error: Testers may already/
  );
  assert.deepEqual(store.calls, []);
});

test('the audience is read again directly before the upload', async (t) => {
  useBuildName(t, automaticVersion);
  const other = 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee';
  for (const [name, change] of [
    ['a third tester', { people: testers(3) }],
    ['a swapped tester', { people: [{ id: 'tester-0' }, { id: 'new' }] }],
    ['the setting', { groups: [group({ hasAccessToAllBuilds: false })] }],
    ['a new automatic group', { groups: [group(), group({}, other)] }],
    ['the group is gone', { groups: [] }],
  ]) {
    const store = appStore({ at: { reading: 2, ...change } });
    await assert.rejects(
      publishIos(store.options),
      { name: 'AssertionError' },
      name
    );
    assert.deepEqual(store.calls, [], name);
  }
});

test('an unclear state after the upload fails and warns against another run', async (t) => {
  useBuildName(t, automaticVersion);
  const other = 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee';
  for (const [name, setup, reason] of [
    [
      'another group on the build',
      { listed: [{ id: groupId }, { id: other }] },
      /Unexpected recipient group/,
    ],
    [
      'only another group on the build',
      { listed: [{ id: other }] },
      /Unexpected recipient group/,
    ],
    ['no answer about the build', { listed: null }, /Missing TestFlight group/],
    [
      'a third tester',
      { at: { reading: 3, people: testers(3) } },
      /number of testers/,
    ],
    [
      'never ready',
      { state: 'READY_FOR_BETA_TESTING' },
      /could not be verified/,
    ],
    [
      'an upload without an answer',
      { uploadError: Error('timed out') },
      /timed out/,
    ],
  ]) {
    const store = appStore(setup);
    await assert.rejects(
      publishIos(store.options),
      (error) => {
        assert.match(
          error.message,
          /^Testers may already have build 1000047\. Read TestFlight before/,
          name
        );
        assert.match(error.message, reason, name);
        return true;
      },
      name
    );
    assert.deepEqual(store.calls, ['upload'], name);
  }
});
