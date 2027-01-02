// Run from apps/database. A migration with its own transaction commits before
// the CLI records it. When the connection breaks between the two, production
// holds the whole file while the record lacks it, and every later run stops.
//
//   stopped VERSION RUN   the run stopped at VERSION, and main still has the
//                         same file (GitHub and Git only)
//   expect VERSION FILE   on a fresh local database that holds every earlier
//                         migration: apply VERSION and write what it wrote
//   compare FILE          read the same objects from production, read-only, and
//                         refuse unless they are as VERSION leaves them
//   record FILE           compare again, write the one missing record, and prove
//                         that no other record changed
//
// The log is public: it names objects of the public file and says whether they
// are the same, never how production differs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const directory = 'supabase/migrations';
/** A refusal whose reason is safe to print. */
class Refusal extends Error {}
const run = (command, args, stderr = 'inherit') =>
  execFileSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', stderr],
    timeout: 300_000,
  });
const git = (...args) => run('git', args).trim();
// Without --remote the CLI works on the local stack.
const local = [];
const production = ['--remote'];
const query = (target, sql) =>
  JSON.parse(
    run('supabase', [
      ...['db', 'query', '--read-only', ...target],
      ...['--agent', 'no', '--output-format', 'json', sql],
    ])
  );
const text = (value) => `'${String(value).replaceAll("'", "''")}'`;

function requireVersion(version) {
  // Without a version the repair command replaces the whole record.
  if (typeof version !== 'string' || !/^\d{14}$/u.test(version)) {
    throw new Refusal('Invalid version.');
  }
  return version;
}

function migrationPath(version) {
  const names = readdirSync(directory).filter((name) =>
    name.startsWith(`${requireVersion(version)}_`)
  );
  if (names.length !== 1) throw new Refusal('There is no such migration.');
  return `${directory}/${names[0]}`;
}

const owned = `n.nspname !~ '^pg_' and n.nspname not in ('information_schema', 'supabase_migrations')`;
const rights = (acl, kind, owner) =>
  `(select array_agg(a::text order by a::text) from unnest(coalesce(${acl}, acldefault('${kind}', ${owner}))) a)`;
const relation = `format('%I.%I', n.nspname, c.relname)`;
const inRelation = `join pg_catalog.pg_class c on c.oid = RELID join pg_catalog.pg_namespace n on n.oid = c.relnamespace where ${owned}`;
const inside = (column) => inRelation.replace('RELID', column);

