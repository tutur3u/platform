// Database contracts that share one local database. The schema is applied once.
// Before each contract the database server restarts on a copy of the data taken
// right after that, so no contract sees rows, roles or settings of another.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  rollbackRoundTrips,
  taskBoardContractFixtures,
} from './task-board-contract-profile.mjs';

/** The SQL fixtures of each contract, relative to apps/database/supabase. */
export const contracts = {
  'fee-lock': {
    name: 'Fee lock database contract',
    fixtures: (files) =>
      files
        .filter((file) =>
          /^apps\/database\/supabase\/tests\/fee-lock-[a-z0-9-]+\.sql$/u.test(
            file
          )
        )
        .map((file) => `tests/${path.basename(file)}`)
        .sort(),
  },
  'calendar-generation': {
    name: 'Calendar generation database contract',
    // Fixtures run as postgres: platform-role write guards reject
    // supabase_admin, and the dblink helper connects as postgres.
    user: 'postgres',
    variables: ['require_dblink=1'],
    fixtures: () => [
      'tests/calendar-provider-saga.sql',
      'tests/calendar-google-mutation-replay.sql',
      'tests/calendar-google-import-generation.sql',
      'tests/calendar-auth-token-deactivation.sql',
      'tests/calendar-event-guests.sql',
    ],
  },
  'task-board': {
    name: 'Task board database contract',
    roundTrips: rollbackRoundTrips,
    fixtures: (files, repositoryRoot) =>
      taskBoardContractFixtures({
        args: ['--profile=retained-workspace-cycles'],
        trackedFiles: files,
        readSource: (file) => readFileSync(path.resolve(repositoryRoot, file)),
      }),
  },
  'creator-identity': {
    name: 'Creator identity database contract',
    fixtures: () => [
      'tests/public-creator-identity.sql',
      'tests/profile-media-upload-limits.sql',
      'tests/private-details-auth-email.sql',
    ],
  },
  'free-member-limit': {
    name: 'Free member limit database contract',
    // The race for the last place needs a second session through dblink.
    user: 'postgres',
    variables: ['require_dblink=1'],
    fixtures: () => ['tests/free-workspace-member-limit.sql'],
  },
};

/** Throws unless every planned pgTAP assertion ran in order and passed. */
export function requireTap(tap) {
  const plans = [...tap.matchAll(/^1\.\.(\d+)$/gm)].map(([, count]) =>
    Number(count)
  );
  const passes = [...tap.matchAll(/^ok (\d+) - /gm)].map(([, index]) =>
    Number(index)
  );
  if (
    plans.length !== 1 ||
    plans[0] === 0 ||
    /^not ok /mu.test(tap) ||
    passes.length !== plans[0] ||
    !passes.every((index, position) => index === position + 1)
  )
    throw new Error('Not every planned assertion ran and passed');
}

const runDocker = (args, timeout = 10 * 60_000) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout,
  });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const psql = (container, user, ...args) => [
  'exec',
  container,
  'psql',
  '-X',
  '-A',
  '-t',
  '-v',
  'ON_ERROR_STOP=1',
  '-U',
  user,
  '--dbname',
  'postgres',
  ...args,
];

/**
 * Copies the volume of the running database once. `restore` puts the copy back
 * and starts the server on it, `remove` deletes the copy.
 */
