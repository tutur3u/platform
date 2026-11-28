import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const prefix = 'WORLDS_LABS_READONLY_PRODUCTION_';
const reviewedSqlSha =
  '1d4e6090dfc0e0ed2b611be3d2d98c0a136712f9691e6ce849f37973fda2a1e0';
const source = new URL('./labs-readonly-inventory.sql', import.meta.url);
const counts = [
  'row_count',
  'distinct_member_count',
  'distinct_workspace_count',
];
const timestamps = [
  'created',
  'updated',
  'planted',
  'watered',
  'ready',
  'harvested',
  'started',
  'finished',
].map((field) => `latest_${field}_at`);
const timestamp =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})?$/;

class InventoryError extends Error {}

export function validateAck(ack) {
  if (
    typeof ack !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{5,127}$/.test(ack)
  ) {
    throw new InventoryError(
      'INVENTORY_ACK_ID must be a valid approval record ID.'
    );
  }
}

export function auditSql(sql) {
  const sections = sql
    .split(/^-- Section [AB] — .+$/m)
    .slice(1)
    .map((section) => {
      const statements = section
        .trim()
        .split(';')
        .map((statement) => statement.trim());
      if (
        statements.shift() !== 'BEGIN' ||
        statements.shift() !== 'SET TRANSACTION READ ONLY' ||
        statements.pop() !== '' ||
        statements.pop() !== 'ROLLBACK' ||
        statements.length === 0 ||
        statements.some(
          (statement) =>
            !/^SELECT '[a-z_0-9]+' AS table_name,/.test(statement) ||
            /\b(?:INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|CREATE|COPY|GRANT|REVOKE|SET\s+ROLE|RESET\s+ROLE)\b/i.test(
              statement
            )
        )
      ) {
        throw new InventoryError(
          'Inventory SQL must contain only audited read-only transactions.'
        );
      }
      return statements;
    });
  // Re-review aggregate expressions and query sources before updating this digest.
  if (
    sections.length !== 2 ||
    createHash('sha256').update(sql).digest('hex') !== reviewedSqlSha
  ) {
    throw new InventoryError('Inventory SQL differs from the reviewed source.');
  }
  return sections;
}

function httpsUrl(value) {
  try {
    const url = new URL(value);
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.hash
    )
      return url;
  } catch {
    // URL parsing errors can contain credentials.
  }
  throw new InventoryError(
    'OIDC endpoints must be HTTPS URLs without embedded credentials or fragments.'
  );
}

