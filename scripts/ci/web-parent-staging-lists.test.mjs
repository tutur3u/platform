import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { serversFor } from '../../apps/web/src/app/api/v1/partners/parent-partner.ts';
import {
  admitParentStaging,
  OFF,
  PARENT_STAGING_LISTS,
  parentStagingInput,
} from './web-parent-staging-lists.mjs';
import {
  leftoverAnnotations,
  ORPHAN,
  PRIOR,
  providerFixture,
  version,
} from './web-vinext-hosted-provider.fixture.mjs';

const [TESTERS, TEST_ACCOUNTS] = PARENT_STAGING_LISTS;
const id = (n) => `88540000-0000-4000-8000-00000000000${n}`;
const region = 'aws:ap-southeast-1';
const secret = (name) => ({ name, type: 'secret_text' });
const quiet = (env) => parentStagingInput(env, () => {});

const upload = (number, sha, family, names, annotations = {}) => {
  const item = version(
    `00000000-0000-4000-8000-00000000000${number}`,
    75 + number,
    sha,
    {
      ...structuredClone(leftoverAnnotations),
      'workers/message': `vinext ${family} ${sha}`,
      ...annotations,
    }
  );
  item.resources.bindings.push(...names.map(secret));
  return item;
};
const withoutToken = (item) => {
  item.resources.bindings = item.resources.bindings.filter(
    ({ name }) => name !== 'TOKEN'
  );
  return item;
};

/** One release: what serves, what was uploaded last, what the environment holds. */
function release(
  t,
  { family = 'api-core', serving = [], latest, env = {}, uploaded = [] } = {}
) {
  const api = family === 'api-core';
  const baseline = upload(1, PRIOR, family, serving);
  const fixture = providerFixture(t, {
    family,
    baseline: latest ? withoutToken(baseline) : baseline,
    ...(latest && {
      projected: withoutToken(upload(2, ORPHAN, family, latest)),
    }),
    placement: api ? { region } : undefined,
    editSettings: (settings) => {
      if (api) settings.placement = { mode: 'targeted', region };
    },
    candidateBindings: uploaded.map(secret),
    providerOptions: { parentStaging: quiet({ ...env }) },
  });
  const sent = () => {
    const file = join(fixture.target.dir, 'uploaded-secrets.json');
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  };
  return { ...fixture, sent };
}

for (const [name, options, sent] of [
  ['no list anywhere: nothing is written', {}, null],
  [
    'a first list is written',
    { env: { [TEST_ACCOUNTS]: id(1) }, uploaded: [TEST_ACCOUNTS] },
    { [TEST_ACCOUNTS]: id(1) },
  ],
  [
    'both lists are written',
    {
      env: { [TESTERS]: id(2), [TEST_ACCOUNTS]: ` ${id(1)} , ${id(3)} ` },
      uploaded: PARENT_STAGING_LISTS,
    },
    { [TESTERS]: id(2), [TEST_ACCOUNTS]: `${id(1)},${id(3)}` },
  ],
  [
    'a changed list replaces the serving one',
    {
      serving: [TEST_ACCOUNTS],
      env: { [TEST_ACCOUNTS]: id(4) },
      uploaded: [TEST_ACCOUNTS],
    },
    { [TEST_ACCOUNTS]: id(4) },
  ],
  [
    'a list missing from the environment is switched off',
    { serving: [TEST_ACCOUNTS], uploaded: [TEST_ACCOUNTS] },
    { [TEST_ACCOUNTS]: OFF[TEST_ACCOUNTS] },
  ],
  [
    'a faulty list switches a serving one off and the release goes on',
    {
      serving: [TEST_ACCOUNTS],
      env: { [TEST_ACCOUNTS]: 'not-an-id' },
      uploaded: [TEST_ACCOUNTS],
    },
    { [TEST_ACCOUNTS]: OFF[TEST_ACCOUNTS] },
  ],
  [
    'a faulty first list is not written at all',
    { env: { [TEST_ACCOUNTS]: 'not-an-id' } },
    null,
  ],
])
  test(name, async (t) => {
    const run = release(t, options);
    const before = await run.provider.snapshot(run.target);
    assert.deepEqual(await run.upload(before), run.candidate);
    assert.deepEqual(run.sent(), sent);
    // No account ID in what the publisher keeps, and no file left behind.
    assert.doesNotMatch(JSON.stringify(before), /88540000|not-an-id/u);
    assert.equal(
      existsSync(join(run.target.dir, 'upload.secrets.json')),
      false
    );
  });

