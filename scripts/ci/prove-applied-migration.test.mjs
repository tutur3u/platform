import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const { readWorkflow } = createRequire(import.meta.url)(
  './workflow-yaml-test-helper'
);
const script = fileURLToPath(
  new URL('./prove-applied-migration.mjs', import.meta.url)
);
const [earlier, version, later] = [
  '20261201000000',
  '20261202000000',
  '20261203000000',
];
const transaction = ['-- Adds one.\nbegin', 'create table a ()', 'commit'];
// Name, definition and writing transaction.
const before = [
  ['function private.f()', 'same text', '7'],
  ['relation private.gone', 'x', '7'],
  ['relation private.old', 'x', '7'],
  ['relation private.same', 'x', '7'],
  ['relation private.touched', 'x', '7'],
];
const after = [
  ['function private.f()', 'same text', '9'],
  ['relation private.a', 'y', '9'],
  ['relation private.old', 'x2', '9'],
  ['relation private.same', 'x', '7'],
  // The row of a table that only got a trigger.
  ['relation private.touched', 'x', '9'],
];
const written = after.slice(0, 3);

// Answers every kind of query and changes state when it applies or records.
const cli = `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.CALLS, JSON.stringify(args) + '\\n');
const state = JSON.parse(fs.readFileSync(process.env.STATE, 'utf8'));
const save = (next) => fs.writeFileSync(process.env.STATE, JSON.stringify({ ...state, ...next }));
const sql = args.at(-1);
const answer = (name, value) => console.log(JSON.stringify([{ [name]: value }]));
if (args[1] === 'up') save({ up: true });
else if (args[1] === 'repair') {
  const row = [args[5], 'x', 'm', '10'];
  save({ history: state.replaces ? [row] : [...state.history, row] });
} else if (sql.includes('json_build_array(version, statements)')) answer('record', JSON.stringify(state.record));
else if (sql.includes('query_to_xml')) answer('found', JSON.stringify(state.tables));
else if (sql.includes('pg_locks')) answer('open', state.open);
else if (sql.includes('md5(coalesce(statements')) answer('found', JSON.stringify(state.history));
else answer('found', JSON.stringify(args.includes('--remote') ? state.production : state.up ? state.after : state.before));
`;
const gh = `#!${process.execPath}
const { run, jobs, log } = JSON.parse(require('node:fs').readFileSync(process.env.STATE, 'utf8'));
const route = process.argv[3];
console.log(route.endsWith('/logs') ? log : JSON.stringify(route.includes('/attempts/1/jobs') ? { jobs } : run));
`;

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'prove-applied-migration-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'apps/database');
  const tools = join(root, 'scripts/ci');
  for (const path of ['supabase/migrations', 'bin']) {
    mkdirSync(join(dir, path), { recursive: true });
  }
  mkdirSync(tools, { recursive: true });
  mkdirSync(join(root, '.github/workflows'), { recursive: true });
  writeFileSync(join(root, '.github/workflows/supabase-production.yaml'), 'x');
  const copy = join(tools, 'prove-applied-migration.mjs');
  cpSync(script, copy);
  // Stands for the lease client: it fails when it is given a secret.
  writeFileSync(
    join(tools, 'deploy-coordinator-client.mjs'),
    "if (process.env.LEASE === 'lost' || process.env.SUPABASE_ACCESS_TOKEN || process.argv[2] !== 'check') process.exit(1);"
  );
  const path = (v) => join(dir, `supabase/migrations/${v}_x.sql`);
  for (const v of [earlier, version, later])
    writeFileSync(path(v), 'select 1;');
  writeFileSync(join(dir, 'bin/supabase'), cli, { mode: 0o755 });
  writeFileSync(join(dir, 'bin/gh'), gh, { mode: 0o755 });
  const git = (...args) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  const commit = () => {
    git('add', '-A');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  git('config', 'user.name', 'CI Fixture');
  git('config', 'user.email', 'ci@example.com');
  git('config', 'core.hooksPath', '/dev/null');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(root, '.gitignore'), 'expected.json\ncalls\nstate\n');
  const head = commit();
  const file = join(dir, 'expected.json');
  const calls = join(dir, 'calls');
  const sum = () =>
    createHash('sha256').update(readFileSync(file)).digest('hex');
  const run = (args, state, env = {}) => {
    rmSync(calls, { force: true });
    writeFileSync(join(dir, 'state'), JSON.stringify(state));
    const result = spawnSync(process.execPath, [copy, ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
        CALLS: calls,
        STATE: join(dir, 'state'),
        GITHUB_REPOSITORY: 'owner/repository',
        SUPABASE_ACCESS_TOKEN: 'fixture',
        EXPECTED_STATE_SHA256: existsSync(file) ? sum() : '',
        STOPPED_RUN_ID: '123456789',
        ...env,
      },
    });
    const commands = existsSync(calls)
      ? readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse)
      : [];
    return {
      status: result.status,
      error: result.stderr,
      output: result.stdout,
      proof: /^Proof to approve: (\w{64})$/mu.exec(result.stdout)?.[1],
      commands,
      repairs: commands.filter((args) => args[1] === 'repair'),
    };
  };
  const real = (state) => ({
    production: written,
    history: [[earlier, 'x', 'm', '8']],
    open: 0,
    ...state,
  });
  return {
    commit,
    file,
    head,
    path,
    expect: (state, v = version) =>
      run(['expect', v, file], {
        before,
        after,
        tables: [['pg_catalog', 'pg_proc']],
        record: [version, transaction],
        ...state,
      }),
    compare: (state, env) => run(['compare', file], real(state), env),
    record: (state, env) => run(['record', file], real(state), env),
    stopped: (state, id = '123456789') =>
      run(['stopped', version, id], {
        run: {
          path: '.github/workflows/supabase-production.yaml',
          event: 'workflow_dispatch',
          head_branch: 'main',
          head_repository: { full_name: 'owner/repository' },
          head_sha: head,
          run_attempt: 1,
          status: 'completed',
          conclusion: 'failure',
          ...state?.run,
        },
        jobs: [
          {
            id: 5,
            name: 'Migrate production database',
            conclusion: 'failure',
            completed_at: '2026-12-02T00:00:00Z',
            ...state?.job,
          },
        ],
        log: (
          state?.log ?? [
            `Applying migration ${earlier}_x.sql...`,
            `Applying migration ${version}_x.sql...`,
            'connection reset by peer (SQLSTATE 08006)',
          ]
        )
          .map((line) => `2026-12-02T00:00:00.0000000Z ${line}`)
          .join('\n'),
      }),
  };
}

