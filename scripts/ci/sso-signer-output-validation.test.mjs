import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  certificate,
  CLIENT,
  emittedSigner,
  KEY_A,
  KEY_B,
  OTHER_CLIENT,
  signingVariables,
} from './sso-signer-output.fixture.mjs';
import { verifySsoSignerOutput } from './sso-signer-output-validation.mjs';
import { signerSecrets } from './sso-signer-secrets.mjs';
import {
  certificateFingerprint,
  parseTrustedCertificates,
} from './sso-trusted-certificates.mjs';

const pem = certificate();
const PUBLISH = { publish: true };
const check = (env, options = PUBLISH, edit) =>
  verifySsoSignerOutput(emittedSigner(env, edit), env, options);

test('a signer with a listed certificate may be published', () => {
  check(signingVariables(pem));
});

test('an empty signer builds but is not published', () => {
  check({}, {});
  assert.throws(() => check({}), /signer environment/u);
  assert.throws(
    () => check({ SSO_SIGNER_ENV: 'production' }),
    /Hyperdrive ID/u
  );
});

test('a signer without a key map may be published before its key exists', () => {
  check({
    SSO_SIGNER_ENV: 'production',
    SSO_SIGNER_HYPERDRIVE_ID: 'a'.repeat(32),
  });
});

test('a key is refused unless the list names its certificate for its client', () => {
  const env = signingVariables(pem);
  const fingerprint = certificateFingerprint(pem);
  for (const list of [
    undefined,
    '',
    '{}',
    'not json',
    JSON.stringify({ [CLIENT]: ['0'.repeat(64)] }),
    JSON.stringify({ [OTHER_CLIENT]: [fingerprint] }),
    JSON.stringify({ [CLIENT]: [fingerprint.toUpperCase()] }),
  ])
    assert.throws(
      () => check({ ...env, SSO_SAML_TRUSTED_CERTIFICATES: list }),
      /trusted/u,
      String(list)
    );
});

test('each key signs only as its own client and with a sound certificate', () => {
  const weak = certificate({ bits: 1024 });
  for (const [name, rule, edit, using = pem] of [
    ['another IdP', /entity ID/u, (e) => (e.idpEntityId += 'x')],
    [
      "another client's IdP",
      /entity ID/u,
      (e) => (e.idpEntityId = e.idpEntityId.replace(CLIENT, OTHER_CLIENT)),
    ],
    ['no SP', /entity ID/u, (e) => (e.entityId = '')],
    ['an SP with a space', /entity ID/u, (e) => (e.entityId = 'an sp name')],
    ['an SP script', /entity ID/u, (e) => (e.entityId = 'javascript:alert')],
    ['OIDC', /protocol/u, (e) => (e.protocol = 'oidc')],
    ['no ACS', /ACS/u, (e) => (e.acsUrls = [])],
    ['plain HTTP', /ACS/u, (e) => (e.acsUrls = ['http://sp.example.test/'])],
    ['no domain list', /key entry/u, (e) => delete e.emailDomains],
    ['an empty domain list', /domains/u, (e) => (e.emailDomains = [])],
    ['a wildcard domain', /domains/u, (e) => (e.emailDomains = ['*.test'])],
    ['an extra field', /key entry/u, (e) => (e.acsOrigins = [])],
    ['a weak key', /certificate/u, () => {}, weak],
  ])
    assert.throws(() => check(signingVariables(using, edit)), rule, name);
  assert.throws(
    () =>
      check(signingVariables(pem), {
        publish: true,
        now: Date.now() + 3 * 24 * 60 * 60 * 1000,
      }),
    /certificate/u,
    'an expired certificate'
  );
  assert.throws(
    () =>
      check(signingVariables(pem), {
        publish: true,
        now: Date.now() - 24 * 60 * 60 * 1000,
      }),
    /certificate/u,
    'a certificate that is not valid yet'
  );
});

test('a key map is refused without the transaction check or the permit key', () => {
  for (const name of [
    'SSO_SIGNER_TRANSACTION_CHECK',
    'SSO_SIGNER_PERMIT_PUBLIC_KEY',
  ])
    assert.throws(
      () => check({ ...signingVariables(pem), [name]: '' }),
      /key map needs/u,
      name
    );
});

test('unknown modes and malformed values are refused in every build', () => {
  for (const [name, value] of [
    ['SSO_SIGNER_ENV', 'local'],
    ['SSO_SIGNER_TRANSACTION_CHECK', 'unchecked-local'],
    ['SSO_SIGNER_FENCE_FLOOR', 'paused'],
    ['SSO_SIGNER_DAILY_BUDGET', '-1'],
    ['SSO_SIGNER_PERMIT_PUBLIC_KEY', 'short'],
    ['SSO_SIGNER_HYPERDRIVE_ID', 'not-an-id'],
  ])
    assert.throws(() => check({ [name]: value }, {}), undefined, name);
});

