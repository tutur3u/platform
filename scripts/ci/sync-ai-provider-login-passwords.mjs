import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PRODUCTION_PROJECT_REF = 'nzamlzqfdwaaxdefwraj';
export const SCRAM_DEFAULT_ITERATIONS = 4096;
export const SCRAM_SALT_BYTES = 16;
export const MIN_PASSWORD_LENGTH = 32;
export const MAX_PASSWORD_LENGTH = 256;
export const MIN_DISTINCT_CHARS = 10;
export const MIN_SHANNON_BITS = 100;
export const MIN_CHAR_CLASSES = 2;

export const LOGIN_ROLE_SPECS = Object.freeze([
  Object.freeze({
    role: 'tuturuuu_ai_provider_admin_login',
    group: 'ai_provider_credentials_admin',
    envKey: 'AI_PROVIDER_ADMIN_LOGIN_PASSWORD',
  }),
  Object.freeze({
    role: 'tuturuuu_ai_provider_verify_login',
    group: 'ai_provider_credentials_verify',
    envKey: 'AI_PROVIDER_VERIFY_LOGIN_PASSWORD',
  }),
  Object.freeze({
    role: 'tuturuuu_ai_provider_runtime_login',
    group: 'ai_provider_credentials_runtime',
    envKey: 'AI_PROVIDER_RUNTIME_LOGIN_PASSWORD',
  }),
]);

export const SCRAM_VERIFIER_PATTERN =
  /^SCRAM-SHA-256\$[1-9]\d{3,6}:[A-Za-z0-9+/]+=*\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$/;

const PRINTABLE_ASCII_NO_WS = /^[\x21-\x7e]+$/;
const EXCESSIVE_RUN = /(.)\1{5,}/;

const SAFE_CHILD_ENV_KEYS = Object.freeze([
  'PATH',
  'HOME',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'TZ',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
]);

const SAFE_DIAGNOSTIC_MARKERS = Object.freeze([
  'ai_provider_login_role_preflight_failed',
  'ai_provider_login_role_membership_preflight_failed',
]);

function fail(message) {
  throw new Error(message);
}