test('other Workers never get a list', async (t) => {
  for (const family of ['api-ops', 'dashboard', 'public-auth', 'web-rest'])
    assert.equal(
      admitParentStaging(family, [], { [TEST_ACCOUNTS]: id(1) }),
      undefined,
      family
    );
  const run = release(t, {
    family: 'dashboard',
    env: { [TEST_ACCOUNTS]: id(1) },
  });
  const before = await run.provider.snapshot(run.target);
  assert.deepEqual(await run.upload(before), run.candidate);
  assert.equal(run.sent(), null);
});

test('after going back, an inactive upload with a list is switched off', () => {
  const versions = [
    upload(1, PRIOR, 'api-core', []),
    upload(2, ORPHAN, 'api-core', [TEST_ACCOUNTS]),
  ];
  assert.deepEqual(admitParentStaging('api-core', versions, {}), {
    bindings: { [TEST_ACCOUNTS]: secret(TEST_ACCOUNTS) },
    secrets: { [TEST_ACCOUNTS]: OFF[TEST_ACCOUNTS] },
  });
});

test('an upload without the list it should carry, or with another, is refused', async (t) => {
  for (const uploaded of [[], PARENT_STAGING_LISTS]) {
    const run = release(t, { env: { [TEST_ACCOUNTS]: id(1) }, uploaded });
    const before = await run.provider.snapshot(run.target);
    await assert.rejects(run.upload(before), (error) => {
      assert.match(error.message, /binding parity failed/u);
      assert.doesNotMatch(
        `${error.stack}${JSON.stringify(error)}`,
        /88540000/u
      );
      return true;
    });
  }
});

test('in the app a list that is switched off opens nothing and leaves the other alone', (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  const held = PARENT_STAGING_LISTS.map((name) => process.env[name]);
  t.after(() =>
    PARENT_STAGING_LISTS.forEach((name, index) => {
      if (held[index] === undefined) delete process.env[name];
      else process.env[name] = held[index];
    })
  );
  const serving = [upload(1, PRIOR, 'api-core', PARENT_STAGING_LISTS)];
  const both = ['production', 'staging'];
  for (const [input, tester, testAccount] of [
    [{}, ['production'], ['production']],
    [{ [TESTERS]: id(1) }, both, ['production']],
    [{ [TEST_ACCOUNTS]: id(2) }, ['production'], ['staging']],
  ]) {
    const { secrets } = admitParentStaging('api-core', serving, quiet(input));
    assert.deepEqual(Object.keys(secrets), PARENT_STAGING_LISTS);
    Object.assign(process.env, secrets);
    assert.deepEqual(serversFor(id(1)), tester);
    assert.deepEqual(serversFor(id(2)), testAccount);
    assert.deepEqual(serversFor(id(3)), ['production']);
  }
  assert.equal(errors.mock.callCount(), 0);
});

test('reading the lists removes them from the environment', () => {
  const env = {
    [TESTERS]: '',
    [TEST_ACCOUNTS]: id(1).toUpperCase().replace('88540000', '8854AAAA'),
    PATH: '/bin',
  };
  assert.deepEqual(quiet(env), {
    [TEST_ACCOUNTS]: id(1).replace('88540000', '8854aaaa'),
  });
  assert.deepEqual(env, { PATH: '/bin' });
  assert.deepEqual(quiet({}), {});
});

test('a faulty list switches both off and is reported without its content', () => {
  const six = [1, 2, 3, 4, 5, 6].map(id).join(',');
  for (const env of [
    { [TEST_ACCOUNTS]: 'not-an-id' },
    { [TEST_ACCOUNTS]: `${id(1)},` },
    { [TEST_ACCOUNTS]: `${id(1)},${id(1)}` },
    { [TEST_ACCOUNTS]: six },
    { [TESTERS]: id(1), [TEST_ACCOUNTS]: id(1) },
    { [TESTERS]: id(2), [TEST_ACCOUNTS]: 'not-an-id' },
    ...PARENT_STAGING_LISTS.map((name) => ({ [name]: OFF[name] })),
  ]) {
    const warnings = [];
    assert.deepEqual(
      parentStagingInput({ ...env }, (...text) => warnings.push(text)),
      {}
    );
    assert.deepEqual(warnings, [
      ['The parent staging lists are faulty. This release switches both off.'],
    ]);
  }
});
