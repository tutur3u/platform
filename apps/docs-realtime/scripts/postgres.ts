import assert from 'node:assert/strict';
import { join } from 'node:path';

const migration = new URL(
  '../../database/supabase/migrations/20261129042000_docs_realtime_pilot.sql',
  import.meta.url
);

function execute(command: string[], stdin?: string) {
  return Bun.spawnSync(command, {
    stdin: stdin ? new TextEncoder().encode(stdin) : undefined,
  });
}

export function postgresFixture(root: string) {
  const data = join(root, 'pg');
  const init = execute([
    'initdb',
    '-D',
    data,
    '--auth=trust',
    '--no-locale',
    '--encoding=UTF8',
  ]);
  assert.equal(init.exitCode, 0, init.stderr.toString());
  const exit = execute([
    'pg_ctl',
    '-D',
    data,
    '-l',
    join(root, 'pg.log'),
    '-o',
    `-k ${root} -c listen_addresses='' -p 8796`,
    '-w',
    'start',
  ]);
  assert.equal(exit.exitCode, 0, exit.stderr.toString());

  const query = (input: string, vars: Record<string, string> = {}) =>
    execute(
      [
        'psql',
        '-XAtq',
        '-h',
        root,
        '-p',
        '8796',
        '-d',
        'postgres',
        '-v',
        'ON_ERROR_STOP=1',
        ...Object.entries(vars).flatMap(([key, value]) => [
          '-v',
          `${key}=${value}`,
        ]),
      ],
      input
    );
  const run = (input: string, vars?: Record<string, string>) => {
    const result = query(input, vars);
    assert.equal(result.exitCode, 0, result.stderr.toString());
    return result.stdout.toString().trim();
  };
  const stop = () => {
    const result = execute(['pg_ctl', '-D', data, '-m', 'fast', '-w', 'stop']);
    assert.equal(result.exitCode, 0, result.stderr.toString());
  };
  return { run, query, stop, migration };
}
