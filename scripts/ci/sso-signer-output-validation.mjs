import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import {
  certificateFingerprint,
  parseTrustedCertificates,
} from './sso-trusted-certificates.mjs';

export const SIGNER_WORKER = 'tuturuuu-sso-signer';
const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const IDP_BASE = 'https://tuturuuu.com/api/v1/sso/saml/';
export const SIGNER_TEXT = Object.freeze([
  'SSO_SIGNER_DAILY_BUDGET',
  'SSO_SIGNER_ENV',
  'SSO_SIGNER_FENCE_FLOOR',
  'SSO_SIGNER_KEYS',
  'SSO_SIGNER_PERMIT_PUBLIC_KEY',
  'SSO_SIGNER_TRANSACTION_CHECK',
]);
const OBJECTS = Object.freeze({
  SIGNER_BUDGET: 'SignerBudget',
  SIGNER_CONTROL: 'SignerControl',
  SIGNER_REPLAY: 'SignerReplay',
});
const ROOT_FIELDS = new Set(['accountId', 'buildContext', 'worker']);
const WORKER_FIELDS = new Set([
  'compatibilityDate',
  'compatibilityFlags',
  'env',
  'exports',
  'manifest',
  'name',
  'observability',
  'previewUrls',
  'workersDev',
]);
const KEY = /^[A-Za-z0-9_-]{43}$/u;
const KID = /^[a-z0-9][a-z0-9-]{0,62}$/u;
const HYPERDRIVE = /^[0-9a-f]{32}$/u;
const NO_DATABASE = '0'.repeat(32);
const BINDING_FIELDS = [
  'acsUrls',
  'certificate',
  'client',
  'emailDomains',
  'entityId',
  'idpEntityId',
  'protocol',
];
const MAX_KIDS = 8;
const MAX_ACS_URLS = 4;
const MAX_EMAIL_DOMAINS = 4;
/** The form the signer's own key map schema accepts. */
const EMAIL_DOMAIN = /^[a-z0-9]+(?:[.-][a-z0-9]+)*\.[a-z]+$/u;

/** An opaque ID, or an absolute `https:` or `urn:` name; the signer accepts both. */
const ENTITY_ID =
  /^(?:[A-Za-z0-9][A-Za-z0-9._-]{7,254}|(?:https:\/\/|urn:)[!-~]{1,1000})$/u;

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const sameNames = (value, names) =>
  isObject(value) &&
  JSON.stringify(Object.keys(value).sort()) ===
    JSON.stringify([...names].sort());

/** One key, or `{"current","previous"}` while a rotation is under way. */
function isKeySet(raw) {
  if (KEY.test(raw)) return true;
  try {
    const set = JSON.parse(raw);
    return (
      sameNames(set, ['current', 'previous']) &&
      Object.values(set).every((key) => KEY.test(key))
    );
  } catch {
    return false;
  }
}

/** The exact form `endpointSchema` in `packages/sso` accepts. */
function isEndpoint(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      !/[#*]/u.test(value) &&
      url.href === value
    );
  } catch {
    return false;
  }
}

/**
 * Every mapped key signs for one client, as that client's own identity
 * provider, with a certificate the deployment's list names for that client.
 * Without the last check the signer could hold a key that Web never publishes.
 */
function assertKeyMap(raw, trustedRaw, now) {
  const map = JSON.parse(raw);
  assert.ok(isObject(map), 'key map');
  const kids = Object.keys(map);
  assert.ok(kids.length >= 1 && kids.length <= MAX_KIDS, 'key map size');
  const trusted = parseTrustedCertificates(trustedRaw);
  assert.ok(trusted, 'trusted certificate list');
  for (const kid of kids) {
    const entry = map[kid];
    assert.ok(KID.test(kid) && sameNames(entry, BINDING_FIELDS), 'key entry');
    assert.equal(entry.protocol, 'saml', 'key protocol');
    assert.ok(
      typeof entry.entityId === 'string' &&
        ENTITY_ID.test(entry.entityId) &&
        (!entry.entityId.includes(':') || URL.canParse(entry.entityId)),
      'service provider entity ID'
    );
    assert.equal(
      entry.idpEntityId,
      `${IDP_BASE}${entry.client}/metadata`,
      'identity provider entity ID'
    );
    assert.ok(
      Array.isArray(entry.acsUrls) &&
        entry.acsUrls.length >= 1 &&
        entry.acsUrls.length <= MAX_ACS_URLS &&
        entry.acsUrls.every(isEndpoint),
      'ACS URLs'
    );
    assert.ok(
      Array.isArray(entry.emailDomains) &&
        entry.emailDomains.length >= 1 &&
        entry.emailDomains.length <= MAX_EMAIL_DOMAINS &&
        entry.emailDomains.every(
          (domain) =>
            typeof domain === 'string' &&
            domain.length <= 253 &&
            EMAIL_DOMAIN.test(domain)
        ),
      'email domains'
    );
    const certificate = new X509Certificate(entry.certificate);
    assert.ok(
      certificate.publicKey.asymmetricKeyType === 'rsa' &&
        certificate.publicKey.asymmetricKeyDetails.modulusLength >= 2048 &&
        Date.parse(certificate.validFrom) <= now &&
        Date.parse(certificate.validTo) > now,
      'signing certificate'
    );
    assert.ok(
      Object.hasOwn(trusted, entry.client) &&
        trusted[entry.client].includes(
          certificateFingerprint(entry.certificate)
        ),
      'signing certificate is not on the trusted list'
    );
  }
  return kids;
}