test('the expected state is everything the one file writes and removes', (t) => {
  const { expect, file } = setup(t);
  const { status, commands } = expect({
    tables: [
      ['pg_catalog', 'pg_proc'],
      ['private', 'settings'],
    ],
  });
  assert.equal(status, 0);
  const { blob, ...state } = JSON.parse(readFileSync(file, 'utf8'));
  assert.match(blob, /^[a-f0-9]{40}$/u);
  assert.deepEqual(state, {
    version,
    commitsItself: true,
    // A function replaced by the same text counts, an untouched one does not.
    objects: [
      { key: 'function private.f()', value: 'same text', own: true },
      { key: 'relation private.a', value: 'y', own: true },
      { key: 'relation private.old', value: 'x2', own: false },
    ],
    removed: ['relation private.gone'],
    created: ['private.a'],
  });
  assert.ok(commands.every((args) => !args.includes('--remote')));
});

test('a file that proves nothing is refused', (t) => {
  const { expect, compare } = setup(t);
  assert.match(expect({ record: [later, transaction] }).error, /Another/u);
  assert.match(expect({ after: before }).error, /nothing to compare/u);
  const [, , old] = after;
  assert.match(
    expect({ after: [...before, old] }).error,
    /nothing to compare/u
  );
  assert.match(
    expect({ after: [...after, ['relation private.b', 'z', '10', 2]] }).error,
    /one transaction/u
  );
  assert.match(
    expect({ tables: [['pg_catalog', 'pg_event_trigger']] }).error,
    /does not cover: pg_event_trigger/u
  );
  for (const statements of [
    ['create table a ()'],
    ['create table a ()', 'begin', 'commit'],
    ['begin', 'create table a ()'],
    ['begin', 'create table a ()', 'commit', 'select 1'],
    ['begin', 'select 1', 'commit', 'begin', 'select 2', 'commit'],
    ['begin', '/* c */ savepoint s', 'commit'],
    ['begin', '-- c\nrollback', 'commit'],
  ]) {
    assert.equal(expect({ record: [version, statements] }).status, 0);
    const { status, error } = compare();
    assert.equal(status, 1, statements.join('; '));
    assert.match(error, /no single transaction/u);
  }
});

