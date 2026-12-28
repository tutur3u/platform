import assert from 'node:assert/strict';
import { createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseTrustedCertificates } from './sso-trusted-certificates.mjs';

// The bindings SAML sign-in adds to two Web Workers. The hosted publisher
// refuses any other new binding, and a changed value of any other text binding.
// api-core serves the SSO API and calls the signer; public-auth renders the
// consent page. A Worker carries its whole set or none of it.
const SIGNER = Object.freeze({
  name: 'SSO_SIGNER',
  type: 'service',
  service: 'tuturuuu-sso-signer',
  entrypoint: 'SignerEntry',
});
const TEXT = Object.freeze([
  'SSO_SAML_ENABLED',
  'SSO_SAML_ORIGIN',
  'SSO_SAML_TRUSTED_CERTIFICATES',
]);
const TRANSACTION = 'SSO_SAML_TRANSACTION_SECRET';
const SETS = Object.freeze({
  'api-core': Object.freeze({
    signer: true,
    secrets: Object.freeze([
      TRANSACTION,
      'SSO_SIGNER_PERMIT_KEY',
      'SSO_SIGNER_REQUEST_KEY',
    ]),
  }),
  'public-auth': Object.freeze({
    signer: false,
    secrets: Object.freeze([TRANSACTION]),
  }),
});
const ORIGIN = 'https://tuturuuu.com/';
const OWNED = new Set([
  SIGNER.name,
  ...TEXT,
  ...Object.values(SETS).flatMap(({ secrets }) => secrets),
]);
export const WEB_SSO_SECRETS = SETS['api-core'].secrets;

const SECRET_RULES = {
  [TRANSACTION]: (value) => /^[A-Za-z0-9_-]{43,128}$/u.test(value),
  SSO_SIGNER_REQUEST_KEY: (value) => /^[A-Za-z0-9_-]{43}$/u.test(value),
  SSO_SIGNER_PERMIT_KEY: (value) => {
    if (!/^[A-Za-z0-9_-]+$/u.test(value)) return false;
    try {
      const key = Buffer.from(value, 'base64url');
      return (
        createPrivateKey({ key, format: 'der', type: 'pkcs8' })
          .asymmetricKeyType === 'ed25519'
      );
    } catch {
      return false;
    }
  },
};

/**
 * The text values one release may publish. SSO may be bound but off with no
 * list; it is never on without one.
 */
function assertText(text) {
  assert.ok(
    ['true', 'false'].includes(text.SSO_SAML_ENABLED),
    'SSO switch must be true or false'
  );
  assert.equal(text.SSO_SAML_ORIGIN, ORIGIN, 'SSO origin differs');
  const list = text.SSO_SAML_TRUSTED_CERTIFICATES;
  assert.ok(
    parseTrustedCertificates(list) ||
      (list === '' && text.SSO_SAML_ENABLED === 'false'),
    'SSO trusted certificate list is missing or malformed'
  );
}

/** The complete set for `family` with these text values, as Cloudflare lists it. */
function webSsoSet(family, text) {
  assertText(text);
  const { signer, secrets } = SETS[family];
  return Object.fromEntries(
    [
      ...(signer ? [{ ...SIGNER }] : []),
      ...TEXT.map((name) => ({ name, type: 'plain_text', text: text[name] })),
      ...secrets.map((name) => ({ name, type: 'secret_text' })),
    ].map((binding) => [binding.name, binding])
  );
}

const isSigner = ({ environment, ...binding }) =>
  [undefined, null, 'production'].includes(environment) &&
  Object.entries(binding).every(
    ([key, value]) => value == null || SIGNER[key] === value
  ) &&
  Object.keys(SIGNER).every((key) => binding[key] === SIGNER[key]);

/** Refuses a partial set, an owned name on another Worker, or another shape. */
function assertNames(family, names, message) {
  if (names.length === 0) return false;
  assert.ok(Object.hasOwn(SETS, family), message);
  const { signer, secrets } = SETS[family];
  assert.deepEqual(
    [...names].sort(),
    [...(signer ? [SIGNER.name] : []), ...TEXT, ...secrets].sort(),
    message
  );
  return true;
}

/** The SSO bindings a sealed build emits, or undefined when it emits none. */
export function emittedWebSso(family, env) {
  const names = Object.keys(env).filter((name) => OWNED.has(name));
  if (!assertNames(family, names, 'Sealed SSO binding set is incomplete'))
    return undefined;
  for (const name of SETS[family].secrets)
    assert.deepEqual(env[name], { type: 'secret' }, 'Sealed SSO secret shape');
  if (SETS[family].signer)
    assert.deepEqual(
      env[SIGNER.name],
      { type: 'worker', worker: SIGNER.service, exportName: SIGNER.entrypoint },
      'Sealed SSO signer binding differs'
    );
  return webSsoSet(
    family,
    Object.fromEntries(
      TEXT.map((name) => {
        assert.equal(env[name].type, 'text', 'Sealed SSO text shape');
        return [name, env[name].value];
      })
    )
  );
}

