#!/usr/bin/env node
// Rehearses the finance transaction visibility migrations on a complete schema
// in an isolated Supabase project:
//   1. start without the migrations; the new fixture must fail there
//   2. apply them; no existing function may change signature, owner or grants,
//      except the one that is closed to signed-in members
//   3. run the finance fixtures that touch the rewritten functions
//   4. apply them again; nothing may change, and the fixtures must still pass
//   5. roll back, twice; every earlier function body and grant must return, and
//      the rule's rollback must refuse to run before the others
//   6. apply them once more; the result must equal the first apply
//   7. add a function as the later finance totals migrations do; the files that
//      would undo those must refuse to run
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { ensureSupabaseBinary, runCommand } from './run-supabase.js';
import {
  chooseAvailablePortBlock,
  deriveIsolatedIdentity,
  hasProjectCollision,
  removeDisposableRoot,
  runIsolatedLifecycle,
  stageDisposableProject,
} from './run-supabase-isolated.js';

const MIGRATIONS = [
  '20261223001500_finance_transaction_visibility_rule.sql',
  '20261223001600_finance_breakdowns_use_visibility_rule.sql',
  '20261223001700_finance_transaction_reads_use_visibility_rule.sql',
  '20261223001800_restrict_transaction_tag_totals.sql',
];
// Later migrations replace the functions these files create.
const REPLACED_LATER = MIGRATIONS.slice(1, 3);
const CLOSED_FUNCTION = 'public.get_transaction_count_by_tag(uuid)';
const ROLLBACKS = MIGRATIONS.toReversed().map((name) =>
  name.replace(/\.sql$/u, '.rollback.sql')
);
// These rollbacks name pg_catalog first, where PostgreSQL looks first anyway.
const OLD_SEARCH_PATH = 'search_path=private, public, pg_temp';
const ROLLED_BACK_SEARCH_PATH =
  'search_path=pg_catalog, private, public, pg_temp';
const NEW_FIXTURE = 'finance-transaction-visibility.sql';
const EXISTING_FIXTURES = [
  '20261027151200_definer-execute-inventory.sql',
  'anon-definer-migration-b.sql',
  'finance-category-breakdown-permissions.sql',
  'finance-everyday-report.sql',
  'finance-instruments-r2-regressions.sql',
  'finance-transaction-order-tiebreaker.sql',
  'finance-wallet-rpc-actor-guards.sql',
  'finance-workspace-boundaries.sql',
  'finance-workspace-scoping.sql',
  'mobile-activity-transaction-boundary.sql',
  'workspace-permission-activity-paths.sql',
  'workspace-permission-invoice-paths.sql',
];
const NEW_FUNCTIONS = [
  'private.finance_transaction_scope(uuid,uuid,boolean)',
  'private.get_category_breakdown_by_date(uuid,date,date,boolean,text,text,boolean)',
  'private.get_transaction_categories_with_amount(uuid,uuid)',
  'private.visible_finance_transactions(uuid,uuid,boolean)',
];