/** One row for each object: its name, its whole definition and who wrote it. */
const objects = [
  `select 'schema ' || n.nspname as key, jsonb_build_array(n.nspowner::regrole, ${rights('n.nspacl', 'n', 'n.nspowner')}, obj_description(n.oid, 'pg_namespace')) as value, n.xmin as writer
   from pg_catalog.pg_namespace n where ${owned}`,
  `select format('function %I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)), jsonb_build_array(p.prokind, case when p.prokind in ('f', 'p') then pg_get_functiondef(p.oid) end, p.proowner::regrole, ${rights('p.proacl', 'f', 'p.proowner')}, obj_description(p.oid, 'pg_proc')), p.xmin
   from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where ${owned}`,
  `select 'relation ' || ${relation}, jsonb_build_array(c.relkind, c.relpersistence, c.relowner::regrole, c.relrowsecurity, c.relforcerowsecurity, c.relreplident, c.reloptions, ${rights('c.relacl', 'r', 'c.relowner')}, case when c.relkind in ('v', 'm') then pg_get_viewdef(c.oid) end, obj_description(c.oid, 'pg_class')), c.xmin
   from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where ${owned} and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')`,
  `select format('column %s.%I', ${relation}, a.attname), jsonb_build_array(format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity, a.attgenerated, a.attcollation::regcollation, pg_get_expr(d.adbin, d.adrelid), a.attacl::text, col_description(c.oid, a.attnum)), a.xmin
   from pg_catalog.pg_attribute a left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum ${inside('a.attrelid')} and a.attnum > 0 and not a.attisdropped and c.relkind in ('r', 'p', 'v', 'm', 'f')`,
  `select format('constraint %s.%I', ${relation}, x.conname), jsonb_build_array(pg_get_constraintdef(x.oid), x.convalidated), x.xmin
   from pg_catalog.pg_constraint x ${inside('x.conrelid')}`,
  `select format('index %s.%I', ${relation}, k.relname), jsonb_build_array(pg_get_indexdef(i.indexrelid), i.indisvalid, i.indisready), i.xmin
   from pg_catalog.pg_index i join pg_catalog.pg_class k on k.oid = i.indexrelid ${inside('i.indrelid')}`,
  `select format('trigger %s.%I', ${relation}, t.tgname), jsonb_build_array(pg_get_triggerdef(t.oid), t.tgenabled), t.xmin
   from pg_catalog.pg_trigger t ${inside('t.tgrelid')} and not t.tgisinternal`,
  `select format('policy %s.%I', ${relation}, p.polname), jsonb_build_array(p.polcmd, p.polpermissive, (select array_agg(r::regrole::text order by r::regrole::text) from unnest(p.polroles) r), pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)), p.xmin
   from pg_catalog.pg_policy p ${inside('p.polrelid')}`,
  `select format('type %I.%I', n.nspname, t.typname), jsonb_build_array(t.typtype, t.typowner::regrole, (select array_agg(e.enumlabel order by e.enumsortorder) from pg_catalog.pg_enum e where e.enumtypid = t.oid), format_type(t.typbasetype, t.typtypmod), t.typnotnull, t.typdefault), t.xmin
   from pg_catalog.pg_type t join pg_catalog.pg_namespace n on n.oid = t.typnamespace where ${owned} and t.typtype in ('e', 'd', 'r')`,
  `select format('published %I %s', b.pubname, ${relation}), '[]'::jsonb, q.xmin
   from pg_catalog.pg_publication_rel q join pg_catalog.pg_publication b on b.oid = q.prpubid ${inside('q.prrelid')}`,
];

/** Rows of every catalog above, and what follows from them by itself. */
const known = [
  ...['pg_namespace', 'pg_proc', 'pg_class', 'pg_attribute', 'pg_attrdef'],
  ...['pg_constraint', 'pg_index', 'pg_trigger', 'pg_policy', 'pg_type'],
  ...['pg_enum', 'pg_publication_rel', 'pg_rewrite', 'pg_description'],
  ...['pg_depend', 'pg_shdepend', 'pg_init_privs', 'pg_statistic'],
  'pg_range',
];

/** Definitions read the same whatever search path the connection has. */
function read(target, condition = 'true') {
  const fixed = `(select set_config('search_path', 'pg_catalog', true)) is not null`;
  const sql = `select coalesce(json_agg(json_build_array(key, md5(value::text), writer::text) order by key), '[]')::text as found from (${objects.map((part) => `${part} and ${fixed}`).join(' union all ')}) o where ${condition}`;
  return new Map(
    JSON.parse(query(target, sql)[0].found).map(([key, value, writer]) => [
      key,
      { value, writer },
    ])
  );
}

/** All or nothing: begin first, commit last, no other transaction command. */
function isOneTransaction(statements) {
  const plain = statements.map((statement) =>
    statement.replace(/^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/u, '')
  );
  const command =
    /^(?:begin|start\s+transaction|commit|end|rollback|abort|savepoint|release|prepare\s+transaction)\b/iu;
  return (
    plain.length > 2 &&
    /^(?:begin|start\s+transaction)$/iu.test(plain[0]) &&
    /^commit$/iu.test(plain.at(-1)) &&
    !plain.slice(1, -1).some((statement) => command.test(statement))
  );
}

/**
 * Every catalog and table in which this transaction wrote a row, as far as the
 * local owner can read them. Roles are not readable and stay uncompared.
 */
function tablesWrittenBy(writer) {
  const count = `query_to_xml(format('select count(*) as n from %I.%I where xmin::text = %L', n.nspname, c.relname, ${text(writer)}), false, true, '')`;
  const [{ found }] = query(
    local,
    `select coalesce(json_agg(json_build_array(n.nspname, c.relname) order by n.nspname, c.relname), '[]')::text as found from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where case when c.relkind = 'r' and n.nspname !~ '^pg_(toast|temp)' and n.nspname not in ('information_schema', 'supabase_migrations') and has_schema_privilege(n.oid, 'usage') and has_table_privilege(c.oid, 'select') then (xpath('/row/n/text()', ${count}))[1]::text <> '0' else false end`
  );
  return JSON.parse(found);
}