/** The SSO bindings an uploaded version carries, or undefined for none. */
export function versionWebSso(family, bindings) {
  const owned = bindings.filter(({ name }) => OWNED.has(name));
  if (
    !assertNames(
      family,
      owned.map(({ name }) => name),
      'Uploaded SSO binding set is incomplete'
    )
  )
    return undefined;
  const byName = Object.fromEntries(owned.map((entry) => [entry.name, entry]));
  return webSsoSet(
    family,
    Object.fromEntries(TEXT.map((name) => [name, byName[name].text]))
  );
}

/**
 * Sets the admitted SSO bindings in `expected`. Cloudflare may list the service
 * binding with an environment, so an equal uploaded one is taken as it is.
 */
export function applyWebSso(expected, sso, uploaded = []) {
  for (const [name, binding] of Object.entries(sso ?? {})) {
    const actual = uploaded.find((entry) => entry.name === name);
    expected[name] =
      name === SIGNER.name && actual && isSigner(actual)
        ? structuredClone(actual)
        : { ...binding };
  }
}

/**
 * True when this dispatch asks to send the SSO secrets: for the first SSO
 * release or a rotation. Both Workers hold the transaction secret, so the
 * release must carry both.
 */
export function ssoSecretsRequested(env) {
  const requested = env.VINEXT_SEND_SSO_SECRETS || 'false';
  if (requested === 'false') return false;
  const families = String(env.VINEXT_FAMILIES ?? '')
    .split(',')
    .map((name) => name.trim());
  assert.ok(
    requested === 'true' &&
      env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
      !env.VINEXT_ROLLBACK_RUN_ID &&
      Object.keys(SETS).every((family) => families.includes(family)),
    'send_sso_secrets requires a manual publish of api-core and public-auth'
  );
  return true;
}

/**
 * The values the protected publish environment holds, removed from `env` so no
 * child process inherits a key. Secrets count only when this release asks to
 * send them, and then none may be missing.
 */
export function webSsoInput(env) {
  const input = {
    enabled: env.SSO_SAML_ENABLED,
    certificates: env.SSO_SAML_TRUSTED_CERTIFICATES,
    secrets: Object.fromEntries(
      WEB_SSO_SECRETS.filter((name) => env[name]).map((name) => [
        name,
        env[name],
      ])
    ),
  };
  for (const name of WEB_SSO_SECRETS) delete env[name];
  if (!ssoSecretsRequested(env)) return { ...input, secrets: {} };
  assert.ok(
    WEB_SSO_SECRETS.every((name) => input.secrets[name]),
    'SSO secrets were requested but are missing'
  );
  return input;
}

/**
 * Decides which SSO bindings and secrets this upload carries. Undefined when
 * the sealed build has none and the serving version has none. The switch and
 * the list must equal the values the publish job reads. When those are set on
 * the protected environment, as the runbook asks, a changed repository variable
 * cannot add a certificate or turn SSO on. Secrets are required the first time.
 * Later releases keep the serving ones unless a rotation asks to send them.
 */
export function admitWebSso(target, serving, input) {
  const { env } = JSON.parse(
    readFileSync(
      join(target.dir, 'output/v1/workers/default/worker.config.json'),
      'utf8'
    )
  );
  const bindings = emittedWebSso(target.family, env);
  const live = versionWebSso(target.family, serving);
  if (!bindings) {
    assert.ok(!live, 'The sealed build would remove the SSO bindings');
    return undefined;
  }
  assert.equal(
    bindings.SSO_SAML_ENABLED.text,
    input.enabled,
    'SSO switch differs from the protected environment'
  );
  assert.equal(
    bindings.SSO_SAML_TRUSTED_CERTIFICATES.text,
    input.certificates ?? '',
    'SSO certificate list differs from the protected environment'
  );
  const names = SETS[target.family].secrets;
  const given = names.filter((name) => input.secrets[name]);
  if (given.length === 0) {
    assert.ok(live, 'The first SSO release needs its secrets');
    return { bindings };
  }
  assert.equal(given.length, names.length, 'SSO secrets are incomplete');
  for (const name of names)
    assert.ok(
      SECRET_RULES[name](input.secrets[name]),
      'An SSO secret is malformed'
    );
  return {
    bindings,
    secrets: Object.fromEntries(
      names.map((name) => [name, input.secrets[name]])
    ),
  };
}