const repositoryRoot = process.cwd();
const git = (args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const headSha = git(['rev-parse', 'HEAD']).trim();
const identity = deriveIsolatedIdentity({
  headSha,
  repositoryPath: repositoryRoot,
});
const names = execFileSync('docker', ['ps', '-a', '--format', '{{.Names}}'], {
  encoding: 'utf8',
})
  .trim()
  .split('\n');
if (hasProjectCollision(identity.projectId, names))
  throw new Error('Owned isolated project collision');

// Leave out these migrations and any later one, so the project starts as the
// database looks just before them.
const trackedFiles = git(['ls-files', '-z', 'apps/database/supabase'])
  .split('\0')
  .filter(Boolean)
  .filter(
    (file) =>
      !(
        path.dirname(file).endsWith('/supabase/migrations') &&
        path.basename(file) >= MIGRATIONS[0]
      )
  );
const ports = await chooseAvailablePortBlock(identity);
const metadata = await stageDisposableProject({
  repositoryRoot,
  headSha,
  projectId: identity.projectId,
  basePort: ports.basePort,
  trackedFiles,
  testPath: `supabase/tests/${NEW_FIXTURE}`,
});
console.log(
  `Exact source: ${headSha}; isolated project: ${metadata.projectId}`
);

let binaryPath;
try {
  binaryPath = await ensureSupabaseBinary(
    path.resolve(repositoryRoot, 'apps/database')
  );
} catch (error) {
  await removeDisposableRoot(metadata.disposableRoot);
  throw error;
}

const container = `supabase_db_${metadata.projectId}`;

function psql(args) {
  return spawnSync(
    'docker',
    [
      'exec',
      container,
      ...['psql', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'],
      ...['-U', 'supabase_admin', '--dbname', 'postgres'],
      ...args,
    ],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }
  );
}

function psqlOrThrow(args) {
  const result = psql(args);
  if (result.status !== 0) throw new Error(result.stderr || 'psql failed');
  return result.stdout;
}

function copyIn(...segments) {
  const target = `/tmp/${segments.at(-1)}`;
  execFileSync('docker', [
    'cp',
    path.resolve(repositoryRoot, 'apps/database', ...segments),
    `${container}:${target}`,
  ]);
  return target;
}

/** Runs one pgTAP file. A missing plan, short run or error is a failure. */
function runFixture(fixture) {
  const result = psql(['-f', copyIn('supabase/tests', fixture)]);
  const lines = result.stdout.split(/\r?\n/u);
  const failed = lines.filter((line) => /^not ok\b/u.test(line));
  const passed = lines.filter((line) => /^ok\b/u.test(line)).length;
  const plans = lines.filter((line) => /^1\.\.\d+$/u.test(line));
  const ok =
    result.status === 0 &&
    failed.length === 0 &&
    plans.length === 1 &&
    Number(plans[0].slice(3)) === passed;
  return { failed, fixture, ok, passed, stderr: result.stderr.trim() };
}

function report(stage, { failed, fixture, ok, passed, stderr }) {
  console.log(
    `[${stage}] ${ok ? 'PASS' : 'FAIL'} ${fixture}: ${passed} ok, ${failed.length} not ok`
  );
  if (ok) return;
  for (const line of failed) console.log(`    ${line}`);
  if (stderr) console.log(`    ${stderr.slice(0, 3000)}`);
}

/** Everything a caller can notice, plus the settings and the body. */
function functionSnapshot() {
  const rows = psqlOrThrow([
    '-c',
    `select json_build_object(
       'name', n.nspname || '.' || p.proname || '(' || (
         select coalesce(string_agg(format_type(t, null), ',' order by i), '')
         from unnest(p.proargtypes::oid[]) with ordinality a(t, i)) || ')',
       'contract', json_build_array(
         pg_get_function_arguments(p.oid), pg_get_function_result(p.oid),
         p.prosecdef, p.provolatile, p.proowner::regrole,
         array(select acl::text from unnest(p.proacl) acl order by 1)),
       'config', coalesce(array_to_string(p.proconfig, '; '), ''),
       'body', p.prosrc)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and p.prokind = 'f'
     order by 1::text`,
  ]);
  return new Map(
    rows
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row))
      .map(({ body, config, contract, name }) => [
        name,
        { body, config, contract: JSON.stringify(contract) },
      ])
  );
}

/** As the CLI does it: owned by postgres, one transaction per file. */
function runMigration(migration) {
  return psql([
    '--single-transaction',
    '-c',
    'set role postgres',
    '-f',
    copyIn('supabase/migrations', migration),
  ]);
}

function applyMigrations() {
  for (const migration of MIGRATIONS) {
    const result = runMigration(migration);
    if (result.status !== 0)
      throw new Error(`${migration} fails: ${result.stderr.trim()}`);
  }
}

/** The contract a function must have after the migrations. */
function expectedContract(name, contract) {
  if (name !== CLOSED_FUNCTION) return contract;
  const parts = JSON.parse(contract);
  const grants = parts.pop();
  return JSON.stringify([
    ...parts,
    grants.filter((grant) => !grant.startsWith('authenticated=')),
  ]);
}