test('the emitted Worker must match its variables and stay private', () => {
  const env = signingVariables(pem);
  for (const [name, edit] of [
    ['a route', (c) => (c.worker.routes = ['tuturuuu.com/*'])],
    ['a domain', (c) => (c.worker.domains = ['sso.tuturuuu.com'])],
    ['a trigger', (c) => (c.worker.triggers = [])],
    ['workers.dev', (c) => (c.worker.workersDev = true)],
    ['preview URLs', (c) => (c.worker.previewUrls = true)],
    [
      'invocation logs',
      (c) => (c.worker.observability.logs.invocationLogs = true),
    ],
    ['another Worker', (c) => (c.worker.name = 'tuturuuu-web')],
    ['another account', (c) => (c.accountId = '0'.repeat(32))],
    ['a preview build', (c) => (c.buildContext.isPreview = true)],
    ['another value', (c) => (c.worker.env.SSO_SIGNER_ENV.value = 'local')],
    ['an extra binding', (c) => (c.worker.env.EXTRA = { type: 'secret' })],
    [
      'a missing key secret',
      (c) => delete c.worker.env.SSO_SIGNING_KEY_SAML_1,
    ],
    [
      'a key in plain text',
      (c) =>
        (c.worker.env.SSO_SIGNING_KEY_SAML_1 = { type: 'text', value: '' }),
    ],
    [
      'a deleted object',
      (c) =>
        (c.worker.exports.SignerReplay = {
          type: 'durable-object',
          state: 'deleted',
        }),
    ],
  ])
    assert.throws(() => check(env, PUBLISH, edit), undefined, name);
});

test('the command names the failed rule and never a value', (t) => {
  const dir = mkdtempSync(
    join(realpathSync(tmpdir()), 'sso-signer-output-')
  );
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, '.cloudflare/output/v1');
  const worker = join(output, 'workers/default');
  mkdirSync(join(worker, 'bundle'), { recursive: true });
  const env = signingVariables(pem);
  const { accountId, buildContext, worker: emitted } = emittedSigner(env);
  writeFileSync(
    join(output, 'config.json'),
    JSON.stringify({ buildContext, settings: { accountId } })
  );
  writeFileSync(join(worker, 'worker.config.json'), JSON.stringify(emitted));
  const main = join(worker, 'bundle/index.js');
  writeFileSync(main, 'export default {};\n');
  const run = (variables = {}) =>
    spawnSync(
      process.execPath,
      [
        fileURLToPath(
          new URL('./verify-sso-signer-output.mjs', import.meta.url)
        ),
        dir,
        '--publish',
      ],
      { encoding: 'utf8', env: { ...env, ...variables }, timeout: 20_000 }
    );
  const accepted = run();
  assert.equal(accepted.status, 0, accepted.stderr);

  const refused = run({ SSO_SIGNER_DAILY_BUDGET: '777' });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /binding SSO_SIGNER_DAILY_BUDGET/u);
  assert.doesNotMatch(refused.stderr, /777|CERTIFICATE/u);

  writeFileSync(main, "export default 'unchecked-local';\n");
  assert.match(run().stderr, /unchecked signing path/u);
});

test('the list parser accepts only a bounded map of clients to fingerprints', () => {
  const print = 'a'.repeat(64);
  const list = { [CLIENT]: [print] };
  assert.deepEqual(parseTrustedCertificates(JSON.stringify(list)), list);
  const many = Object.fromEntries(
    Array.from({ length: 9 }, (_, index) => [
      CLIENT.replace(/.$/u, String(index)),
      [print],
    ])
  );
  for (const value of [
    null,
    [],
    {},
    many,
    { [CLIENT]: [] },
    { [CLIENT]: [print, print, print, print] },
    { [CLIENT]: print },
    { claude: [print] },
  ])
    assert.equal(parseTrustedCertificates(JSON.stringify(value)), null);
});

test('a publish sends two well-formed and different keys', () => {
  const env = { SSO_SIGNER_REQUEST_KEY: KEY_A, SSO_SIGNER_CONTROL_KEY: KEY_B };
  assert.deepEqual(signerSecrets({ ...env, OTHER: 'ignored' }), env);
  const rotation = JSON.stringify({ current: KEY_B, previous: KEY_A });
  assert.doesNotThrow(() =>
    signerSecrets({
      SSO_SIGNER_REQUEST_KEY: 'C'.repeat(43),
      SSO_SIGNER_CONTROL_KEY: rotation,
    })
  );
  for (const [name, value] of [
    ['SSO_SIGNER_REQUEST_KEY', undefined],
    ['SSO_SIGNER_REQUEST_KEY', 'short-value'],
    ['SSO_SIGNER_CONTROL_KEY', KEY_A],
    ['SSO_SIGNER_CONTROL_KEY', rotation],
  ])
    assert.throws(
      () => signerSecrets({ ...env, [name]: value }),
      (error) =>
        error.message.startsWith('SSO_SIGNER_') &&
        !(value && error.message.includes(value))
    );
});
