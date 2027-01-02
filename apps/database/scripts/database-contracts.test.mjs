import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  cleanDatabase,
  contracts,
  requireTap,
  runContracts,
} from './database-contracts.mjs';
import { rollbackRoundTrips } from './task-board-contract-profile.mjs';

const root = new URL('../../../', import.meta.url);
const workflow = readFileSync(
  new URL('.github/workflows/database-contracts.yaml', root),
  'utf8'
);
const files = execFileSync(
  'git',
  [
    'ls-files',
    '-z',
    'apps/database/supabase',
    'apps/database/rollbacks',
    'apps/database/verification',
  ],
  { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
)
  .split('\0')
  .filter(Boolean);
const PASS = 'BEGIN\n1..2\nok 1 - first\nok 2 - second\nROLLBACK\n';

/** Runs contracts against a stand-in Docker; `answer` replaces a test's TAP. */
async function run({ answer = () => PASS, ids, restore = () => {} } = {}) {
  const calls = [];
  const database = {
    container: 'db',
    docker(args) {
      calls.push(args);
      return args.includes('-f') ? answer(args.at(-1), args) : '';
    },
    async restore() {
      calls.push(['restore']);
      restore(calls.filter(([name]) => name === 'restore').length);
    },
  };
  const results = await runContracts({
    database,
    directory: '/staged',
    files,
    ids,
    repositoryRoot: new URL('.', root).pathname,
  });
  return { calls, results };
}
const passed = (results) =>
  Object.fromEntries(
    Object.entries(results).map(([id, result]) => [id, result.passed])
  );

test('every contract selects existing SQL fixtures', () => {
  assert.deepEqual(Object.keys(contracts), [
    'fee-lock',
    'calendar-generation',
    'task-board',
    'creator-identity',
    'free-member-limit',
  ]);
  for (const { name, fixtures } of Object.values(contracts)) {
    const selected = fixtures(files, new URL('.', root).pathname);
    assert.ok(selected.length > 0, name);
    for (const file of selected)
      assert.ok(
        existsSync(new URL(`apps/database/supabase/${file}`, root)),
        `${name}: ${file}`
      );
  }
});

test('each contract starts on a restored database', async () => {
  const { calls, results } = await run();
  assert.deepEqual(new Set(Object.values(passed(results))), new Set([true]));
  const order = calls
    .filter((args) => args[0] === 'restore' || args.includes('-f'))
    .map((args) => (args[0] === 'restore' ? 'restore' : 'test'))
    .join(' ');
  assert.match(order, /^restore( test)+( restore( test)+){4}$/u);
  const users = calls
    .filter((args) => args.includes('-f'))
    .map((args) => [args[args.indexOf('-U') + 1], args.at(-1)]);
  for (const [user, file] of users)
    assert.equal(
      user,
      /\/(calendar|free-workspace)-/u.test(file) ? 'postgres' : 'supabase_admin'
    );
});

test('psql stops on the first SQL error in every contract', async () => {
  const { calls } = await run();
  const scripts = calls.filter((args) => args.includes('psql'));
  assert.ok(scripts.length > 0);
  for (const args of scripts) {
    const settings = args.filter(
      (arg, index) =>
        args[index - 1] === '-v' && arg.startsWith('ON_ERROR_STOP=')
    );
    assert.deepEqual(settings, ['ON_ERROR_STOP=1'], args.at(-1));
  }
});

test('task board checks each rollback and the reapplied schema in order', async () => {
  const ids = ['task-board'];
  const { calls, results } = await run({ ids });
  assert.equal(results['task-board'].passed, true);
  const scripts = calls.filter((args) => args.includes('-f'));
  const catalog = 'function-catalog.sql';
  assert.deepEqual(
    scripts.map((args) => path.basename(args.at(-1))),
    [
      ...contracts['task-board']
        .fixtures(files, fileURLToPath(root))
        .map((file) => path.basename(file)),
      ...rollbackRoundTrips
        .filter(({ test }) => !test.includes('desktop-canary'))
        .flatMap(({ rollback, check, migration, test }) => [
          catalog,
          path.basename(rollback),
          path.basename(check),
          path.basename(migration),
          catalog,
          path.basename(test),
        ]),
      catalog,
      '20261229100046_desktop_canary_admin.rollback.sql',
      'desktop-canary-admin-rollback-roundtrip.sql',
      catalog,
      '20261229100043_desktop_canary_access.rollback.sql',
      'desktop-canary-access-rollback-roundtrip.sql',
      '20261229100043_desktop_canary_access.sql',
      catalog,
      'desktop-canary-access.sql',
      '20261229100046_desktop_canary_admin.sql',
      catalog,
      'desktop-canary-admin.sql',
    ]
  );
  const migrations = rollbackRoundTrips.flatMap(({ rollback, migration }) => [
    path.basename(rollback),
    path.basename(migration),
  ]);
  for (const args of scripts) {
    const migration = migrations.includes(path.basename(args.at(-1)));
    assert.equal(args.includes('-1'), migration);
    assert.equal(args.includes('set role postgres'), migration);
  }
});

test('a failed fixture after reapplying a migration fails the task board', async () => {
  for (const { migration, test: fixture } of rollbackRoundTrips) {
    let reapplied = false;
    const { results } = await run({
      ids: ['task-board'],
      answer(file) {
        if (path.basename(file) === path.basename(migration)) reapplied = true;
        if (reapplied && path.basename(file) === path.basename(fixture))
          return '1..1\nnot ok 1 - reapplied schema\n';
        return PASS;
      },
    });
    assert.equal(results['task-board'].passed, false, migration);
    assert.match(results['task-board'].log, /not ok 1 - reapplied schema/u);
    assert.match(results['task-board'].log, /Not every planned/u);
  }
});

test('a failed rollback check or changed catalog fails the task board', async () => {
  for (const { check } of rollbackRoundTrips) {
    const { results } = await run({
      ids: ['task-board'],
      answer: (file) => (file.endsWith(path.basename(check)) ? '' : PASS),
    });
    assert.match(results['task-board'].log, /Not every planned/u);
    assert.equal(results['task-board'].passed, false);
  }
  let reads = 0;
  const { results } = await run({
    ids: ['task-board'],
    answer: (file) =>
      file.endsWith('function-catalog.sql') ? String(++reads) : PASS,
  });
  assert.equal(results['task-board'].passed, false);
  assert.match(results['task-board'].log, /other functions/u);
});

test('one failed contract is reported and the others still run', async () => {
  for (const broken of [
    'fee-lock-tables',
    'calendar-event-guests',
    'task-board-retained-cycles',
    'public-creator-identity',
    'free-workspace-member-limit',
  ]) {
    const { results } = await run({
      answer: (file) =>
        file.includes(broken) ? PASS.replace('ok 2', 'not ok 2') : PASS,
    });
    const failed = Object.keys(results).filter((id) => !results[id].passed);
    assert.equal(Object.keys(results).length, 5);
    assert.equal(failed.length, 1, broken);
    assert.match(results[failed[0]].log, /not ok 2 - second/u);
  }
});

test('a crash of psql, Docker or the restore stays with its contract', async () => {
  const crashed = await run({
    answer(file) {
      if (!file.includes('/fee-lock-')) return PASS;
      throw Object.assign(new Error('exit 3'), {
        stdout: 'ok 1 - first',
        stderr: 'ERROR: relation is missing',
      });
    },
  });
  assert.deepEqual(passed(crashed.results), {
    'fee-lock': false,
    'calendar-generation': true,
    'task-board': true,
    'creator-identity': true,
    'free-member-limit': true,
  });
  assert.match(
    crashed.results['fee-lock'].log,
    /ok 1[\s\S]*relation is missing/u
  );
  const unrestored = await run({
    restore(count) {
      if (count === 2) throw new Error('No clean database');
    },
  });
  assert.deepEqual(passed(unrestored.results), {
    'fee-lock': true,
    'calendar-generation': false,
    'task-board': true,
    'creator-identity': true,
    'free-member-limit': true,
  });
});

test('only a complete, ordered and passing plan counts', () => {
  requireTap(PASS);
  for (const tap of [
    '',
    'ok 1 - first\n',
    '1..0 # SKIP\n',
    '1..3\nok 1 - a\nok 2 - b\n',
    '1..1\nok 1 - a\nok 2 - b\n',
    '1..2\nok 2 - b\nok 1 - a\n',
    '1..2\nok 1 - a\nnot ok 2 - b\n',
    '1..1\nok 1 - a\n1..1\n',
  ])
    assert.throws(() => requireTap(tap), /Not every planned/u, tap);
});

test('the copy is taken from a stopped server and put back before each start', async () => {
  const calls = [];
  let starting = 0;
  const docker = (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'inspect')
      return JSON.stringify([
        {
          Image: 'sha256:image',
          Mounts: [
            {
              Type: 'volume',
              Name: 'data',
              Destination: '/var/lib/postgresql/data',
            },
          ],
        },
      ]);
    if (args.includes('select 1') && (starting += 1) < 3)
      throw new Error('starting up');
    return '';
  };
  const database = await cleanDatabase({
    projectId: 'one',
    docker,
    wait: async () => {},
  });
  const taken = calls.findIndex((call) => call.includes('--volume=data:/from'));
  assert.ok(calls.findIndex((call) => call === 'wait supabase_db_one') < taken);
  assert.ok(calls[taken].includes('--volume=supabase_contract_copy_one:/to'));
  assert.ok(calls[taken].includes('Database cluster state'));
  calls.length = 0;
  await database.restore();
  assert.deepEqual(
    calls.map((call) => call.split(' ')[0]),
    ['stop', 'run', 'start', 'exec', 'exec', 'exec']
  );
  assert.ok(calls[1].includes('--volume=supabase_contract_copy_one:/from'));
  assert.ok(calls[1].includes('--volume=data:/to'));
  database.remove();
  assert.equal(calls.at(-1), 'volume rm supabase_contract_copy_one');
});

