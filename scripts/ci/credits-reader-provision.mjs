#!/usr/bin/env node
// Operator job behind .github/workflows/credits-reader-provision.yaml. It gives
// the Postgres role `credits_reader` a random password and stores that password
// in one cache-disabled Hyperdrive configuration, which verifies the Supabase
// pooler with `verify-full` against the committed Supabase root CA.
//
// The password exists only in this process, in the environment of the psql
// child that proves the login, and in the Hyperdrive configuration, whose API
// never returns it. Postgres receives a SCRAM verifier. Nothing here writes the
// password to a file, argument, output or log line.
//
// Each step fails closed, in this order:
//   1. the committed CA matches its pinned digest, no configuration exists
//   2. the CA is uploaded (or already present) and active for Hyperdrive
//   3. the role is checked and its verifier set, in one transaction
//   4. the new login is proven through the pooler with verify-full
//   5. the configuration is created, which connects to the origin, then read back
// An existing configuration ends the run before any write, so a successful run
// cannot be repeated. A run that stops before step 5 can be dispatched again.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { send } from './shared-secret-api.mjs';
import { CLOUDFLARE_ACCOUNT_ID } from './shared-secret-targets.mjs';
import {
  buildSanitizedPsqlEnv,
  buildScramSha256Verifier,
  PRODUCTION_PROJECT_REF,
  resolveProductionConnection,
  SCRAM_VERIFIER_PATTERN,
  validateLoginPassword,
} from './sync-ai-provider-login-passwords.mjs';

export const ROLE = 'credits_reader';
export const CONFIG_NAME = 'tuturuuu-credits-reader';
export const CA_NAME = 'supabase-root-2021-ca';
export const CA_FILE = 'scripts/ci/certificates/supabase-root-2021-ca.crt';
/** SHA-256 of the DER certificate "Supabase Root 2021 CA", valid to 2031. */
export const CA_SHA256 =
  '807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa';
/** Hyperdrive's minimum; the role allows 8 connections. */
export const ORIGIN_CONNECTION_LIMIT = 5;
const ORIGIN_USER = `${ROLE}.${PRODUCTION_PROJECT_REF}`;
const POOLER_HOST = /^aws-\d+-ap-southeast-1\.pooler\.supabase\.com$/u;
const HYPERDRIVE_ID = /^[0-9a-f]{32}$/u;
const CERTIFICATE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const ACCOUNT_API = `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}`;
const PROVED = 'credits_reader_proved';
const PSQL_MARKERS = Object.freeze([
  'credits_reader_role_preflight_failed',
  'credits_reader_membership_preflight_failed',
  'credits_reader_migration_preflight_failed',
]);

/** The digest of a PEM holding exactly one certificate, or undefined. */
export function certificateDigest(pem) {
  if (
    typeof pem !== 'string' ||
    pem.match(/-----BEGIN CERTIFICATE-----/gu)?.length !== 1
  )
    return undefined;
  try {
    return new X509Certificate(pem).fingerprint256
      .replaceAll(':', '')
      .toLowerCase();
  } catch {
    return undefined;
  }
}

export function readCa(root = '.', now = Date.now()) {
  const pem = readFileSync(join(root, CA_FILE), 'utf8');
  assert.ok(
    certificateDigest(pem) === CA_SHA256,
    'committed CA differs from its pinned digest'
  );
  const { ca, validFrom, validTo } = new X509Certificate(pem);
  assert.ok(
    ca && Date.parse(validFrom) <= now && now < Date.parse(validTo),
    'committed CA is not a currently valid CA certificate'
  );
  return pem;
}

/** The linked production pooler, in session mode, verified against the CA. */
export function adminConnection({ env, root = '.', io }) {
  const linked = resolveProductionConnection({ env, root, ...(io && { io }) });
  assert.ok(
    POOLER_HOST.test(linked.PGHOST),
    'linked database host is not the production pooler'
  );
  return {
    ...linked,
    PGPORT: '5432',
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: resolve(root, CA_FILE),
  };
}

export function buildReaderSql(verifier) {
  assert.ok(
    typeof verifier === 'string' && SCRAM_VERIFIER_PATTERN.test(verifier),
    'invalid SCRAM-SHA-256 verifier'
  );
  return `BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
DO $preflight$
BEGIN
  IF pg_catalog.to_regprocedure('public.credits_project_visible(text)') IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'credits_reader_migration_preflight_failed';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = '${ROLE}'
      AND rolcanlogin
      AND NOT rolinherit
      AND NOT rolsuper
      AND NOT rolcreatedb
      AND NOT rolcreaterole
      AND NOT rolreplication
      AND NOT rolbypassrls
      AND rolconnlimit = 8
      AND 'statement_timeout=5s' = ANY (rolconfig)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'credits_reader_role_preflight_failed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members AS m
    JOIN pg_catalog.pg_roles AS r ON r.oid = m.member
    WHERE r.rolname = '${ROLE}'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'credits_reader_membership_preflight_failed';
  END IF;
END
$preflight$;
ALTER ROLE ${ROLE} WITH PASSWORD '${verifier}';
COMMIT;
`;
}