test('production must hold every object of the file, written at once', (t) => {
  const { expect, compare } = setup(t);
  expect();
  const proof = compare();
  assert.equal(proof.status, 0, proof.error);
  assert.ok(proof.proof);
  assert.ok(
    proof.commands.every((args) =>
      ['query', '--read-only', '--remote'].every((part) => args.includes(part))
    )
  );
  const [changed, added, old] = written;
  // The row of an existing table can keep the number of an older transaction.
  const kept = ['relation private.old', 'x2', '7'];
  assert.equal(compare({ production: [changed, added, kept] }).status, 0);
  for (const [production, reason] of [
    [[], /3 objects differ, 0 are unknown/u],
    [[changed, old], /1 objects differ/u],
    [[['function private.f()', 'secret', '9'], added, old], /1 objects/u],
    [[...written, before[1]], /1 objects differ/u],
    [[...written, ['policy private.a.hidden', 'z', '9']], /1 are unknown/u],
    [[changed, [added[0], added[1], '10'], old], /not written by one/u],
    [[changed, added, old].map((row) => row.with(2, '6')), /older/u],
  ]) {
    const { status, error, output } = compare({ production });
    assert.equal(status, 1);
    assert.match(error, reason);
    // The public log never shows what production has instead.
    assert.doesNotMatch(error + output, /secret|hidden|Proof to approve/u);
  }
  // Transaction numbers start again after 2^32.
  const since = (earlierWriter, writer) =>
    compare({
      history: [[earlier, 'x', 'm', earlierWriter]],
      production: written.map((row) => row.with(2, writer)),
    });
  assert.equal(since('4294967290', '9').status, 0);
  for (const [earlierWriter, writer] of [
    ['9', '4294967290'],
    ['9', '9'],
  ]) {
    assert.match(since(earlierWriter, writer).error, /older/u);
  }
  assert.match(
    compare({}, { EXPECTED_STATE_SHA256: '0' }).error,
    /not the expected state/u
  );
});

test('only the next migration without a record can be recorded', (t) => {
  const { expect, compare, record } = setup(t);
  expect();
  const [first, this_, next] = [earlier, version, later].map((v, i) => [
    ...[v, 'x', 'm', String(8 + i)],
  ]);
  // The newest recorded migration can be compared, without a proof to approve.
  const recorded = compare({ history: [first, this_] });
  assert.equal(recorded.status, 0);
  assert.equal(recorded.proof, undefined);
  for (const history of [[], [this_], [first, next], [first, this_, next]]) {
    assert.equal(compare({ history }).status, 1);
  }
  const { proof } = compare();
  const approved = { RECORD_PROOF: proof };
  const done = record({}, approved);
  assert.equal(done.status, 0, done.error);
  assert.deepEqual(done.repairs, [
    [
      ...['migration', 'repair', '--remote', '--status', 'applied'],
      ...[version, '--yes'],
    ],
  ]);
  for (const [state, env] of [
    [{}, {}],
    [{}, { RECORD_PROOF: `${proof.slice(0, -1)}x` }],
    [{}, { ...approved, STOPPED_RUN_ID: '987654321' }],
    [{}, { ...approved, STOPPED_RUN_ID: '' }],
    [{}, { ...approved, LEASE: 'lost' }],
    [{ open: 1 }, approved],
    [{ history: [first, this_] }, approved],
    [{ history: [[earlier, 'x', 'other', '8']] }, approved],
  ]) {
    const { status, repairs } = record(state, env);
    assert.equal(status, 1);
    assert.deepEqual(repairs, []);
  }
  assert.match(record({ replaces: true }, approved).error, /STOP/u);
});

test('no command runs without exactly one version', (t) => {
  const { expect, file, record } = setup(t);
  const two = `${version} ${later}`;
  for (const wrong of ['', 'x', two, `${version}\n`, version.slice(1)]) {
    assert.deepEqual(expect({}, wrong).commands, []);
  }
  expect();
  const state = JSON.parse(readFileSync(file, 'utf8'));
  for (const wrong of ['', null, 'x', two, [version], [version, later]]) {
    writeFileSync(file, JSON.stringify({ ...state, version: wrong }));
    const { status, commands } = record({}, { RECORD_PROOF: 'x' });
    assert.equal(status, 1);
    assert.deepEqual(commands, []);
  }
  delete state.version;
  writeFileSync(file, JSON.stringify(state));
  assert.deepEqual(record().commands, []);
});