function sha256Hex(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function estimateShannonBits(password) {
  const counts = new Map();
  for (const ch of password) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let bitsPerChar = 0;
  for (const count of counts.values()) {
    const p = count / password.length;
    bitsPerChar -= p * Math.log2(p);
  }
  return bitsPerChar * password.length;
}

export function countCharacterClasses(password) {
  let classes = 0;
  if (/[a-z]/.test(password)) classes += 1;
  if (/[A-Z]/.test(password)) classes += 1;
  if (/[0-9]/.test(password)) classes += 1;
  if (/[^A-Za-z0-9]/.test(password)) classes += 1;
  return classes;
}

export function validateLoginPassword(value, envKey) {
  if (typeof value !== 'string' || value.length === 0) {
    fail(`Missing required secret ${envKey}`);
  }
  if (
    value.length < MIN_PASSWORD_LENGTH ||
    value.length > MAX_PASSWORD_LENGTH
  ) {
    fail(`Invalid ${envKey}: length out of policy bounds`);
  }
  if (!PRINTABLE_ASCII_NO_WS.test(value)) {
    fail(`Invalid ${envKey}: must use printable non-whitespace ASCII`);
  }
  if (EXCESSIVE_RUN.test(value)) {
    fail(`Invalid ${envKey}: repeated character run rejected`);
  }
  if (countCharacterClasses(value) < MIN_CHAR_CLASSES) {
    fail(`Invalid ${envKey}: insufficient character class diversity`);
  }
  if (new Set(value).size < MIN_DISTINCT_CHARS) {
    fail(`Invalid ${envKey}: insufficient distinct characters`);
  }
  if (estimateShannonBits(value) < MIN_SHANNON_BITS) {
    fail(`Invalid ${envKey}: insufficient estimated entropy`);
  }
}

export function validateLoginPasswords(env) {
  const seenDigests = new Set();
  const dbPassword = env.SUPABASE_DB_PASSWORD;
  const dbDigest =
    typeof dbPassword === 'string' && dbPassword.length > 0
      ? sha256Hex(dbPassword)
      : null;

  const entries = [];
  for (const spec of LOGIN_ROLE_SPECS) {
    const value = env[spec.envKey];
    validateLoginPassword(value, spec.envKey);
    const digest = sha256Hex(value);
    if (dbDigest && digest === dbDigest) {
      fail(`Invalid ${spec.envKey}: must differ from database admin password`);
    }
    if (seenDigests.has(digest)) {
      fail(`Invalid ${spec.envKey}: login role passwords must be distinct`);
    }
    seenDigests.add(digest);
    entries.push({ ...spec, password: value });
  }
  return entries;
}

export function buildScramSha256Verifier(
  password,
  {
    iterations = SCRAM_DEFAULT_ITERATIONS,
    salt = randomBytes(SCRAM_SALT_BYTES),
  } = {}
) {
  if (
    !Number.isInteger(iterations) ||
    iterations < SCRAM_DEFAULT_ITERATIONS ||
    iterations > 1_000_000
  ) {
    fail('Invalid SCRAM-SHA-256 iteration count');
  }
  if (!Buffer.isBuffer(salt) || salt.length < 16 || salt.length > 64) {
    fail('Invalid SCRAM-SHA-256 salt length');
  }
  if (typeof password !== 'string' || !PRINTABLE_ASCII_NO_WS.test(password)) {
    fail('Invalid SCRAM-SHA-256 password format');
  }

  let saltedPassword = null;
  let clientKey = null;
  try {
    saltedPassword = pbkdf2Sync(
      Buffer.from(password, 'utf8'),
      salt,
      iterations,
      32,
      'sha256'
    );
    clientKey = createHmac('sha256', saltedPassword)
      .update('Client Key', 'ascii')
      .digest();
    const storedKey = createHash('sha256').update(clientKey).digest();
    const serverKey = createHmac('sha256', saltedPassword)
      .update('Server Key', 'ascii')
      .digest();

    const verifier = [
      'SCRAM-SHA-256',
      `${iterations}:${salt.toString('base64')}`,
      `${storedKey.toString('base64')}:${serverKey.toString('base64')}`,
    ].join('$');

    if (!SCRAM_VERIFIER_PATTERN.test(verifier)) {
      fail('Generated SCRAM-SHA-256 verifier failed format check');
    }
    return verifier;
  } finally {
    saltedPassword?.fill(0);
    clientKey?.fill(0);
  }
}

export function buildSyncSql(verifiersByRole) {
  const statements = [];
  for (const spec of LOGIN_ROLE_SPECS) {
    const verifier = verifiersByRole[spec.role];
    if (
      typeof verifier !== 'string' ||
      !SCRAM_VERIFIER_PATTERN.test(verifier)
    ) {
      fail(`Invalid SCRAM-SHA-256 verifier for ${spec.role}`);
    }
    statements.push(`ALTER ROLE ${spec.role} WITH PASSWORD '${verifier}';`);
  }

  return [
    'BEGIN;',
    "SET LOCAL lock_timeout = '5s';",
    "SET LOCAL statement_timeout = '30s';",
    'DO $preflight$',
    'DECLARE',
    '  entry record;',
    '  v_member_count integer;',
    '  v_valid_member_count integer;',
    'BEGIN',
    '  FOR entry IN SELECT * FROM (VALUES',
    "    ('tuturuuu_ai_provider_admin_login', 'ai_provider_credentials_admin'),",
    "    ('tuturuuu_ai_provider_verify_login', 'ai_provider_credentials_verify'),",
    "    ('tuturuuu_ai_provider_runtime_login', 'ai_provider_credentials_runtime')",
    '  ) AS expected(login_role, group_role) LOOP',
    '    IF NOT EXISTS (',
    '      SELECT 1 FROM pg_catalog.pg_roles',
    '      WHERE rolname = entry.login_role',
    '        AND rolcanlogin',
    '        AND rolinherit',
    '        AND NOT rolsuper',
    '        AND NOT rolcreatedb',
    '        AND NOT rolcreaterole',
    '        AND NOT rolreplication',
    '        AND NOT rolbypassrls',
    '    ) THEN',
    "      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'ai_provider_login_role_preflight_failed';",
    '    END IF;',
    '    SELECT count(*)::integer,',
    '           count(*) FILTER (',
    '             WHERE g.rolname = entry.group_role',
    '               AND m.inherit_option',
    '               AND NOT m.set_option',
    '               AND NOT m.admin_option',
    '           )::integer',
    '    INTO v_member_count, v_valid_member_count',
    '    FROM pg_catalog.pg_auth_members AS m',
    '    JOIN pg_catalog.pg_roles AS l ON l.oid = m.member',
    '    JOIN pg_catalog.pg_roles AS g ON g.oid = m.roleid',
    '    WHERE l.rolname = entry.login_role;',
    '    IF v_member_count <> 1 OR v_valid_member_count <> 1 THEN',
    "      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'ai_provider_login_role_membership_preflight_failed';",
    '    END IF;',
    '  END LOOP;',
    'END',
    '$preflight$;',
    ...statements,
    'COMMIT;',
    '',
  ].join('\n');
}

export function parseLinkedConnection(
  dsn,
  projectRef = PRODUCTION_PROJECT_REF
) {
  let url;
  try {
    url = new URL(String(dsn ?? '').trim());
  } catch {
    fail('Invalid linked database URL');
  }
  const pooled =
    url.hostname.endsWith('.pooler.supabase.com') &&
    /^[a-z0-9.-]+\.pooler\.supabase\.com$/.test(url.hostname) &&
    url.username === `postgres.${projectRef}`;
  const direct =
    url.hostname === `db.${projectRef}.supabase.co` &&
    url.username === 'postgres';
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    (!pooled && !direct) ||
    url.password ||
    url.hash ||
    url.pathname !== '/postgres' ||
    (url.port && !['5432', '6543'].includes(url.port))
  ) {
    fail('Unapproved linked database connection');
  }
  const params = [...url.searchParams];
  if (
    params.some(
      ([k, v]) => k !== 'sslmode' || !['require', 'verify-full'].includes(v)
    ) ||
    params.length > 1
  ) {
    fail('Unapproved connection parameters');
  }
  return {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: url.username,
    PGDATABASE: 'postgres',
    PGSSLMODE: url.searchParams.get('sslmode') || 'require',
  };
}