/** Run as the reader: the right login, no private schema, no hidden rows. */
export const PROOF_SQL = `SELECT CASE WHEN current_user = '${ROLE}'
  AND session_user = '${ROLE}'
  AND NOT pg_catalog.has_schema_privilege('private', 'USAGE')
  AND NOT EXISTS (
    SELECT 1 FROM public.workspace_external_project_bindings AS b
    WHERE NOT b.public_credits_enabled OR NOT b.is_enabled
  ) THEN '${PROVED}' ELSE 'credits_reader_refused' END;
`;

/** Runs SQL over stdin. A failure names a known marker, never psql output. */
export function runPsql({ sql, connection, env, spawn = spawnSync, label }) {
  const result = spawn(
    'psql',
    ['-X', '-q', '-A', '-t', '--no-psqlrc', '-v', 'ON_ERROR_STOP=1'],
    {
      input: sql,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
      timeout: 60_000,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildSanitizedPsqlEnv(env, connection),
    }
  );
  if (result.error || result.signal || result.status !== 0) {
    const reason =
      PSQL_MARKERS.find((marker) =>
        String(result.stderr ?? '').includes(marker)
      ) ?? 'psql_execution_failed';
    throw new Error(`${label} failed (${reason})`);
  }
  return String(result.stdout ?? '').trim();
}

const configsUrl = `${ACCOUNT_API}/hyperdrive/configs`;

export async function assertConfigAbsent({ token, fetchImpl }) {
  const body = await send(fetchImpl, 'Hyperdrive list', configsUrl, { token });
  const total = body.result_info?.total_count;
  assert.ok(
    body.success === true &&
      Array.isArray(body.result) &&
      (total === undefined || total === body.result.length),
    'Hyperdrive list is unavailable or incomplete'
  );
  assert.ok(
    body.result.every(
      (config) =>
        config?.name !== CONFIG_NAME && config?.origin?.user !== ORIGIN_USER
    ),
    `Hyperdrive ${CONFIG_NAME} already exists; this job runs once`
  );
}

/** The id of the uploaded CA, uploading the committed one when it is absent. */
export async function ensureCa({ token, pem, fetchImpl }) {
  const url = `${ACCOUNT_API}/mtls_certificates`;
  const list = await send(
    fetchImpl,
    'CA certificate list',
    `${url}?per_page=1000`,
    { token }
  );
  const total = list.result_info?.total_count;
  assert.ok(
    list.success === true &&
      Array.isArray(list.result) &&
      (total === undefined || total === list.result.length),
    'CA certificate list is unavailable or incomplete'
  );
  const matches = (entry) =>
    entry?.ca === true &&
    CERTIFICATE_ID.test(entry.id ?? '') &&
    certificateDigest(entry.certificates) === CA_SHA256;
  assert.ok(
    list.result.every((entry) => entry?.name !== CA_NAME || matches(entry)),
    `uploaded certificate ${CA_NAME} is not the pinned CA`
  );
  const existing = list.result.find(matches);
  if (existing) return existing.id;
  const { result, success } = await send(
    fetchImpl,
    'CA certificate upload',
    url,
    {
      token,
      method: 'POST',
      body: { name: CA_NAME, certificates: pem, ca: true },
    }
  );
  assert.ok(
    success === true && matches(result),
    'uploaded CA readback differs from the pinned CA'
  );
  return result.id;
}

/** Enables the CA for Hyperdrive and waits until it is deployed. */
export async function enableCa({
  token,
  caId,
  fetchImpl,
  attempts = 24,
  delayMs = 5000,
}) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const { result, success } = await send(
      fetchImpl,
      'CA certificate enable',
      `${ACCOUNT_API}/hyperdrive/mtls/bind`,
      {
        token,
        method: 'POST',
        body: { enabled: true, mtls_certificate_id: caId },
      }
    );
    assert.ok(
      success === true &&
        result?.mtls_certificate_id === caId &&
        ['active', 'pending_deployment'].includes(result.binding_status),
      'CA certificate was not enabled for Hyperdrive'
    );
    if (result.binding_status === 'active') return;
    if (attempt < attempts) await delay(delayMs);
  }
  throw new Error('CA certificate is not active for Hyperdrive yet');
}