function stopped(version, id) {
  const path = migrationPath(version);
  if (!/^\d{6,20}$/u.test(id)) throw new Refusal('Invalid run.');
  const api = (route) =>
    run('gh', ['api', `repos/${process.env.GITHUB_REPOSITORY}/${route}`]);
  const found = JSON.parse(api(`actions/runs/${id}`));
  if (
    found.path !== '.github/workflows/supabase-production.yaml' ||
    found.event !== 'workflow_dispatch' ||
    found.head_branch !== 'main' ||
    found.head_repository?.full_name !== process.env.GITHUB_REPOSITORY ||
    found.run_attempt !== 1 ||
    found.status !== 'completed' ||
    found.conclusion !== 'failure'
  ) {
    throw new Refusal('This is not a stopped production migration run.');
  }
  const jobs = JSON.parse(
    api(`actions/runs/${id}/attempts/1/jobs?per_page=100`)
  ).jobs.filter(({ name }) => name === 'Migrate production database');
  if (jobs.length !== 1 || jobs[0].conclusion !== 'failure') {
    throw new Refusal('The write of this run did not stop.');
  }
  // Its database session must be gone before its record can be missing.
  if (!(Date.now() - Date.parse(jobs[0].completed_at) > 10 * 60_000)) {
    throw new Refusal('Wait until ten minutes after the run stopped.');
  }
  try {
    git('merge-base', '--is-ancestor', found.head_sha, 'HEAD');
    if (
      git('rev-parse', `${found.head_sha}:./${path}`) !==
      git('rev-parse', `HEAD:./${path}`)
    ) {
      throw new Error('Changed');
    }
  } catch {
    throw new Refusal('This file is not the one that the run applied.');
  }
  const log = api(`actions/jobs/${jobs[0].id}/logs`).split(/\r?\n/u);
  const line = /^\S+ Applying migration (\S+\.sql)\.\.\.$/u;
  const last = log.findLastIndex((entry) => line.test(entry));
  if (`${directory}/${line.exec(log[last] ?? '')?.[1]}` !== path) {
    throw new Refusal('The run did not stop at this migration.');
  }
  const rest = log.slice(last + 1);
  // Classes 08 and 57: the connection or the server went away.
  const states = rest.flatMap((entry) =>
    [...entry.matchAll(/\bSQLSTATE:?\s+(\w{5})\b/gu)].map((match) => match[1])
  );
  if (
    rest.some((entry) => /\bFinished supabase db push\b/u.test(entry)) ||
    states.some((state) => !/^(?:08|57P)/u.test(state))
  ) {
    throw new Refusal('The run did not lose its connection at this migration.');
  }
  console.log(`Run ${id} stopped at ${path} and main has the same file.`);
  console.log('The log after it, for the person who reads this proof:');
  for (const entry of rest.slice(0, 15)) console.log(`  ${entry}`);
}

