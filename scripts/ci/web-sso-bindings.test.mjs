import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  emittedWebSso,
  ssoSecretsRequested,
  webSsoInput,
} from './web-sso-bindings.mjs';
import {
  leftoverAnnotations,
  ORPHAN,
  PRIOR,
  providerFixture,
  version,
} from './web-vinext-hosted-provider.fixture.mjs';

const CLIENT = '39120000-0000-4000-8000-0000000000c1';
const LIST = JSON.stringify({ [CLIENT]: ['a'.repeat(64)] });
const OTHER_LIST = JSON.stringify({ [CLIENT]: ['b'.repeat(64)] });
const SECRETS = {
  SSO_SAML_TRANSACTION_SECRET: 't'.repeat(43),
  SSO_SIGNER_PERMIT_KEY: generateKeyPairSync('ed25519')
    .privateKey.export({ format: 'der', type: 'pkcs8' })
    .toString('base64url'),
  SSO_SIGNER_REQUEST_KEY: 'r'.repeat(43),
};
const names = {
  'api-core': Object.keys(SECRETS),
  'public-auth': ['SSO_SAML_TRANSACTION_SECRET'],
};
// A dispatch that asks to send the secrets.
const REQUEST = {
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  VINEXT_FAMILIES: 'api-core,public-auth',
  VINEXT_SEND_SSO_SECRETS: 'true',
};
const region = 'aws:ap-southeast-1';

const texts = (enabled, list) => ({
  SSO_SAML_ENABLED: enabled,
  SSO_SAML_ORIGIN: 'https://tuturuuu.com/',
  SSO_SAML_TRUSTED_CERTIFICATES: list,
});

/** What the build emits for one family. */
const emittedSet = (family, enabled = 'false', list = LIST) => ({
  ...Object.fromEntries(
    Object.entries(texts(enabled, list)).map(([name, value]) => [
      name,
      { type: 'text', value },
    ])
  ),
  ...Object.fromEntries(
    names[family].map((name) => [name, { type: 'secret' }])
  ),
  ...(family === 'api-core' && {
    SSO_SIGNER: {
      type: 'worker',
      worker: 'tuturuuu-sso-signer',
      exportName: 'SignerEntry',
    },
  }),
});

/** The same set as Cloudflare lists it on an uploaded version. */
const uploadedSet = (family, enabled = 'false', list = LIST) => [
  ...Object.entries(texts(enabled, list)).map(([name, text]) => ({
    name,
    type: 'plain_text',
    text,
  })),
  ...names[family].map((name) => ({ name, type: 'secret_text' })),
  ...(family === 'api-core'
    ? [
        {
          name: 'SSO_SIGNER',
          type: 'service',
          service: 'tuturuuu-sso-signer',
          entrypoint: 'SignerEntry',
          environment: 'production',
        },
      ]
    : []),
];

const servingVersion = (family, bindings = []) => {
  const serving = version('00000000-0000-4000-8000-000000000001', 76, PRIOR, {
    'workers/message': `vinext ${family} ${PRIOR}`,
    'workers/tag': 'a'.repeat(64),
    'workers/triggered_by': 'version_upload',
  });
  serving.resources.bindings.push(...structuredClone(bindings));
  return serving;
};

function release(
  t,
  family,
  {
    serving = [],
    emitted = emittedSet(family),
    uploaded = uploadedSet(family),
    environment = {},
    ...options
  } = {}
) {
  const api = family === 'api-core';
  return providerFixture(t, {
    family,
    baseline: servingVersion(family, serving),
    placement: api ? { region } : undefined,
    editSettings: (settings) => {
      if (api) settings.placement = { mode: 'targeted', region };
    },
    emittedEnv: emitted,
    candidateBindings: uploaded,
    providerOptions: {
      ssoInput: webSsoInput({
        SSO_SAML_ENABLED: 'false',
        SSO_SAML_TRUSTED_CERTIFICATES: LIST,
        ...SECRETS,
        ...REQUEST,
        ...environment,
      }),
    },
    ...options,
  });
}
// What the workflow passes when nobody asks to send them.
const noSecrets = {
  ...Object.fromEntries(Object.keys(SECRETS).map((name) => [name, ''])),
  VINEXT_SEND_SSO_SECRETS: 'false',
};