const outcome = ({ failed, ok, passed }) =>
  JSON.stringify({ failed, ok, passed });

/** Runs one rollback file as it is: it opens and commits its transaction. */
function runRollback(rollback) {
  return psql(['-c', 'set role postgres', '-f', copyIn('rollbacks', rollback)]);
}

function firstDifference(expected, actual) {
  const wanted = expected.split('\n');
  const found = actual.split('\n');
  const line = wanted.findIndex((text, index) => text !== found[index]);
  const at = line === -1 ? wanted.length : line;
  return `line ${at + 1}: expected ${JSON.stringify(wanted[at])}, found ${JSON.stringify(found[at])}`;
}

/** Compares the functions after a rollback with those before the migrations. */
function rollbackProblems(before, restored) {
  const problems = [...restored.keys()]
    .filter((name) => !before.has(name))
    .map((name) => `The rollback leaves ${name}`);
  for (const [name, expected] of before) {
    const actual = restored.get(name);
    if (!actual) {
      problems.push(`The rollback removes ${name}`);
      continue;
    }
    if (actual.contract !== expected.contract)
      problems.push(
        `The rollback changes the contract of ${name}\n  ${expected.contract}\n  ${actual.contract}`
      );
    if (actual.body !== expected.body)
      problems.push(
        `The rollback does not restore the body of ${name}, ${firstDifference(expected.body, actual.body)}`
      );
    const sameSettings =
      actual.config === expected.config ||
      (expected.config === OLD_SEARCH_PATH &&
        actual.config === ROLLED_BACK_SEARCH_PATH);
    if (!sameSettings)
      problems.push(
        `The rollback changes the settings of ${name}: ${expected.config} -> ${actual.config}`
      );
  }
  return problems;
}

function rehearseRollback({ after, baseline, before }) {
  const problems = [];
  const early = runRollback(ROLLBACKS.at(-1));
  if (early.status === 0 || !/Roll back .+ first/u.test(early.stderr))
    problems.push('The rule can be dropped while functions still read it');
  if (JSON.stringify([...functionSnapshot()]) !== JSON.stringify([...after]))
    problems.push('A refused rollback changed a function');

  for (const stage of ['rolled back', 'rolled back twice']) {
    for (const rollback of ROLLBACKS) {
      const result = runRollback(rollback);
      if (result.status !== 0)
        problems.push(`${rollback} fails (${stage}): ${result.stderr.trim()}`);
    }
    problems.push(
      ...rollbackProblems(before, functionSnapshot()).map(
        (problem) => `${problem} (${stage})`
      )
    );
  }

  const reverted = runFixture(NEW_FIXTURE);
  report('rolled back', reverted);
  if (reverted.ok) problems.push('The new fixture passes after the rollback');
  for (const fixture of EXISTING_FIXTURES) {
    const result = runFixture(fixture);
    report('rolled back', result);
    if (outcome(result) !== outcome(baseline.get(fixture)))
      problems.push(`${fixture} differs from its result before the migration`);
  }

  applyMigrations();
  if (JSON.stringify([...functionSnapshot()]) !== JSON.stringify([...after]))
    problems.push('Applying after a rollback gives a different result');
  const again = runFixture(NEW_FIXTURE);
  report('applied after rollback', again);
  if (!again.ok) problems.push('The new fixture fails after a second rollout');
  return problems;
}

