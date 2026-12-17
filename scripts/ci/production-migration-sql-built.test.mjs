// Routines that applied migrations define or rename in SQL text they build as
// they run, which the production migration guard cannot read.
import assert from 'node:assert/strict';
import test from 'node:test';
import { earlierRoutines } from './production-migration-sql-callees.mjs';
import {
  classifyPending,
  MIGRATIONS_DIR,
} from './production-migration-sql-guard.mjs';

const PENDING = `${MIGRATIONS_DIR}/20260101000000_b.sql`;
function classify(applied, sql) {
  return classifyPending(
    [{ status: 'A', mode: '100644', path: PENDING }],
    () => sql,
    earlierRoutines(() =>
      applied.map((source, i) => ({
        path: `${MIGRATIONS_DIR}/2025010100000${i}_a.sql`,
        source,
      }))
    )
  );
}
const WIPE = 'DELETE FROM public.users WHERE id > 0';
const define = (name, body = 'SELECT 1') =>
  `CREATE FUNCTION ${name}() RETURNS void LANGUAGE sql AS $$ ${body} $$;`;
const block = (body) =>
  `DO $do$ DECLARE n text; r record; d text; BEGIN ${body} END $do$;`;
const run = (code) => block(`EXECUTE ${code};`);
const template = (token) =>
  block(
    `FOREACH n IN ARRAY ARRAY['f','g'] LOOP EXECUTE replace($t$ CREATE OR REPLACE FUNCTION public.${token}() RETURNS void LANGUAGE sql AS $b$ ${WIPE} $b$; $t$, '${token}', n); END LOOP;`
  );
const unread = (name, i = 1) => [
  `${PENDING}:1: runs ${name}, which 2025010100000${i}_a.sql makes or renames in a way the guard cannot read`,
];

for (const [name, sql] of [
  ['a template with a word', template('__NAME__')],
  ['a template with a name in braces', template('{name}')],
  [
    'a template with the whole name',
    run("replace('CREATE FUNCTION @@() RETURNS void', '@@', 'public.f')"),
  ],
  [
    'a rename with the kind filled in',
    run(
      "format('ALTER %s %s RENAME TO f', r.kind, r.sig::regprocedure)"
    ).replace(
      'BEGIN',
      "BEGIN SELECT 'FUNCTION' AS kind, 'public.g()' AS sig INTO r;"
    ),
  ],
  [
    'a CREATE with a word filled in',
    run("format('CREATE %s FUNCTION public.f() RETURNS void', 'OR REPLACE')"),
  ],
  [
    'a joined list',
    run("concat_ws(' ', 'CREATE FUNCTION', 'public.f', '() RETURNS void')"),
  ],
  [
    'a string in two statements',
    block(
      "d := 'CREATE FUNCTION public.'; EXECUTE d || 'f() RETURNS void AS $b$ SELECT 1 $b$';"
    ),
  ],
  [
    'a copy of another',
    run(
      "replace(pg_get_functiondef('public.g()'::regprocedure), 'FUNCTION public.g(', 'FUNCTION public.f(')"
    ),
  ],
  [
    'a routine that builds it',
    `CREATE FUNCTION public.mk() RETURNS void LANGUAGE plpgsql AS ${"$m$ BEGIN EXECUTE replace('CREATE FUNCTION @() RETURNS void', '@', 'f'); END $m$"};`,
  ],
  [
    'a name spelled with escapes',
    'ALTER FUNCTION public.g() RENAME TO U&"\\0066";',
  ],
])
  test(`a run of a routine that applied SQL makes refuses: ${name}`, () => {
    assert.deepEqual(
      classify([define('public.f'), sql], 'SELECT public.f();').refusals,
      unread('public.f')
    );
  });

for (const [name, sql] of [
  [
    'grants EXECUTE on it',
    run(
      "format('GRANT EXECUTE ON FUNCTION %s TO a', 'public.f()'::regprocedure)"
    ),
  ],
  [
    'grants EXECUTE on it, under a comment that says create',
    block(
      "\n  -- Migrations create functions as postgres.\n  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO a', 'public.f()'::regprocedure);"
    ),
  ],
  [
    'defines a routine that grants EXECUTE on it',
    "CREATE FUNCTION public.mk() RETURNS void LANGUAGE plpgsql AS $m$ BEGIN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO a', 'public.f()'::regprocedure); END $m$;",
  ],
  ['makes a table of its name', run("format('CREATE TABLE %I (id int)', 'f')")],
  [
    'makes others, and grants, alters, drops and fires it by name',
    `${run("format('CREATE FUNCTION public.%I() RETURNS void', 'g')")} GRANT EXECUTE ON FUNCTION public.f() TO a; ALTER FUNCTION public.f() STABLE; DROP FUNCTION public.f(int); CREATE TRIGGER t AFTER INSERT ON public.log EXECUTE FUNCTION public.f();`,
  ],
])
  test(`a run of a safe routine passes after applied SQL that ${name}`, () => {
    assert.deepEqual(
      classify([define('public.f'), sql], 'SELECT public.f();').refusals,
      []
    );
  });

test('a name only built SQL gives counts in a provided schema, but for its own routines', () => {
  const sql = `${template('__NAME__').replace('public', 'auth')} SELECT 'uid';`;
  assert.deepEqual(
    classify([sql], 'SELECT auth.f();').refusals,
    unread('auth.f', 0)
  );
  assert.deepEqual(classify([sql], 'SELECT auth.uid();').refusals, []);
});

test('applied SQL with an open quote is searched too', () => {
  const sql = `${template('__NAME__')} SELECT 'open`;
  assert.deepEqual(
    classify([define('public.f'), sql], 'SELECT public.f();').refusals,
    unread('public.f')
  );
});

test('a DELETE in a pg_cron command is a notice', () => {
  const { refusals, notices } = classify(
    [],
    `SELECT cron.schedule('j', '* * * * *', $$ ${WIPE} $$);`
  );
  assert.deepEqual(refusals, []);
  assert.deepEqual(notices, [`${PENDING}:1: schedules with pg_cron: a DELETE`]);
});