for (const family of ['api-core', 'public-auth'])
  test(`the first SSO release adds the whole ${family} set with its secrets`, async (t) => {
    const { provider, target, upload, candidate } = release(t, family);
    const before = await provider.snapshot(target);
    assert.deepEqual(await upload(before), candidate);

    const { config } = before;
    assert.deepEqual(
      config.services,
      family === 'api-core'
        ? [
            {
              binding: 'SSO_SIGNER',
              service: 'tuturuuu-sso-signer',
              entrypoint: 'SignerEntry',
            },
          ]
        : []
    );
    assert.equal(config.vars.SSO_SAML_TRUSTED_CERTIFICATES, LIST);
    assert.equal(config.vars.SSO_SAML_ENABLED, 'false');
    // Only this Worker's own secrets are sent, in a file that does not stay.
    assert.deepEqual(
      JSON.parse(
        readFileSync(join(target.dir, 'uploaded-secrets.json'), 'utf8')
      ),
      Object.fromEntries(names[family].map((name) => [name, SECRETS[name]]))
    );
    assert.equal(existsSync(join(target.dir, 'upload.secrets.json')), false);
    assert.doesNotMatch(JSON.stringify(before), /t{43}|r{43}/u);
  });

test('SSO and the credits database are published on one api-core Worker', async (t) => {
  const id = 'c'.repeat(32);
  const credits = { name: 'CREDITS_HYPERDRIVE', type: 'hyperdrive', id };
  // The database is bound already, or both arrive in the same release.
  for (const serving of [[credits], []]) {
    const { provider, target, upload, candidate } = release(t, 'api-core', {
      serving,
      emitted: {
        ...emittedSet('api-core'),
        [credits.name]: { type: credits.type, id },
      },
      uploaded: [credits, ...uploadedSet('api-core')],
      creditsHyperdriveId: id,
    });
    const before = await provider.snapshot(target);
    assert.deepEqual(before.config.hyperdrive, [{ binding: credits.name, id }]);
    assert.equal(before.config.services[0].binding, 'SSO_SIGNER');
    assert.deepEqual(await upload(before), candidate);
  }
});

for (const family of ['api-core', 'public-auth'])
  for (const [name, environment, sent] of [
    ['keeps the secrets', noSecrets, false],
    [
      'keeps them even if the job holds them',
      { VINEXT_SEND_SSO_SECRETS: '' },
      false,
    ],
    ['sends them on request', {}, true],
  ])
    test(`a later ${family} release may change the switch and the list and ${name}`, async (t) => {
      const { provider, target, upload, candidate } = release(t, family, {
        serving: uploadedSet(family),
        emitted: emittedSet(family, 'true', OTHER_LIST),
        uploaded: uploadedSet(family, 'true', OTHER_LIST),
        environment: {
          SSO_SAML_ENABLED: 'true',
          SSO_SAML_TRUSTED_CERTIFICATES: OTHER_LIST,
          ...environment,
        },
      });
      const before = await provider.snapshot(target);
      assert.equal(before.config.vars.SSO_SAML_ENABLED, 'true');
      assert.equal(
        before.config.vars.SSO_SAML_TRUSTED_CERTIFICATES,
        OTHER_LIST
      );
      assert.deepEqual(await upload(before), candidate);
      assert.equal(existsSync(join(target.dir, 'uploaded-secrets.json')), sent);
    });

test('a build whose switch or list differs from the protected environment is refused', async (t) => {
  for (const environment of [
    { SSO_SAML_ENABLED: 'true' },
    { SSO_SAML_ENABLED: undefined },
    { SSO_SAML_TRUSTED_CERTIFICATES: OTHER_LIST },
    { SSO_SAML_TRUSTED_CERTIFICATES: undefined },
  ]) {
    const { provider, target } = release(t, 'public-auth', { environment });
    await assert.rejects(
      provider.snapshot(target),
      /differs from the protected environment/u,
      JSON.stringify(environment)
    );
  }
});

test('the first release needs every secret, well formed', async (t) => {
  for (const [environment, rule] of [
    [noSecrets, /needs its secrets/u],
    [{ SSO_SIGNER_REQUEST_KEY: 'short' }, /malformed/u],
    [{ SSO_SIGNER_PERMIT_KEY: 'p'.repeat(64) }, /malformed/u],
    [{ SSO_SAML_TRANSACTION_SECRET: 'has a space' }, /malformed/u],
  ]) {
    const { provider, target } = release(t, 'api-core', { environment });
    await assert.rejects(provider.snapshot(target), rule);
  }
});

test('a release cannot drop the SSO bindings', async (t) => {
  const { provider, target } = release(t, 'public-auth', {
    serving: uploadedSet('public-auth'),
    emitted: {},
    uploaded: [],
  });
  await assert.rejects(provider.snapshot(target), /would remove/u);
});

test('an uploaded version that differs from the admitted set is refused', async (t) => {
  const edits = {
    'another list': (list) => {
      list.find(({ name }) => name === 'SSO_SAML_TRUSTED_CERTIFICATES').text =
        OTHER_LIST;
    },
    'another signer entry': (list) => {
      list.find(({ name }) => name === 'SSO_SIGNER').entrypoint =
        'ControlEntry';
    },
    'a missing secret': (list) => {
      list.splice(
        list.findIndex(({ name }) => name === 'SSO_SIGNER_PERMIT_KEY'),
        1
      );
    },
    'an extra binding': (list) => {
      list.push({ name: 'SSO_EXTRA', type: 'plain_text', text: 'x' });
    },
  };
  for (const [name, edit] of Object.entries(edits)) {
    const uploaded = uploadedSet('api-core');
    edit(uploaded);
    const { provider, target, upload } = release(t, 'api-core', { uploaded });
    const before = await provider.snapshot(target);
    await assert.rejects(upload(before), /binding parity failed/u, name);
  }
});