/**
 * Checks one emitted signer Worker against the values this job was given.
 * `publish` adds what a deployed signer needs; a build without it may ship
 * every value empty. Messages name the failed rule, never a value.
 */
export function verifySsoSignerOutput(
  config,
  env,
  { publish = false, now = Date.now() } = {}
) {
  assert.ok(
    Object.keys(config).every((name) => ROOT_FIELDS.has(name)),
    'output fields'
  );
  assert.equal(config.accountId, ACCOUNT, 'deployment account');
  assert.equal(config.buildContext?.mode, 'production', 'build mode');
  assert.equal(config.buildContext?.isPreview, false, 'preview build');

  // An unlisted field, such as routes, domains or triggers, is refused here.
  const { worker } = config;
  assert.ok(
    Object.keys(worker).every((name) => WORKER_FIELDS.has(name)),
    'Worker fields'
  );
  assert.equal(worker.name, SIGNER_WORKER, 'Worker name');
  assert.equal(worker.workersDev, false, 'workers.dev');
  assert.equal(worker.previewUrls, false, 'preview URLs');
  assert.equal(
    worker.observability?.logs?.invocationLogs,
    false,
    'invocation logs'
  );
  assert.ok(sameNames(worker.exports, Object.values(OBJECTS)), 'exports');
  for (const entry of Object.values(worker.exports))
    assert.ok(
      entry.type === 'durable-object' &&
        entry.storage === 'sqlite' &&
        (entry.state ?? 'created') === 'created' &&
        Object.keys(entry).every((name) =>
          ['state', 'storage', 'type'].includes(name)
        ),
      'Durable Object storage'
    );

  const given = Object.fromEntries(
    SIGNER_TEXT.map((name) => [name, env[name] ?? ''])
  );
  const keyMap = given.SSO_SIGNER_KEYS;
  const kids = keyMap
    ? assertKeyMap(keyMap, env.SSO_SAML_TRUSTED_CERTIFICATES, now)
    : [];
  const database = env.SSO_SIGNER_HYPERDRIVE_ID || NO_DATABASE;
  assert.match(database, HYPERDRIVE, 'Hyperdrive ID');

  const expected = {
    SSO_SIGNER_DB: { type: 'hyperdrive', id: database },
    SSO_SIGNER_REQUEST_KEY: { type: 'secret' },
    SSO_SIGNER_CONTROL_KEY: { type: 'secret' },
  };
  for (const name of SIGNER_TEXT)
    expected[name] = { type: 'text', value: given[name] };
  for (const [name, exportName] of Object.entries(OBJECTS))
    expected[name] = {
      type: 'durable-object',
      worker: SIGNER_WORKER,
      exportName,
    };
  for (const kid of kids)
    expected[`SSO_SIGNING_KEY_${kid.toUpperCase().replaceAll('-', '_')}`] = {
      type: 'secret',
    };
  assert.ok(sameNames(worker.env, Object.keys(expected)), 'binding names');
  for (const [name, binding] of Object.entries(expected))
    assert.ok(
      sameNames(worker.env[name], Object.keys(binding)) &&
        Object.entries(binding).every(
          ([key, value]) => worker.env[name][key] === value
        ),
      `binding ${name}`
    );

  assert.ok(
    ['', 'production'].includes(given.SSO_SIGNER_ENV),
    'signer environment'
  );
  assert.ok(
    ['', 'database'].includes(given.SSO_SIGNER_TRANSACTION_CHECK),
    'transaction check'
  );
  assert.ok(
    ['', 'running', 'stopped'].includes(given.SSO_SIGNER_FENCE_FLOOR),
    'fence floor'
  );
  assert.match(
    given.SSO_SIGNER_DAILY_BUDGET,
    /^(?:|[1-9][0-9]{0,5})$/u,
    'daily budget'
  );
  assert.ok(
    given.SSO_SIGNER_PERMIT_PUBLIC_KEY === '' ||
      isKeySet(given.SSO_SIGNER_PERMIT_PUBLIC_KEY),
    'permit public key'
  );
  if (!publish) return;
  assert.equal(given.SSO_SIGNER_ENV, 'production', 'signer environment');
  assert.notEqual(database, NO_DATABASE, 'Hyperdrive ID');
  // A key map makes the signer able to sign, so it needs both checks.
  if (kids.length > 0)
    assert.ok(
      given.SSO_SIGNER_TRANSACTION_CHECK === 'database' &&
        given.SSO_SIGNER_PERMIT_PUBLIC_KEY !== '',
      'a key map needs the transaction check and the permit key'
    );
}