export async function cleanDatabase({
  projectId,
  docker = runDocker,
  wait = pause,
}) {
  const container = `supabase_db_${projectId}`;
  const copy = `supabase_contract_copy_${projectId}`;
  const [details] = JSON.parse(docker(['inspect', container]));
  const volume = details.Mounts.find(
    (mount) =>
      mount.Type === 'volume' &&
      mount.Destination === '/var/lib/postgresql/data'
  )?.Name;
  if (!volume) throw new Error('The database has no data volume');

  // A server that did not shut down cleanly is no clean starting point.
  const transfer = (from, to) =>
    docker([
      'run',
      '--rm',
      '--pull=never',
      '--network=none',
      '--user=root',
      `--volume=${from}:/from`,
      `--volume=${to}:/to`,
      '--entrypoint=/bin/sh',
      details.Image,
      '-euc',
      'pg_controldata /from | grep -Eq "^Database cluster state: +shut down$"; find /to -mindepth 1 -delete; cp -a /from/. /to/',
    ]);

  // The server must stay down while its files are copied.
  docker(['update', '--restart=no', container]);
  docker(['exec', '--user=postgres', container, 'sh', '-c', STOP_SERVER]);
  docker(['wait', container], 90_000);
  docker(['volume', 'create', copy]);
  const remove = () => docker(['volume', 'rm', copy]);
  try {
    transfer(volume, copy);
  } catch (error) {
    remove();
    throw error;
  }

  return {
    container,
    docker,
    remove,
    async restore() {
      docker(['stop', '--time=0', container]);
      transfer(copy, volume);
      docker(['start', container]);
      for (let attempt = 0; ; attempt += 1) {
        try {
          docker(psql(container, 'supabase_admin', '-c', 'select 1'));
          return;
        } catch (error) {
          if (attempt >= 60) throw error;
        }
        await wait(1000);
      }
    },
  };
}

// Stopping the server ends the container and with it this command.
const STOP_SERVER =
  '(sleep 1; kill -INT "$(head -n 1 /var/lib/postgresql/data/postmaster.pid)") >/dev/null 2>&1 &';

/**
 * Runs each contract on the clean database, whatever happened to the others.
 * Returns `{ [id]: { passed, log } }`.
 */
export async function runContracts({
  database,
  directory,
  files,
  ids = Object.keys(contracts),
  report = () => {},
  repositoryRoot,
}) {
  const { container, docker } = database;
  const results = {};
  for (const id of ids) {
    const {
      user = 'supabase_admin',
      variables = [],
      fixtures,
      roundTrips = [],
    } = contracts[id];
    const log = [];
    let passed = false;
    try {
      const selected = fixtures(files, repositoryRoot);
      if (!selected.length) throw new Error('The contract has no SQL fixture');
      await database.restore();
      docker(['exec', container, 'rm', '-rf', '/tmp/contract']);
      docker(['exec', container, 'mkdir', '/tmp/contract']);
      docker([
        'cp',
        path.join(directory, 'supabase/tests/helpers'),
        `${container}:/tmp/contract/helpers`,
      ]);
      const execute = (source, args = []) => {
        const target = `/tmp/contract/${path.basename(source)}`;
        docker(['cp', source, `${container}:${target}`]);
        return docker(
          psql(
            container,
            user,
            ...variables.flatMap((variable) => ['-v', variable]),
            ...args,
            '-f',
            target
          )
        );
      };
      const check = (source) => {
        log.push(`SQL fixture: ${path.basename(source)}`);
        const tap = execute(source);
        log.push(tap);
        requireTap(tap);
      };
      for (const fixture of selected)
        check(path.join(directory, 'supabase', fixture));

      // The admin migration replaces functions from the access migration.
      // Check the latter with its own schema and grants before restoring Admin.
      const admin = roundTrips.find(({ test }) =>
        test.endsWith('/desktop-canary-admin.sql')
      );
      const access =
        admin &&
        roundTrips.find(({ test }) =>
          test.endsWith('/desktop-canary-access.sql')
        );
      const roundTrip = ({ rollback, migration, check: rolledBack, test }) => {
        const source = (file) => path.resolve(repositoryRoot, file);
        const catalog = source(
          'apps/database/verification/function-catalog.sql'
        );
        const applied = execute(catalog);
        const asMigration = ['-1', '-c', 'set role postgres'];
        execute(source(rollback), asMigration);
        check(source(rolledBack));
        if (test === admin?.test) {
          if (!access) throw new Error('Missing Canary access migration');
          roundTrip(access);
        }
        execute(source(migration), asMigration);
        if (execute(catalog) !== applied)
          throw new Error(`Applied again, ${migration} gives other functions`);
        check(source(test));
      };
      for (const trip of roundTrips) {
        if (trip !== access) roundTrip(trip);
      }
      passed = true;
    } catch (error) {
      // psql prints assertions before the statement that stopped it.
      log.push(
        ...[error.stdout, error.stderr, error.message]
          .filter(Boolean)
          .map(String)
      );
    }
    results[id] = { passed, log: log.join('\n') };
    report(id, results[id]);
  }
  return results;
}