function expect(version, file) {
  const path = migrationPath(version);
  const before = read(local);
  run('supabase', ['migration', 'up']);
  const after = read(local);
  const [row] = query(
    local,
    `select json_build_array(version, statements)::text as record from supabase_migrations.schema_migrations order by version desc limit 1`
  );
  const [applied, statements] = JSON.parse(row.record);
  if (applied !== version) throw new Refusal('Another migration was applied.');
  const written = [...after].filter(
    ([key, { writer }]) => before.get(key)?.writer !== writer
  );
  if (!written.length)
    throw new Refusal('This file leaves nothing to compare.');
  const writers = new Set(written.map(([, { writer }]) => writer));
  if (writers.size !== 1) {
    throw new Refusal('This file does not write with one transaction.');
  }
  const tables = tablesWrittenBy([...writers][0]);
  const unknown = tables
    .filter(
      ([schema, name]) => schema === 'pg_catalog' && !known.includes(name)
    )
    .map(([, name]) => name);
  if (unknown.length) {
    throw new Refusal(`The comparison does not cover: ${unknown.join(', ')}.`);
  }
  const existing = (key) => key.startsWith('relation ') && before.has(key);
  const objects = written
    // A new trigger or index touches the row of its table. What the table was
    // before is not this file's work and can differ in production.
    .filter(
      ([key, { value }]) => !existing(key) || before.get(key).value !== value
    )
    .map(([key, { value }]) => ({
      key,
      value,
      // PostgreSQL rewrites the row of an existing table only when it has to.
      own: !existing(key),
    }));
  if (!objects.some(({ own }) => own)) {
    throw new Refusal('This file leaves nothing to compare.');
  }
  const expected = {
    version,
    blob: git('hash-object', '--', path),
    // The CLI commits any other file together with its record, or in parts.
    commitsItself: isOneTransaction(statements),
    objects,
    removed: [...before.keys()].filter((key) => !after.has(key)),
    created: written
      .filter(([key]) => key.startsWith('relation ') && !before.has(key))
      .map(([key]) => key.slice('relation '.length)),
  };
  writeFileSync(file, `${JSON.stringify(expected, null, 2)}\n`);
  console.log(
    `Migration ${version} writes ${objects.length} objects and removes ${expected.removed.length}.`
  );
  const rows = tables
    .filter(([schema]) => schema !== 'pg_catalog')
    .map((name) => name.join('.'));
  if (rows.length) {
    console.log(
      `It also writes rows, which are not compared: ${rows.join(', ')}`
    );
  }
}

/** The record of every migration, as production keeps it. */
function readHistory() {
  const sql = `select coalesce(json_agg(json_build_array(version, name, md5(coalesce(statements::text, '')), xmin::text) order by version), '[]')::text as found from supabase_migrations.schema_migrations`;
  return JSON.parse(query(production, sql)[0].found);
}

/** Later migrations change the same objects, so VERSION must be the newest. */
function requireNewest(version) {
  const catalog = readdirSync(directory)
    .map((name) => name.slice(0, 14))
    .sort();
  const history = readHistory();
  const versions = history.map(([recorded]) => recorded);
  const recorded = versions.at(-1) === version;
  const expected = catalog.slice(
    0,
    catalog.indexOf(version) + (recorded ? 1 : 0)
  );
  if (
    JSON.stringify(versions) !== JSON.stringify(expected) ||
    !versions.length
  ) {
    throw new Refusal(
      `Migration ${version} is not the next one production has no record of.`
    );
  }
  const earlier = history.at(recorded ? -2 : -1);
  return { history, recorded, earlier };
}

/** Everything the decision rests on. The digest binds an approval to it. */
function compare(file) {
  const source = readFileSync(file);
  const sum = createHash('sha256').update(source).digest('hex');
  if (sum !== process.env.EXPECTED_STATE_SHA256) {
    throw new Refusal('This is not the expected state that was built.');
  }
  const { version, blob, commitsItself, objects, removed, created } =
    JSON.parse(source);
  const path = migrationPath(version);
  if (blob !== git('rev-parse', `HEAD:./${path}`)) {
    throw new Refusal('The expected state belongs to another file.');
  }
  if (!objects.some(({ own }) => own)) {
    throw new Refusal('There is nothing to compare.');
  }
  const { history, recorded, earlier } = requireNewest(version);
  if (!recorded && commitsItself !== true) {
    throw new Refusal(
      'This file has no single transaction of its own, so a part of it proves nothing.'
    );
  }
  const keys = [...objects.map(({ key }) => key), ...removed];
  const inside = created.flatMap((name) =>
    ['column', 'constraint', 'index', 'trigger', 'policy'].map(
      (kind) => `starts_with(key, ${text(`${kind} ${name}.`)})`
    )
  );
  const found = read(
    production,
    [`key in (${keys.map(text).join(', ')})`, ...inside].join(' or ')
  );
  let wrong = 0;
  for (const { key, value } of objects) {
    const same = found.get(key)?.value === value;
    wrong += same ? 0 : 1;
    console.log(`${same ? 'same   ' : 'differs'} ${key}`);
  }
  for (const key of removed) {
    wrong += found.has(key) ? 1 : 0;
    console.log(`${found.has(key) ? 'differs' : 'same   '} ${key} (removed)`);
  }
  const extra = [...found.keys()].filter((key) => !keys.includes(key)).length;
  if (wrong || extra) {
    throw new Refusal(
      `Production is not as migration ${version} leaves it: ${wrong} objects differ, ${extra} are unknown.`
    );
  }
  const own = objects
    .filter((object) => object.own)
    .map(({ key }) => found.get(key));
  if (new Set(own.map(({ writer }) => writer)).size !== 1) {
    throw new Refusal('These objects were not written by one transaction.');
  }
  // Transaction numbers wrap around at 32 bits. age() would count from a "now"
  // that moves with every other write between two commands.
  if (!(((Number(own[0].writer) - Number(earlier?.[3])) | 0) > 0)) {
    throw new Refusal('These objects are older than the migration before it.');
  }
  console.log(
    `Production holds migration ${version}: all ${keys.length} objects are the same and one transaction wrote them. It ${recorded ? 'is recorded' : 'has no record'}.`
  );
  const stoppedRun = process.env.STOPPED_RUN_ID;
  if (!stoppedRun || recorded) return { version, recorded, history };
  const tools = [
    'scripts/ci/prove-applied-migration.mjs',
    '.github/workflows/supabase-production.yaml',
  ].map((name) => git('rev-parse', `HEAD:${name}`));
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        ...[version, blob, stoppedRun, sum, ...tools],
        git('rev-parse', `HEAD:./${directory}`),
        history.map((row) => row.slice(0, 3)),
        [...found].map(([key, { value, writer }]) => [key, value, writer]),
      ])
    )
    .digest('hex');
  console.log(`Proof to approve: ${digest}`);
  return { version, recorded, history, digest };
}