test('changes to either desktop Canary SQL test trigger database contracts', () => {
  const paths = workflow
    .split('    paths:\n')[1]
    .split('  workflow_dispatch:')[0];
  assert.ok(
    paths
      .split('\n')
      .includes("      - 'apps/database/supabase/tests/desktop-canary-*.sql'")
  );
});

test('the workflow shows every contract under its own name', () => {
  for (const [id, { name }] of Object.entries(contracts)) {
    const step = workflow.split(`      - name: ${name}\n`)[1];
    assert.ok(step, name);
    const [head] = step.split('\n      - ');
    assert.match(
      head,
      /if: \$\{\{ !cancelled\(\) && steps\.contracts\.outcome != 'skipped' \}\}/u
    );
    assert.ok(head.includes(`database-contracts/${id}")" = passed`), id);
    assert.doesNotMatch(head, /continue-on-error/u);
  }
});

function temporary(context) {
  const directory = mkdtempSync(path.join(tmpdir(), 'database-contracts-'));
  context.after(() => rmSync(directory, { force: true, recursive: true }));
  return directory;
}

test('the step of a contract is green only with a recorded pass', (context) => {
  for (const [id, { name }] of Object.entries(contracts)) {
    const [step] = workflow
      .split(`      - name: ${name}\n`)[1]
      .split('\n      - ');
    const script = step.split('run: |\n')[1];
    for (const [result, green] of [
      [undefined, false],
      ['', false],
      ['failed', false],
      ['passed', true],
    ]) {
      const directory = temporary(context);
      const results = path.join(directory, 'database-contracts');
      mkdirSync(results);
      if (result !== undefined) {
        writeFileSync(path.join(results, id), result);
        writeFileSync(path.join(results, `${id}.log`), 'log\n');
      }
      const { status } = spawnSync('bash', ['-e', '-c', script], {
        env: { ...process.env, RUNNER_TEMP: directory },
      });
      assert.equal(status === 0, green, `${id}: ${result ?? 'no result'}`);
    }
  }
});