export function resolveProductionConnection({
  env = process.env,
  io = fs,
  root = process.cwd(),
} = {}) {
  if (env.PRODUCTION_PROJECT_ID !== PRODUCTION_PROJECT_REF) {
    fail('PRODUCTION_PROJECT_ID does not match the production project ref');
  }
  if (
    env.ALLOW_CLOUDFLARE_VERIFICATION_FAILURES === 'true' &&
    (!env.EXPECTED_PROJECT_REF ||
      env.EXPECTED_PROJECT_REF !== PRODUCTION_PROJECT_REF)
  ) {
    fail('Migration recovery production project binding does not match');
  }
  if (
    typeof env.SUPABASE_DB_PASSWORD !== 'string' ||
    env.SUPABASE_DB_PASSWORD.length === 0
  ) {
    fail('Missing required database credential');
  }

  const tempDir = path.resolve(root, 'apps/database/supabase/.temp');
  let linkedRef;
  let poolerDsn;
  try {
    linkedRef = io
      .readFileSync(path.join(tempDir, 'project-ref'), 'utf8')
      .trim();
    poolerDsn = io
      .readFileSync(path.join(tempDir, 'pooler-url'), 'utf8')
      .trim();
  } catch {
    fail('Linked Supabase production connection metadata unavailable');
  }

  if (linkedRef !== PRODUCTION_PROJECT_REF) {
    fail('Linked Supabase project ref mismatch');
  }

  return {
    ...parseLinkedConnection(poolerDsn, PRODUCTION_PROJECT_REF),
    PGPASSWORD: env.SUPABASE_DB_PASSWORD,
    PGCONNECT_TIMEOUT: '15',
  };
}

export function buildSanitizedPsqlEnv(baseEnv, pgConnection) {
  const sanitized = {};
  for (const key of SAFE_CHILD_ENV_KEYS) {
    if (typeof baseEnv?.[key] === 'string' && baseEnv[key].length > 0) {
      sanitized[key] = baseEnv[key];
    }
  }
  return {
    ...sanitized,
    ...pgConnection,
  };
}

function classifyFailureReason(stderrText) {
  const text = typeof stderrText === 'string' ? stderrText : '';
  for (const marker of SAFE_DIAGNOSTIC_MARKERS) {
    if (text.includes(marker)) return marker;
  }
  return 'psql_execution_failed';
}

export function executePsqlSync({
  sql,
  pgConnection,
  baseEnv = process.env,
  spawn = spawnSync,
}) {
  const result = spawn(
    'psql',
    ['-X', '-q', '--no-psqlrc', '-v', 'ON_ERROR_STOP=1'],
    {
      input: sql,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
      timeout: 60_000,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildSanitizedPsqlEnv(baseEnv, pgConnection),
    }
  );

  if (result.error || result.signal || result.status !== 0) {
    const reason = classifyFailureReason(result.stderr);
    const status = Number.isInteger(result.status) ? result.status : 'unknown';
    const signal =
      typeof result.signal === 'string' && /^[A-Z0-9]+$/.test(result.signal)
        ? result.signal
        : 'none';
    const code =
      typeof result.error?.code === 'string' &&
      /^[A-Z0-9_]+$/.test(result.error.code)
        ? result.error.code
        : 'none';
    fail(
      `AI provider login password sync failed (reason=${reason}, status=${status}, signal=${signal}, error=${code})`
    );
  }
}

export function syncAiProviderLoginPasswords({
  env = process.env,
  io = fs,
  root = process.cwd(),
  spawn = spawnSync,
  log = console.log,
  generateVerifier = buildScramSha256Verifier,
} = {}) {
  const pgConnection = resolveProductionConnection({ env, io, root });
  const validated = validateLoginPasswords(env);

  const verifiersByRole = {};
  for (const entry of validated) {
    verifiersByRole[entry.role] = generateVerifier(entry.password);
  }

  const sql = buildSyncSql(verifiersByRole);
  for (const entry of validated) {
    if (sql.includes(entry.password)) {
      fail('Refusing to emit SQL containing plaintext password material');
    }
  }

  executePsqlSync({ sql, pgConnection, baseEnv: env, spawn });
  log(
    `Synced SCRAM-SHA-256 verifiers for ${LOGIN_ROLE_SPECS.length} AI provider login roles.`
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    syncAiProviderLoginPasswords();
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : 'AI provider login password sync failed'
    );
    process.exitCode = 1;
  }
}