test('an inactive upload of the first SSO release does not block the next one', async (t) => {
  const family = 'public-auth';
  const projected = version(
    '00000000-0000-4000-8000-000000000002',
    77,
    ORPHAN,
    {
      ...structuredClone(leftoverAnnotations),
      'workers/message': `vinext ${family} ${ORPHAN}`,
    }
  );
  const strip = (item) => {
    item.resources.bindings = item.resources.bindings.filter(
      ({ name }) => name !== 'TOKEN'
    );
    return item;
  };
  projected.resources.bindings.push(...uploadedSet(family));
  const { provider, target } = release(t, family, {
    baseline: strip(servingVersion(family)),
    projected: strip(projected),
  });
  const before = await provider.snapshot(target);
  assert.equal(before.sso.SSO_SAML_ENABLED.text, 'false');
});

test('only the two SSO Workers may carry the set, whole and exact', () => {
  assert.equal(
    emittedWebSso('dashboard', { SITE: { type: 'text' } }),
    undefined
  );
  assert.throws(
    () => emittedWebSso('dashboard', emittedSet('public-auth')),
    /incomplete/u
  );
  assert.throws(
    () => emittedWebSso('public-auth', emittedSet('api-core')),
    /incomplete/u
  );
  for (const name of Object.keys(emittedSet('api-core'))) {
    const { [name]: _dropped, ...partial } = emittedSet('api-core');
    assert.throws(() => emittedWebSso('api-core', partial), undefined, name);
  }
  for (const [name, value] of [
    ['SSO_SIGNER', { type: 'worker', worker: 'tuturuuu-sso-signer' }],
    ['SSO_SIGNER_REQUEST_KEY', { type: 'text', value: 'plain' }],
    ['SSO_SAML_ORIGIN', { type: 'text', value: 'https://evil.example/' }],
    ['SSO_SAML_ENABLED', { type: 'text', value: '' }],
  ])
    assert.throws(
      () =>
        emittedWebSso('api-core', { ...emittedSet('api-core'), [name]: value }),
      undefined,
      name
    );
});

test('SSO may be bound without a list only while it is off', () => {
  assert.ok(emittedWebSso('api-core', emittedSet('api-core', 'false', '')));
  for (const [enabled, list] of [
    ['true', ''],
    ['true', '{}'],
    ['false', 'not json'],
  ])
    assert.throws(
      () => emittedWebSso('api-core', emittedSet('api-core', enabled, list)),
      /trusted certificate list/u
    );
});

test('reading the input removes every key from the environment', () => {
  for (const request of [REQUEST, {}]) {
    const rest = { ...request, SSO_SAML_ENABLED: 'true', PATH: '/bin' };
    const env = { ...SECRETS, ...rest };
    assert.deepEqual(
      webSsoInput(env).secrets,
      request === REQUEST ? SECRETS : {}
    );
    assert.deepEqual(env, rest);
  }
});

test('a requested secret that is missing stops the run before any upload', () => {
  for (const name of Object.keys(SECRETS))
    for (const value of ['', undefined])
      assert.throws(
        () => webSsoInput({ ...REQUEST, ...SECRETS, [name]: value }),
        /requested but are missing/u,
        name
      );
});

test('the secrets are requested only for a manual publish of both SSO Workers', () => {
  assert.equal(ssoSecretsRequested(REQUEST), true);
  assert.equal(
    ssoSecretsRequested({
      ...REQUEST,
      VINEXT_FAMILIES: 'web-rest, public-auth, api-core',
    }),
    true
  );
  for (const value of [undefined, '', 'false'])
    assert.equal(
      ssoSecretsRequested({ VINEXT_SEND_SSO_SECRETS: value }),
      false
    );
  for (const edit of [
    { VINEXT_FAMILIES: undefined },
    { VINEXT_FAMILIES: 'web-rest' },
    { VINEXT_FAMILIES: 'api-core' },
    { VINEXT_FAMILIES: 'public-auth,web-rest' },
    { VINEXT_ROLLBACK_RUN_ID: '101' },
    { GITHUB_EVENT_NAME: 'workflow_run' },
    { VINEXT_SEND_SSO_SECRETS: 'yes' },
  ])
    for (const check of [ssoSecretsRequested, webSsoInput])
      assert.throws(
        () => check({ ...SECRETS, ...REQUEST, ...edit }),
        /requires a manual publish/u,
        JSON.stringify(edit)
      );
});