test('the proof belongs to the run that stopped and to the same file', (t) => {
  const { commit, compare, expect, path, stopped } = setup(t);
  const good = stopped();
  assert.equal(good.status, 0, good.error);
  for (const state of [
    { run: { path: '.github/workflows/other.yaml' } },
    { run: { event: 'workflow_run' } },
    { run: { head_branch: 'feature' } },
    { run: { head_repository: { full_name: 'other/repository' } } },
    { run: { conclusion: 'success' } },
    { run: { run_attempt: 2 } },
    { run: { head_sha: 'f'.repeat(40) } },
    { job: { conclusion: 'skipped' } },
    { job: { completed_at: new Date().toISOString() } },
    { log: ['nothing'] },
    { log: [`Applying migration ${earlier}_x.sql...`] },
    {
      log: [
        `Applying migration ${version}_x.sql...`,
        'ERROR: wrong (SQLSTATE 42710)',
      ],
    },
    {
      log: [
        `Applying migration ${version}_x.sql...`,
        'Finished supabase db push.',
      ],
    },
  ]) {
    assert.equal(stopped(state).status, 1, JSON.stringify(state));
  }
  assert.equal(stopped({}, '').status, 1);
  expect();
  writeFileSync(path(version), 'select 1; -- note');
  commit();
  assert.match(stopped().error, /not the one that the run applied/u);
  assert.match(compare().error, /another file/u);
});

test('the workflow records only an approved proof under the release lease', () => {
  const { jobs, on } = readWorkflow('supabase-production.yaml', { raw: true });
  const { inputs } = on.workflow_dispatch;
  for (const name of ['unrecorded_version', 'stopped_run_id', 'record_proof']) {
    assert.equal(inputs[name].default, '');
  }
  for (const id of ['evaluate-prerequisites', 'deploy']) {
    assert.match(jobs[id].if, /inputs\.unrecorded_version == ''/u);
  }
  const build = jobs['expected-state'];
  const job = jobs['record-unrecorded'];
  assert.equal(build.if, job.if);
  for (const condition of [
    "github.ref == 'refs/heads/main'",
    'github.run_attempt == 1',
    'inputs.expected_sha == github.sha',
    "inputs.unrecorded_version != ''",
  ]) {
    assert.ok(job.if.includes(condition), condition);
  }
  // Migration SQL runs only where there is nothing to steal.
  assert.equal(build.environment, undefined);
  assert.deepEqual(build.permissions, { actions: 'read', contents: 'read' });
  assert.ok(!JSON.stringify(build).includes('secrets.'));
  assert.ok(!JSON.stringify(build).includes('--remote'));
  // Nothing here can move the production marker or apply a migration.
  assert.deepEqual(job.permissions, { contents: 'read', 'id-token': 'write' });
  assert.ok(!JSON.stringify([build, job]).includes('db push'));
  const at = (name) => job.steps.findIndex((step) => step.name === name);
  const write = at('Record the approved migration');
  const compare = at('Compare production with the expected state');
  assert.equal(job.steps[compare].if, "inputs.record_proof == ''");
  assert.ok(!JSON.stringify(job.steps[compare]).includes('DB_PASSWORD'));
  assert.equal(job.steps[write - 1].with.phase, 'check');
  assert.equal(job.steps.at(-1).with.phase, 'finish');
  for (const step of job.steps.slice(
    at('Require coordinated main source'),
    -2
  )) {
    assert.match(step.if, /^inputs\.record_proof != ''/u);
  }
  assert.match(
    job.steps[write].if,
    /coordinator\.outputs\.publish == 'true'$/u
  );
  assert.deepEqual(
    job.steps
      .filter((step) => JSON.stringify(step).includes('secrets.'))
      .map((step) => step.name),
    [
      'Compare production with the expected state',
      'Record the approved migration',
    ]
  );
  assert.ok(!JSON.stringify(jobs).includes('migration repair'));
});