test('the job keeps no credentials and runs no install scripts', () => {
  assert.equal(
    workflow.match(/uses: actions\/checkout@/gu).length,
    workflow.match(/persist-credentials: false/gu).length
  );
  assert.match(workflow, /bun install --frozen-lockfile --ignore-scripts\n/u);
});

// Runs the real script with stand-ins for Docker and the Supabase CLI.
async function verify(context, start, onStart = () => {}) {
  const directory = temporary(context);
  const results = path.join(directory, 'results');
  const program = (name, body) => {
    const file = path.join(directory, name);
    writeFileSync(file, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    return file;
  };
  program('docker', 'exit 0');
  const child = spawn(
    process.execPath,
    ['apps/database/scripts/verify-database-contracts.mjs'],
    {
      cwd: fileURLToPath(root),
      env: {
        ...process.env,
        CONTRACT_RESULTS: results,
        PATH: `${directory}:${process.env.PATH}`,
        SUPABASE_CLI_BINARY_OVERRIDE: program(
          'supabase',
          `case " $* " in *" start "*) echo starting-now; ${start};; esac`
        ),
      },
      stdio: ['ignore', 'pipe', 'ignore'],
    }
  );
  child.stdout.on('data', (text) => {
    if (String(text).includes('starting-now')) onStart(child);
  });
  const code = await new Promise((resolve) => child.on('close', resolve));
  return { code, results: readdirSync(results) };
}

test('a database that does not start is red and records no result', async (context) => {
  assert.deepEqual(await verify(context, 'exit 1'), { code: 1, results: [] });
});

test('a cancelled run is red and records no result', async (context) => {
  const cancelled = await verify(context, 'sleep 1', (child) => child.kill());
  assert.deepEqual(cancelled, { code: 143, results: [] });
});
