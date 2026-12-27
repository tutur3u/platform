// @vitest-environment node
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import {
  appliedMigrations,
  localFixtureArgs,
  migrationArgs,
} from './d1-migrations.mjs';

vi.mock('void/config', () => ({ defineConfig: (config: unknown) => config }));

const app = (path: string) =>
  fileURLToPath(new URL(`../${path}`, import.meta.url));

it('migrates the same D1 database the Worker binds', async () => {
  const migrations = JSON.parse(
    readFileSync(app('cloudflare/d1-migrations.json'), 'utf8')
  );
  const { default: worker } = (await import('../void.config')) as unknown as {
    default: { cloudflare: { d1_databases: Record<string, string>[] } };
  };
  expect(migrations.d1_databases).toEqual(
    worker.cloudflare.d1_databases.map((database) => ({
      ...database,
      migrations_dir: '../migrations',
    }))
  );
  expect(existsSync(app('migrations/0001_worldbuilding.sql'))).toBe(true);
});

const id = 'f03b16a0-6699-4f32-85a8-9a42e0d86c17';
const apply = [
  'd1',
  'migrations',
  'apply',
  id,
  '--dir',
  'migrations',
  '--table',
  'd1_migrations',
];

it('pins the migration target and shares the E2E Worker’s local state', () => {
  const { scripts } = JSON.parse(readFileSync(app('package.json'), 'utf8'));
  expect(scripts['db:migrate:local']).toBe(
    'node scripts/d1-migrations.mjs --local'
  );
  expect(scripts['db:migrate:remote']).toBe(
    'node scripts/d1-migrations.mjs --remote'
  );
  const local = ['--local', '--persist-to', '.void'];
  expect(migrationArgs(['--local'], undefined)).toEqual([...apply, ...local]);
  expect(migrationArgs(['--remote'], 'a'.repeat(32))).toEqual(apply);
  expect(localFixtureArgs(['SELECT 1', 'SELECT 2'])).toEqual([
    'd1',
    'raw',
    id,
    ...local,
    '--batch',
    '[{"sql":"SELECT 1"},{"sql":"SELECT 2"}]',
  ]);
});

it('rejects implicit remote mode, conflicting flags and missing accounts', () => {
  for (const args of [
    [],
    ['--other'],
    ['--local', '--remote'],
    ['--remote', '--dir', '.'],
  ])
    expect(() => migrationArgs(args, 'b'.repeat(32))).toThrow(/exactly one/);
  for (const account of [undefined, '', 'wrong-account'])
    expect(() => migrationArgs(['--remote'], account)).toThrow(/ACCOUNT_ID/);
});

it('requires successful migration receipts, including the no-op case', () => {
  expect(appliedMigrations('[]')).toBe(0);
  expect(appliedMigrations('[{"name":"0001.sql","status":"✅"}]')).toBe(1);
  for (const output of ['', '{}', '[{"name":"0001.sql","status":"❌"}]'])
    expect(() => appliedMigrations(output)).toThrow();
});

it('applies each migration once and shares local state with fixture batches', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'lettin-d1-'));
  const run = (args: string[]) => {
    expect(args).toContain('--local');
    return execFileSync(app('node_modules/.bin/cf'), args, {
      cwd,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: cwd, CI: 'true', NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15_000,
    });
  };
  try {
    cpSync(app('migrations'), join(cwd, 'migrations'), { recursive: true });
    const files = readdirSync(app('migrations')).filter((f) =>
      f.endsWith('.sql')
    );
    const args = migrationArgs(['--local'], undefined);
    expect(appliedMigrations(run(args))).toBe(files.length);
    expect(existsSync(join(cwd, '.void', 'v3'))).toBe(true);
    const rows = JSON.parse(
      run(
        localFixtureArgs([
          "INSERT INTO creators(user_id) VALUES ('fixture')",
          'SELECT user_id FROM creators',
          'SELECT name FROM d1_migrations ORDER BY id',
        ])
      )
    );
    expect(rows[1].results.rows).toEqual([['fixture']]);
    expect(rows[2].results.rows).toEqual(files.sort().map((name) => [name]));
    expect(appliedMigrations(run(args))).toBe(0);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 50_000);
