import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  auditSql,
  collectInventory,
  connectionEnv,
  validateAck,
} from './run-readonly-inventory.mjs';

const prefix = 'WORLDS_LABS_READONLY_PRODUCTION_';
const db =
  'postgresql://inventory:private@db.example.test/worlds?sslmode=verify-full';
const env = {
  INVENTORY_ACK_ID: 'release:123',
  [prefix + 'SUPABASE_DB_URL']: db,
};
const sql = readFileSync(
  new URL('./labs-readonly-inventory.sql', import.meta.url),
  'utf8'
);

function aggregateOutput(query, extras = {}) {
  const rows = [...query.matchAll(/SELECT '([a-z_0-9]+)' AS table_name,/g)].map(
    ([, table_name]) =>
      JSON.stringify({
        table_name,
        ...(table_name === 'hive_schema_migrations'
          ? { latest_migration_version: '20260602043000' }
          : { row_count: '3' }),
        ...extras,
      })
  );
  return ['readonly-role-ok', ...rows].join('\n');
}

test('accepts only approval record IDs', () => {
  validateAck(env.INVENTORY_ACK_ID);
  for (const value of [
    undefined,
    'short',
    '-first',
    'hello\nworld',
    'a'.repeat(129),
  ]) {
    assert.throws(() => validateAck(value), /approval record ID/);
  }
});

test('audits both read-only transactions and rejects modified queries', () => {
  assert.deepEqual(
    auditSql(sql).map((section) => section.length),
    [15, 20]
  );
  for (const altered of [
    sql.replace('ROLLBACK;', 'COMMIT;'),
    sql.replace('SET TRANSACTION READ ONLY;', 'SET TRANSACTION READ WRITE;'),
    sql.replace('ROLLBACK;', 'DELETE FROM public.hive_members; ROLLBACK;'),
    sql.replace('pg_catalog.count(*)', 'pg_catalog.pg_sleep(1)'),
  ]) {
    assert.throws(() => auditSql(altered), /Inventory SQL/);
  }
});

test('validates TLS and rejects connection parameter overrides without disclosing URLs', () => {
  const connection = connectionEnv(db, '/tmp/test-ca');
  assert.equal(connection.PGSSLROOTCERT, '/tmp/test-ca');
  assert.equal(
    connection.PGOPTIONS,
    '-c default_transaction_read_only=on -c statement_timeout=30000 -c lock_timeout=5000'
  );
  for (const url of [
    db + '&options=private',
    db + '&sslmode=require',
    db.replace('verify-full', 'disable'),
    'https://private',
  ]) {
    assert.throws(() => connectionEnv(url), {
      message:
        'Invalid read-only Postgres URL. Provide credentials and a supported TLS sslmode.',
    });
  }
});

test('runs Supabase and skips optional Hive when its credential is missing', async () => {
  const result = await collectInventory({
    env: { ...env, INCLUDE_HIVE_POSTGRES: 'true' },
    execSql(query, connection) {
      assert.match(query, /^BEGIN;\nSET TRANSACTION READ ONLY;/);
      assert.match(query, /ROLLBACK;\n$/);
      assert.match(query, /current_setting\('transaction_read_only'\) = 'on'/);
      assert.match(query, /NOT rolsuper AND current_user <> 'postgres'/);
      assert.match(
        query,
        /\\if :inventory_role_ok\nSELECT 'readonly-role-ok';/
      );
      assert.match(connection.PGOPTIONS, /default_transaction_read_only=on/);
      return aggregateOutput(query, {
        email: 'private@example.test',
        user_id: 'internal',
      });
    },
  });
  assert.deepEqual(result.supabase.rows[0], {
    table_name: 'hive_members',
    row_count: 3,
  });
  assert.deepEqual(result.hive, {
    status: 'skipped_missing_readonly_secret',
    missing: [prefix + 'HIVE_DB_URL'],
  });
});

test('fails closed on missing Supabase credentials and refused roles', async () => {
  await assert.rejects(
    collectInventory({
      env: { INVENTORY_ACK_ID: env.INVENTORY_ACK_ID },
      execSql: assert.fail,
    }),
    /SUPABASE_DB_URL/
  );
  await assert.rejects(
    collectInventory({ env, execSql: () => '' }),
    /non-superuser read-only role/
  );
});

test('rejects invalid metadata and redacts database errors', async () => {
  await assert.rejects(
    collectInventory({
      env,
      execSql: (query) =>
        aggregateOutput(query, { latest_created_at: 'private' }),
    }),
    /invalid metadata/
  );
  await assert.rejects(
    collectInventory({
      env,
      execSql: (query) => aggregateOutput(query, { row_count: '-1' }),
    }),
    /invalid count/
  );
  await assert.rejects(
    collectInventory({
      env,
      execSql() {
        throw new Error(db);
      },
    }),
    {
      message:
        'Read-only inventory query failed. Check role grants, TLS, and migration readiness.',
    }
  );
});

test('prefers HTTPS OIDC and can run both sections using exchanged credentials', async () => {
  const requests = [];
  const connections = [];
  const result = await collectInventory({
    env: {
      ...env,
      INCLUDE_HIVE_POSTGRES: 'true',
      ACTIONS_ID_TOKEN_REQUEST_URL:
        'https://github.example.test/token?existing=1',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
      [prefix + 'OIDC_EXCHANGE_URL']: 'https://exchange.example.test',
      [prefix + 'OIDC_AUDIENCE']: 'inventory',
    },
    async fetchImpl(url, options) {
      requests.push({ url, options });
      return {
        ok: true,
        json: async () =>
          requests.length === 1
            ? { value: 'oidc-token' }
            : {
                supabase_db_url: db.replace('/worlds?', '/supabase?'),
                hive_db_url: db.replace('/worlds?', '/hive?'),
              },
      };
    },
    execSql(query, connection) {
      connections.push(connection.PGDATABASE);
      return aggregateOutput(query);
    },
  });
  assert.equal(requests[0].url.searchParams.get('audience'), 'inventory');
  assert.equal(
    requests[0].options.headers.Authorization,
    'Bearer request-token'
  );
  assert.equal(requests[1].options.headers.Authorization, 'Bearer oidc-token');
  assert.equal(requests[1].options.redirect, 'error');
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    ack_id: 'release:123',
    include_hive_postgres: true,
  });
  assert.deepEqual(connections, ['supabase', 'hive']);
  assert.equal(result.hive.rows.length, 20);
});

test('rejects insecure exchange endpoints before fetching or connecting', async () => {
  await assert.rejects(
    collectInventory({
      env: {
        ...env,
        [prefix + 'OIDC_EXCHANGE_URL']: 'http://exchange.example.test',
      },
      fetchImpl: assert.fail,
      execSql: assert.fail,
    }),
    /OIDC endpoints must be HTTPS/
  );
});
