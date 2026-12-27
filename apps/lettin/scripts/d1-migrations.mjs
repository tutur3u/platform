import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../', import.meta.url));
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
export function migrationArgs(args, accountId) {
  const [mode] = args;
  if (args.length !== 1 || !['--local', '--remote'].includes(mode))
    throw new Error('Choose exactly one of --local or --remote');
  if (mode === '--remote' && !/^[a-f0-9]{32}$/i.test(accountId ?? ''))
    throw new Error('Remote migrations require CLOUDFLARE_ACCOUNT_ID');
  return [
    'd1',
    'migrations',
    'apply',
    database(),
    '--dir',
    'migrations',
    '--table',
    'd1_migrations',
    ...(mode === '--local' ? local : []),
  ];
}

export function localFixtureArgs(statements) {
  return [
    'd1',
    'raw',
    database(),
    ...local,
    '--batch',
    JSON.stringify(statements.map((sql) => ({ sql }))),
  ];
}

export function appliedMigrations(stdout) {
  const result = JSON.parse(stdout);
  if (
    !Array.isArray(result) ||
    result.some((row) => row?.status !== '✅' || !row.name)
  )
    throw new Error('D1 did not confirm all migrations');
  return result.length;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = migrationArgs(
    process.argv.slice(2),
    process.env.CLOUDFLARE_ACCOUNT_ID
  );
  const result = spawnSync(resolve(app, 'node_modules/.bin/cf'), args, {
    cwd: app,
    encoding: 'utf8',
    stdio: ['inherit', 'pipe', 'inherit'],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status ?? 1;
  else console.log('Applied D1 migrations:', appliedMigrations(result.stdout));
}