/** Files that would undo the later finance totals must refuse to run. */
function rehearseLaterMigrations(after) {
  const problems = [];
  psqlOrThrow([
    '-c',
    `create function private.rehearsal_later_totals() returns integer language sql
     as 'select 1 /* private.visible_finance_flows */'`,
  ]);
  const withLater = JSON.stringify([...functionSnapshot()]);
  for (const migration of REPLACED_LATER) {
    const rollback = migration.replace(/\.sql$/u, '.rollback.sql');
    for (const [file, result] of [
      [migration, runMigration(migration)],
      [rollback, runRollback(rollback)],
    ]) {
      if (result.status === 0 || !/Roll back .+ first/u.test(result.stderr))
        problems.push(`${file} runs while later finance totals are live`);
    }
  }
  if (JSON.stringify([...functionSnapshot()]) !== withLater)
    problems.push('A refused file changed a function');
  psqlOrThrow(['-c', 'drop function private.rehearsal_later_totals()']);
  if (JSON.stringify([...functionSnapshot()]) !== JSON.stringify([...after]))
    problems.push('The check for later migrations leaves a change');
  return problems;
}

function rehearse() {
  const problems = [];
  const before = functionSnapshot();

  const early = runFixture(NEW_FIXTURE);
  report('before', early);
  if (early.ok || early.failed.length === 0)
    problems.push('The new fixture does not fail without the migration');
  const baseline = new Map(
    EXISTING_FIXTURES.map((fixture) => {
      const result = runFixture(fixture);
      report('before', result);
      return [fixture, result];
    })
  );

  applyMigrations();
  const after = functionSnapshot();
  for (const [name, { contract }] of before) {
    const now = after.get(name)?.contract;
    const expected = expectedContract(name, contract);
    if (now !== expected)
      problems.push(`Contract differs: ${name}\n  ${expected}\n  ${now}`);
  }
  if (
    after.get(CLOSED_FUNCTION)?.contract ===
    before.get(CLOSED_FUNCTION)?.contract
  )
    problems.push(`${CLOSED_FUNCTION} keeps its grants`);
  const added = [...after.keys()].filter((name) => !before.has(name)).sort();
  if (JSON.stringify(added) !== JSON.stringify(NEW_FUNCTIONS))
    problems.push(`Unexpected new functions: ${added.join(' ')}`);
  const changed = [...before.keys()].filter(
    (name) =>
      after.get(name)?.body !== before.get(name).body ||
      after.get(name)?.config !== before.get(name).config
  );
  console.log(
    `Applied. New: ${added.length}. Rewritten:\n  ${changed.join('\n  ')}`
  );

  const plan = psqlOrThrow([
    '-c',
    `explain select sum(amount) from private.visible_finance_transactions(
       '82230000-0000-4000-8000-000000000010', '82230000-0000-4000-8000-000000000002') t
     where t.taken_at >= now() - interval '1 day'`,
  ]);
  console.log(`Plan of a filtered read through the rule:\n${plan}`);
  if (/Function Scan on visible_finance_transactions/u.test(plan))
    problems.push('The rule is not merged into the plan of its caller');

  for (const stage of ['applied', 'applied twice']) {
    if (stage === 'applied twice') {
      applyMigrations();
      const again = functionSnapshot();
      if (JSON.stringify([...again]) !== JSON.stringify([...after]))
        problems.push('A second apply changed a function');
    }
    for (const fixture of [NEW_FIXTURE, ...EXISTING_FIXTURES]) {
      const result = runFixture(fixture);
      report(stage, result);
      if (!result.ok)
        problems.push(
          `${fixture} fails (${stage})${baseline.get(fixture)?.ok === false ? ', and already failed before the migration' : ''}`
        );
    }
  }

  problems.push(...rehearseRollback({ after, baseline, before }));
  problems.push(...rehearseLaterMigrations(after));

  for (const problem of problems) console.log(`PROBLEM: ${problem}`);
  console.log(
    problems.length === 0 ? 'Rehearsal passed.' : 'Rehearsal failed.'
  );
  return { code: problems.length === 0 ? 0 : 1 };
}

const excluded =
  'gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor';
const runner = async (command, args, cwd) => {
  if (args.includes('test')) return rehearse();
  // A fresh start has just applied every staged migration and the seed.
  if (args.includes('reset')) return { code: 0 };
  return runCommand(
    command,
    args.includes('start') ? [...args, '--exclude', excluded] : args,
    cwd,
    { stdio: 'inherit' }
  );
};
process.exitCode = await runIsolatedLifecycle({ binaryPath, metadata, runner });