export function assertConfig(config, { id, host, caId }) {
  assert.ok(
    HYPERDRIVE_ID.test(config?.id ?? '') &&
      (id === undefined || config.id === id) &&
      config.name === CONFIG_NAME,
    'Hyperdrive identity differs'
  );
  const { origin, caching, mtls } = config;
  assert.ok(
    origin?.host === host &&
      origin.port === 5432 &&
      origin.user === ORIGIN_USER &&
      origin.database === 'postgres' &&
      ['postgres', 'postgresql'].includes(origin.scheme) &&
      !Object.hasOwn(origin, 'password'),
    'Hyperdrive origin differs'
  );
  assert.ok(caching?.disabled === true, 'Hyperdrive caching is not disabled');
  assert.ok(
    mtls?.sslmode === 'verify-full' &&
      mtls.ca_certificate_id === caId &&
      !mtls.mtls_certificate_id,
    'Hyperdrive does not verify the origin with the pinned CA'
  );
  assert.ok(
    config.origin_connection_limit === ORIGIN_CONNECTION_LIMIT,
    'Hyperdrive connection limit differs'
  );
  return config.id;
}

export async function createConfig({ token, host, caId, password, fetchImpl }) {
  const created = await send(fetchImpl, 'Hyperdrive create', configsUrl, {
    token,
    method: 'POST',
    body: {
      name: CONFIG_NAME,
      origin: {
        scheme: 'postgres',
        host,
        port: 5432,
        database: 'postgres',
        user: ORIGIN_USER,
        password,
      },
      caching: { disabled: true },
      mtls: { ca_certificate_id: caId, sslmode: 'verify-full' },
      origin_connection_limit: ORIGIN_CONNECTION_LIMIT,
    },
  });
  assert.ok(created.success === true, 'Hyperdrive create was rejected');
  const id = assertConfig(created.result, { host, caId });
  const readback = await send(
    fetchImpl,
    'Hyperdrive readback',
    `${configsUrl}/${id}`,
    { token }
  );
  assert.ok(readback.success === true, 'Hyperdrive readback was rejected');
  return assertConfig(readback.result, { id, host, caId });
}

async function proveLogin({
  connection,
  password,
  env,
  spawn,
  attempts,
  delayMs,
}) {
  // The pooler can take a few seconds to see a new password.
  for (let attempt = 1; ; attempt += 1) {
    try {
      const output = runPsql({
        sql: PROOF_SQL,
        connection: {
          ...connection,
          PGUSER: ORIGIN_USER,
          PGPASSWORD: password,
        },
        env,
        spawn,
        label: 'credits_reader login proof',
      });
      if (output === PROVED) return;
    } catch (error) {
      if (attempt >= attempts) throw error;
      await delay(delayMs);
      continue;
    }
    throw new Error('credits_reader has unexpected access');
  }
}

export async function provision({
  env = process.env,
  root = process.cwd(),
  io,
  fetchImpl = fetch,
  spawn = spawnSync,
  log = console.log,
  generatePassword = () => randomBytes(32).toString('base64url'),
  attempts = 5,
  delayMs = 3000,
} = {}) {
  const token = env.CREDITS_HYPERDRIVE_API_TOKEN;
  assert.ok(token?.trim(), 'CREDITS_HYPERDRIVE_API_TOKEN is not set');
  const pem = readCa(root);
  const connection = adminConnection({ env, root, io });
  const host = connection.PGHOST;
  const password = generatePassword();
  validateLoginPassword(password, 'credits_reader password');
  const sql = buildReaderSql(buildScramSha256Verifier(password));
  assert.ok(!sql.includes(password), 'refusing SQL that holds the password');

  await assertConfigAbsent({ token, fetchImpl });
  const caId = await ensureCa({ token, pem, fetchImpl });
  await enableCa({ token, caId, fetchImpl });
  log('Supabase root CA is active for Hyperdrive');

  runPsql({ sql, connection, env, spawn, label: 'credits_reader password' });
  await proveLogin({ connection, password, env, spawn, attempts, delayMs });
  log('credits_reader login proven through the pooler with verify-full');

  await assertConfigAbsent({ token, fetchImpl });
  const id = await createConfig({ token, host, caId, password, fetchImpl });
  log(`Hyperdrive ${CONFIG_NAME}: caching disabled, verify-full, id ${id}`);
  log('Set the repository variable CREDITS_HYPERDRIVE_ID to that id.');
  return id;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  provision().catch((error) => {
    console.error(error instanceof Error ? error.message : 'failed');
    process.exitCode = 1;
  });
}