export async function resolveCredentials(env, fetchImpl) {
  const includeHive = env.INCLUDE_HIVE_POSTGRES === 'true';
  const exchange = env[prefix + 'OIDC_EXCHANGE_URL'];
  const endpoint = exchange ? httpsUrl(exchange) : null;
  let supabase = env[prefix + 'SUPABASE_DB_URL'];
  let hive = env[prefix + 'HIVE_DB_URL'];
  if (
    endpoint &&
    env.ACTIONS_ID_TOKEN_REQUEST_URL &&
    env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
  ) {
    const request = httpsUrl(env.ACTIONS_ID_TOKEN_REQUEST_URL);
    if (env[prefix + 'OIDC_AUDIENCE']) {
      request.searchParams.set('audience', env[prefix + 'OIDC_AUDIENCE']);
    }
    const requestJson = async (url, options) => {
      const response = await fetchImpl(url, {
        ...options,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error();
      return response.json();
    };
    try {
      const token = await requestJson(request, {
        headers: {
          Authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}`,
        },
      });
      if (typeof token.value !== 'string' || !token.value) throw new Error();
      const urls = await requestJson(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token.value}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ack_id: env.INVENTORY_ACK_ID,
          include_hive_postgres: includeHive,
        }),
      });
      supabase = urls.supabase_db_url;
      hive = urls.hive_db_url || hive;
    } catch {
      throw new InventoryError('OIDC read-only credential exchange failed.');
    }
  }
  if (!supabase) {
    throw new InventoryError(
      `Supabase read-only credential missing. Configure ${prefix}SUPABASE_DB_URL or ` +
        `${prefix}OIDC_EXCHANGE_URL with ACTIONS_ID_TOKEN_REQUEST_URL and ACTIONS_ID_TOKEN_REQUEST_TOKEN.`
    );
  }
  return { supabase, hive: includeHive ? hive : undefined };
}

export function connectionEnv(value, caPath) {
  try {
    const url = new URL(value);
    const modes = url.searchParams.getAll('sslmode');
    const database = decodeURIComponent(url.pathname.slice(1));
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])$/i.test(url.hostname) ||
      !url.username ||
      !url.password ||
      !/^[a-z0-9_.-]+$/i.test(database) ||
      url.hash ||
      modes.length !== 1 ||
      [...url.searchParams.keys()].some((key) => key !== 'sslmode') ||
      !['require', 'verify-ca', 'verify-full'].includes(modes[0])
    )
      throw new Error();

    return {
      PGHOST: url.hostname.replace(/^\[|\]$/g, ''),
      PGPORT: url.port || '5432',
      PGDATABASE: database,
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGSSLMODE: modes[0],
      PGGSSENCMODE: 'disable',
      PGCONNECT_TIMEOUT: '10',
      PGOPTIONS:
        '-c default_transaction_read_only=on -c statement_timeout=30000 -c lock_timeout=5000',
      ...(caPath ? { PGSSLROOTCERT: caPath } : {}),
    };
  } catch {
    throw new InventoryError(
      'Invalid read-only Postgres URL. Provide credentials and a supported TLS sslmode.'
    );
  }
}

function execPsql(sql, pgEnv) {
  return execFileSync('psql', ['-X', '-qAt', '-w', '-v', 'ON_ERROR_STOP=1'], {
    env: { PATH: process.env.PATH, TZ: 'UTC', ...pgEnv },
    input: sql,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 240_000,
    maxBuffer: 262_144,
  });
}

const probe = `SELECT (
  pg_catalog.current_setting('transaction_read_only') = 'on'
  AND pg_catalog.current_setting('default_transaction_read_only') = 'on'
  AND NOT rolsuper AND current_user <> 'postgres' AND session_user <> 'postgres'
)::int AS inventory_role_ok
FROM pg_catalog.pg_roles WHERE rolname = current_user
\\gset
\\if :inventory_role_ok
`;

function sanitize(row, expectedTable) {
  if (!row || row.table_name !== expectedTable) {
    throw new InventoryError('Inventory returned an unexpected table.');
  }
  const result = { table_name: expectedTable };
  for (const key of counts) {
    if (!Object.hasOwn(row, key)) continue;
    const value = row[key];
    const count =
      typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new InventoryError('Inventory returned an invalid count.');
    }
    result[key] = count;
  }
  for (const key of [...timestamps, 'latest_migration_version']) {
    if (!Object.hasOwn(row, key)) continue;
    const value = row[key];
    const pattern = key === 'latest_migration_version' ? /^\d{14}$/ : timestamp;
    if (value !== null && (typeof value !== 'string' || !pattern.test(value))) {
      throw new InventoryError('Inventory returned invalid metadata.');
    }
    result[key] = value;
  }
  const required =
    expectedTable === 'hive_schema_migrations'
      ? 'latest_migration_version'
      : 'row_count';
  if (!Object.hasOwn(result, required))
    throw new InventoryError('Inventory returned incomplete aggregates.');
  return result;
}

function runSection(statements, pgEnv, execSql) {
  const queries = statements.map(
    (query) =>
      `SELECT pg_catalog.row_to_json(inventory) FROM (${query}) AS inventory;`
  );
  const sql = `BEGIN;
SET TRANSACTION READ ONLY;
${probe}SELECT 'readonly-role-ok';
${queries.join('\n')}
\\endif
ROLLBACK;
`;
  let lines;
  try {
    lines = execSql(sql, pgEnv).trim().split('\n');
  } catch {
    throw new InventoryError(
      'Read-only inventory query failed. Check role grants, TLS, and migration readiness.'
    );
  }
  if (lines.shift() !== 'readonly-role-ok') {
    throw new InventoryError(
      'Inventory requires a non-superuser read-only role other than postgres.'
    );
  }
  if (lines.length !== statements.length)
    throw new InventoryError('Inventory returned an unexpected row count.');
  return lines.map((line, index) => {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      throw new InventoryError('Inventory returned invalid aggregate output.');
    }
    return sanitize(row, statements[index].split("'")[1]);
  });
}

export async function collectInventory({
  env,
  execSql = execPsql,
  fetchImpl = fetch,
}) {
  validateAck(env.INVENTORY_ACK_ID);
  const [sectionA, sectionB] = auditSql(readFileSync(source, 'utf8'));
  const { supabase, hive } = await resolveCredentials(env, fetchImpl);
  const ca = env[prefix + 'DB_CA_CERT'];
  const scratch = ca
    ? mkdtempSync(join(tmpdir(), 'worlds-inventory-ca-'))
    : null;
  try {
    const caPath = scratch ? join(scratch, 'root.crt') : undefined;
    if (caPath) writeFileSync(caPath, ca, { mode: 0o600 });
    const supabaseEnv = connectionEnv(supabase, caPath);
    const hiveEnv = hive ? connectionEnv(hive, caPath) : null;
    return {
      supabase: {
        status: 'ok',
        rows: runSection(sectionA, supabaseEnv, execSql),
      },
      hive: hiveEnv
        ? { status: 'ok', rows: runSection(sectionB, hiveEnv, execSql) }
        : env.INCLUDE_HIVE_POSTGRES === 'true'
          ? {
              status: 'skipped_missing_readonly_secret',
              missing: [prefix + 'HIVE_DB_URL'],
            }
          : { status: 'skipped_not_requested' },
    };
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

function publish(summary, env) {
  const json = JSON.stringify(summary, null, 2);
  const markdown = `# Worlds Labs read-only inventory\n\n\`\`\`json\n${json}\n\`\`\`\n`;
  mkdirSync(env.INVENTORY_OUTPUT_DIR, { mode: 0o700 });
  writeFileSync(
    join(env.INVENTORY_OUTPUT_DIR, 'inventory-summary.json'),
    `${json}\n`
  );
  writeFileSync(
    join(env.INVENTORY_OUTPUT_DIR, 'inventory-summary.md'),
    markdown
  );
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(env.GITHUB_STEP_SUMMARY, markdown);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const summary = await collectInventory({ env: process.env });
    publish(summary, process.env);
  } catch (error) {
    console.error(
      error instanceof InventoryError
        ? error.message
        : 'Could not produce the inventory summary.'
    );
    process.exitCode = 1;
  }
}