/** The release lease must still be ours, and its client needs no secret. */
function renewLease() {
  const env = { ...process.env };
  delete env.SUPABASE_ACCESS_TOKEN;
  delete env.SUPABASE_DB_PASSWORD;
  execFileSync(
    process.execPath,
    [
      fileURLToPath(
        new URL('./deploy-coordinator-client.mjs', import.meta.url)
      ),
      'check',
    ],
    {
      env: {
        ...env,
        DEPLOY_COORDINATOR_MODE: 'enforce',
        DEPLOY_COORDINATOR_ORIGIN: 'https://deploy.tuturuuu.com',
        DC_PROJECT: 'database',
        DC_ENVIRONMENT: 'production',
      },
      stdio: 'inherit',
      timeout: 300_000,
    }
  );
}

function record(file) {
  const { version, recorded, history, digest } = compare(file);
  if (recorded || !digest || digest !== process.env.RECORD_PROOF) {
    throw new Refusal('This is not the proof that was approved.');
  }
  const [{ open }] = query(
    production,
    `select count(*)::int as open from pg_catalog.pg_locks where relation = 'supabase_migrations.schema_migrations'::regclass and pid <> pg_backend_pid() and mode <> 'AccessShareLock'`
  );
  if (open !== 0) throw new Refusal('Another session is writing the record.');
  renewLease();
  // One more look right before the write: the command replaces an existing row.
  const plain = (rows) => rows.map((row) => row.slice(0, 3));
  if (JSON.stringify(plain(readHistory())) !== JSON.stringify(plain(history))) {
    throw new Refusal('The record of production changed.');
  }
  run('supabase', [
    ...['migration', 'repair', '--remote', '--status', 'applied'],
    ...[requireVersion(version), '--yes'],
  ]);
  const after = plain(readHistory());
  const added = after.pop();
  if (
    added?.[0] !== version ||
    JSON.stringify(after) !== JSON.stringify(plain(history))
  ) {
    throw new Refusal(
      'STOP: the record is not the old one and this migration.'
    );
  }
  console.log(`Recorded migration ${version}. No other record changed.`);
}

const phases = { stopped, expect, compare, record };
try {
  const [phase, ...args] = process.argv.slice(2);
  if (!Object.hasOwn(phases, phase) || args.length !== phases[phase].length) {
    throw new Refusal('Invalid phase.');
  }
  phases[phase](...args);
} catch (error) {
  console.error(
    error instanceof Refusal ? error.message : 'A command of this proof failed.'
  );
  console.error('Cannot prove that production holds this migration.');
  process.exitCode = 1;
}
