import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appliedMigrations, migrationArgs } from './d1-helpers.cjs';

const app = fileURLToPath(new URL('../', import.meta.url));

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = migrationArgs(process.argv.slice(2));
  const result = spawnSync(resolve(app, 'node_modules/.bin/cf'), args, {
    cwd: app,
    encoding: 'utf8',
    stdio: ['inherit', 'pipe', 'inherit'],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status ?? 1;
  else console.log('Applied D1 migrations:', appliedMigrations(result.stdout));
}
