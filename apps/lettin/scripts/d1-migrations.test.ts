// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';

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

it('names that config in both migrate scripts and keeps local ones local', () => {
  const { scripts } = JSON.parse(readFileSync(app('package.json'), 'utf8'));
  const config = '--config cloudflare/d1-migrations.json';
  expect(scripts['db:migrate:local']).toContain(
    `--local ${config} --persist-to .void`
  );
  expect(scripts['db:migrate:local']).not.toContain('--remote');
  expect(scripts['db:migrate:remote']).toContain(`--remote ${config}`);
});
