// Shared by the ESM migration CLI and Playwright's CommonJS test loader.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const app = resolve(__dirname, '..');
const databaseId = 'f03b16a0-6699-4f32-85a8-9a42e0d86c17';
const local = ['--local', '--persist-to', '.void'];

function database() {
  const config = JSON.parse(
    readFileSync(resolve(app, 'cloudflare/d1-migrations.json'), 'utf8')
  );
  assert.deepEqual(config.d1_databases, [
    {
      binding: 'LETTIN_DB',
      database_name: 'tuturuuu-lettin',
      database_id: databaseId,
      migrations_dir: '../migrations',
    },
  ]);
  return databaseId;
}

// cf defaults to remote and does not accept a binding name. No caller-supplied
// option may change the database, history table or persistence directory.
function migrationArgs(args) {
  if (args.length !== 1 || args[0] !== '--local')
    throw new Error('Only --local is supported');
  return [
    'd1',
    'migrations',
    'apply',
    database(),
    '--dir',
    'migrations',
    '--table',
    'd1_migrations',
    ...local,
  ];
}

function localFixtureArgs(statements) {
  return [
    'd1',
    'raw',
    database(),
    ...local,
    '--batch',
    JSON.stringify(statements.map((sql) => ({ sql }))),
  ];
}

function appliedMigrations(stdout) {
  const result = JSON.parse(stdout);
  if (
    !Array.isArray(result) ||
    result.some((row) => row?.status !== '✅' || !row.name)
  )
    throw new Error('D1 did not confirm all migrations');
  return result.length;
}

exports.appliedMigrations = appliedMigrations;
exports.localFixtureArgs = localFixtureArgs;
exports.migrationArgs = migrationArgs;
