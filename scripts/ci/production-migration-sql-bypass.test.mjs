// Reproducers for ways to run destructive or unclassified SQL past the
// production migration guard, and safe forms it must keep admitting.
import assert from 'node:assert/strict';
import test from 'node:test';
import { scanSql, SqlParseError } from './pg-parser.mjs';
import {
  classifyMigrationSql,
  SqlScanError,
} from './production-migration-sql-classify.mjs';
import { classifyPending } from './production-migration-sql-guard.mjs';

function refusal(sql) {
  try {
    return classifyMigrationSql(sql).map((finding) => finding.kind);
  } catch (error) {
    if (!(error instanceof SqlScanError)) throw error;
    return [`throws: ${error.message}`];
  }
}

// A later statement that a runtime change of standard_conforming_strings
// would turn into DROP TABLE.
const FLIPPED = String.raw`DO $$ BEGIN PERFORM '\''; DROP TABLE public.users; --'; END $$;`;

for (const [sql, expected] of [
  [
    String.raw`DO $$ BEGIN /* ; r x */ DROP TABLE public.users; DECLARE r pg_catalog.pg_class%rowtype; BEGIN IF false THEN r.relname := 'x'; END IF; END; -- */
NULL; END $$;`,
    /drop-table/u,
  ],
  [
    String.raw`DO $$ DECLARE r pg_catalog.pg_class%rowtype = (SELECT dblink_exec('c', 'drop table t')); BEGIN r.relname := 'x'; END $$;`,
    /dblink_exec runs SQL text/u,
  ],
  [
    "DO $$ DECLARE r record := (SELECT dblink_exec('c', 'drop table t')); BEGIN END $$;",
    /dblink_exec runs SQL text/u,
  ],
  [
    String.raw`DO $$ DECLARE r pg_class /* c */ %rowtype; BEGIN r.relname := 'x'; END $$;`,
    /unreadable-body/u,
  ],
  [
    "DO $$ BEGIN EXECUTE 'SELECT 1' WHERE dblink_exec('c', 'drop table t') IS NOT NULL; END $$;",
    /EXECUTE of a computed string/u,
  ],
  [
    "DO $$ DECLARE r record; BEGIN FOR r IN EXECUTE 'SELECT 1' FROM (SELECT cron.schedule('* * * * *', 'drop table t')) s LOOP END LOOP; END $$;",
    /EXECUTE of a computed string/u,
  ],
  [
    "DO $$ DECLARE a int[] := ARRAY[1]; BEGIN a[(SELECT dblink_exec('c', 'drop table t') IS NOT NULL)::int] := 2; END $$;",
    /dblink_exec runs SQL text/u,
  ],
  [
    "DO $$ DECLARE a int[] := ARRAY[1]; BEGIN a[1:(SELECT 1 FROM (SELECT set_config('standard_conforming_strings', 'off', false)) s)] := 2; END $$;",
    /set_config needs a plain setting name/u,
  ],
  [
    "CREATE AGGREGATE pg_temp.run_xml(boolean, boolean, text ORDER BY text) (SFUNC = pg_catalog.textcat, STYPE = text, INITCOND = '', FINALFUNC = pg_catalog.query_to_xml);",
    /DEFINE OBJECT_AGGREGATE/u,
  ],
  [
    'CREATE OPERATOR pg_temp.@@ (LEFTARG = text, RIGHTARG = text, FUNCTION = cron.schedule);',
    /DEFINE OBJECT_OPERATOR/u,
  ],
  ["ALTER ROLE ALL SET client_encoding = 'SJIS';", /SET client_encoding/u],
  [
    "SET search_path = cron; INSERT INTO job (schedule, command) VALUES ('* * * * *', 'drop table t');",
    /search_path names a runner schema/u,
  ],
  [
    "SELECT set_config('search_path', 'public, \"cron\"', false);",
    /search_path names a runner schema/u,
  ],
  [
    'CREATE VIEW pg_temp.v AS SELECT schedule, command FROM cron.job;',
    /cron\.job outside a read/u,
  ],
  ["DELETE FROM cron.job WHERE jobname = 'j';", /cron\.job outside a read/u],
  ['DELETE FROM public.users WHERE true;', /delete-all/u],
  ['DELETE FROM public.users WHERE 1 = 1;', /delete-all/u],
  [
    "SELECT * FROM crosstab('SELECT 1, 1, 1') AS ct(k int, v int);",
    /crosstab runs SQL text/u,
  ],
  [
    "SELECT graphql.resolve('mutation { deleteFromUsersCollection(atMost: 100) { affectedCount } }');",
    /resolve runs SQL text/u,
  ],
  ['DROP VIEW public.v CASCADE;', /drop-cascade \(OBJECT_VIEW\)/u],
  [
    'DROP MATERIALIZED VIEW public.mv CASCADE;',
    /drop-cascade \(OBJECT_MATVIEW\)/u,
  ],
  [
    'CREATE FUNCTION pg_temp.o() RETURNS void LANGUAGE sql BEGIN ATOMIC CREATE FUNCTION pg_temp.i() RETURNS void LANGUAGE plpgsql AS $$ BEGIN PERFORM 1; END $$; END;',
    /routine inside a BEGIN ATOMIC body/u,
  ],
  [String.raw`do 'begin perform ''a\\b''; end';`, /must be dollar-quoted/u],
  [
    String.raw`select cron.schedule('j', '* * * * *', 'select ''a\\b''');`,
    /must be dollar-quoted/u,
  ],
  [FLIPPED, /standard_conforming_strings is off/u],
  [
    `select 'nh${String.fromCodePoint(0xe9)};'; select 1;`,
    /multibyte client_encoding/u,
  ],
  [
    `do U&'begin perform ''a${String.fromCodePoint(0xc1)}z0027''; drop table public.users; perform '' -- ''\n; end;' uescape 'z';`,
    /UESCAPE escape character/u,
  ],
  [`select U&'d!0061t!+000061' UESCAPE '!';`, /UESCAPE escape character/u],
]) {
  test(`refuses: ${sql.slice(0, 90)}`, () => {
    const found = refusal(sql);
    assert.ok(
      found.some((kind) => expected.test(kind)),
      found.join(' | ')
    );
  });
}

for (const sql of [
  'ALTER TABLE public.tasks DISABLE TRIGGER USER; ALTER TABLE public.tasks ENABLE TRIGGER USER;',
  'ANALYZE public.users;',
  'REINDEX INDEX CONCURRENTLY public.idx;',
  'ALTER TABLE public.t ALTER COLUMN c SET STORAGE EXTENDED;',
  'ALTER TABLE public.t RESET (fillfactor);',
  'ALTER TABLE public.t ALTER CONSTRAINT fk DEFERRABLE;',
  'CREATE TYPE public.float8range AS RANGE (subtype = float8);',
  'CREATE STATISTICS public.s ON a, b FROM public.t;',
  'DO $$ DECLARE a int[] := ARRAY[1]; b int[] := ARRAY[1]; BEGIN a[b[1]] := 2; END $$;',
  'DO $$ DECLARE a record[]; BEGIN a[1].x := 2; END $$;',
  'DO $$ DECLARE x int; BEGIN x /* note */ := 1; END $$;',
  'DO $$ DECLARE r public.t%rowtype := NULL; BEGIN r.x := 1; END $$;',
  String.raw`do $$ begin perform 'a\\b', E'\x27'; end $$;`,
  'DELETE FROM public.t WHERE false;',
  "SELECT jobid FROM cron.job WHERE jobname = 'j';",
  'SET search_path = pg_catalog, public, pg_temp;',
  'CREATE TEXT SEARCH CONFIGURATION public.c (COPY = pg_catalog.simple);',
]) {
  test(`admits: ${sql.slice(0, 90)}`, () => {
    assert.deepEqual(classifyMigrationSql(sql), []);
  });
}

// Runs `dblink_exec` from wherever `slot` puts it in a DO body.
const runner = "ROW(dblink_exec('c', 'x'))";
const inDo = (slot) => `DO $$ ${slot} $$;`;

for (const [sql, expected] of [
  [
    String.raw`DO $$
DECLARE
  x bigint;
BEGIN
  x -- = 1 /*
  := cron.schedule('* * * * *', 'DROP TABLE public.users -- */ -- ')
  ;
END $$;`,
    /drop-table/u,
  ],
  [
    String.raw`DO $$
DECLARE
  r record;
BEGIN
  DECLARE
    a int := (SELECT 1 AS begin);
    r record := ROW(dblink_exec('c', 'x'));
  BEGIN
  END;
END $$;`,
    /unreadable-body \(block\)/u,
  ],
  [
    String.raw`DO $$
DECLARE
  assert pg_catalog.pg_class%rowtype;
  record boolean := true;
BEGIN
  PERFORM 1 AS declare;
  ASSERT (SELECT dblink_exec('c', 'x') IS NULL OR true);
  BEGIN
    assert.relname := 'x';
  END;
END $$;`,
    /dblink_exec runs SQL text|unreadable-body \(declaration\)/u,
  ],
  [
    inDo(
      `DECLARE r record; BEGIN DECLARE r record := ${runner}; BEGIN END; END`
    ),
    /dblink_exec/u,
  ],
  [
    inDo(`BEGIN <<l>> DECLARE r record := ${runner}; BEGIN END; END`),
    /dblink_exec/u,
  ],
  [
    inDo(
      `BEGIN CASE WHEN true THEN DECLARE r record := ${runner}; BEGIN END; END CASE; END`
    ),
    /dblink_exec/u,
  ],
  [inDo(`DECLARE r record NOT NULL := ${runner}; BEGIN END`), /dblink_exec/u],
  [
    inDo(`DECLARE "R" CONSTANT record DEFAULT ${runner}; BEGIN END`),
    /dblink_exec/u,
  ],
  [
    inDo(
      `DECLARE v public.t; BEGIN DECLARE v public.t := ${runner}; BEGIN v.id := 1; END; END`
    ),
    /dblink_exec/u,
  ],
  [
    "DO $$ DECLARE x int[]; BEGIN x[(SELECT dblink_exec('c', 'x'))] := 1; END $$;",
    /dblink_exec/u,
  ],
  [
    String.raw`DO 'BEGIN --\nDROP TABLE public.users;
END;';`,
    /must be dollar-quoted/u,
  ],
  [
    String.raw`CREATE FUNCTION pg_temp.f() RETURNS int LANGUAGE sql AS '--\nDROP TABLE public.users;
SELECT 1';`,
    /must be dollar-quoted/u,
  ],
  [
    String.raw`DO $$ BEGIN EXECUTE '--\nDROP TABLE public.users;
SELECT 1'; END $$;`,
    /must be dollar-quoted/u,
  ],
  [
    String.raw`SELECT set_config('search_path', 'cr\x6fn', false);`,
    /backslash/u,
  ],
  [String.raw`SET search_path = 'cr\x6fn';`, /backslash/u],
  ['ALTER SCHEMA cron RENAME TO harmless;', /RenameStmt of a SQL runner/u],
  [
    'ALTER FUNCTION cron.schedule(text, text) SET SCHEMA public;',
    /AlterObjectSchemaStmt of a SQL runner/u,
  ],
  [
    'ALTER FUNCTION public.dblink_exec(text, text) RENAME TO f;',
    /RenameStmt of a SQL runner/u,
  ],
  [
    'ALTER FUNCTION graphql.resolve(text, jsonb, text, jsonb) SET SCHEMA public;',
    /SQL runner/u,
  ],
  ['ALTER EXTENSION pg_graphql SET SCHEMA public;', /SQL runner/u],
  [
    'DELETE FROM public.users USING (SELECT 1 AS x) s WHERE s.x = 1;',
    /delete-all/u,
  ],
  [
    'DELETE FROM public.users WHERE EXISTS (SELECT x FROM (VALUES (1)) t(x));',
    /delete-all/u,
  ],
  ['DELETE FROM public.users WHERE true OR id = 1;', /delete-all/u],
  [
    'DELETE FROM public.users WHERE EXISTS (SELECT 1 FROM public.t AS users WHERE users.id = 1);',
    /delete-all/u,
  ],
  ['CREATE EXTENSION IF NOT EXISTS pgtap;', /CREATE EXTENSION pgtap/u],
  ['CREATE EXTENSION pg_trgm CASCADE;', /CREATE EXTENSION pg_trgm/u],
  ["SELECT lives_ok('DROP TABLE public.users');", /lives_ok runs SQL text/u],
  [
    "SELECT pgtle.install_extension('e', '1', 'd', 'DROP TABLE public.users;');",
    /install_extension runs SQL text/u,
  ],
  [
    "SELECT pg_background_launch('DROP TABLE public.users');",
    /pg_background_launch runs SQL text/u,
  ],
  ['REFRESH MATERIALIZED VIEW public.mv WITH NO DATA;', /WITH NO DATA/u],
  ['ALTER ROLE ALL SET search_path FROM CURRENT;', /search_path/u],
  [
    'CREATE TYPE pg_temp.r AS RANGE (SUBTYPE = text, SUBTYPE_DIFF = cron.schedule);',
    /range type function/u,
  ],
  ["UPDATE pg_settings SET setting = 'off' WHERE name = 'x';", /pg_settings/u],
]) {
  test(`refuses: ${sql.slice(0, 90)}`, () => {
    const found = refusal(sql);
    assert.ok(
      found.some((kind) => expected.test(kind)),
      found.join(' | ')
    );
  });
}

for (const sql of [
  'DO $$\nDECLARE\n  x int;\nBEGIN\n  x -- x = 1\n  := 1;\nEND $$;',
  'DO $$ DECLARE x int; BEGIN x := count(*) FROM public.t WHERE a = 1; END $$;',
  'DO $$ DECLARE v public.t%rowtype; w public.t; BEGIN v.id := 1; w.id := 2; END $$;',
  'DO $$ DECLARE r record; c CURSOR FOR SELECT 1 WHERE NOT false; BEGIN SELECT 1 AS a INTO r; END $$;',
  'DO $$\n#variable_conflict use_column\nDECLARE\n  v public.t%rowtype;\nBEGIN\n  v.id := 1;\nEND $$;',
  "SELECT setting FROM pg_settings WHERE name = 'server_version_num';",
  "DELETE FROM cron.job_run_details WHERE end_time < now() - interval '7 days';",
  'DELETE FROM public.t WHERE id IN (SELECT id FROM public.t WHERE a < 1);',
  'DELETE FROM public.t AS x USING public.u AS y WHERE x.id = y.id;',
  'DELETE FROM public.t x WHERE EXISTS (SELECT 1 FROM public.u y WHERE y.id = x.id);',
  'REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv;',
  'CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;',
  'ALTER FUNCTION public.f(int) RENAME TO g;',
  'ALTER TABLE public.a RENAME TO b;',
]) {
  test(`admits: ${sql.slice(0, 90)}`, () => {
    assert.deepEqual(classifyMigrationSql(sql), []);
  });
}

// A fake DECLARE section after `>>` or a SQL CASE, with a cursor loop's
// implicit record standing in for the retyped declaration.
const fakeSection = (opener, hidden) => `DO $$
DECLARE
  "set" pg_catalog.pg_class%rowtype;
  c CURSOR FOR SELECT 1;
BEGIN
  PERFORM ${opener} FROM (SELECT 1 AS declare, 1 AS x) t;
  ${hidden}; BEGIN FOR "set" IN c LOOP END LOOP; IF false THEN "set".relname := 'x'; END IF; END;
END $$;`;

for (const [sql, expected] of [
  [
    "SELECT set_config('search_path_x'::varchar(11), 'cron', false);",
    /plain setting name/u,
  ],
  [
    "SELECT set_config('search_path', 'cron_x'::varchar(4), false);",
    /search_path/u,
  ],
  [
    "DO $$ BEGIN EXECUTE 'DELETE FROM public.users WHERE id = 1'::varchar(24); END $$;",
    /computed string/u,
  ],
  [
    "SELECT cron.schedule('j', '* * * * *', 'DELETE FROM public.users WHERE id = 1'::name);",
    /not a constant/u,
  ],
  [
    fakeSection('1 >> declare', 'SET search_path = cron'),
    /search_path|unreadable-body \(declaration\)/u,
  ],
  [
    fakeSection(
      'CASE WHEN true THEN declare ELSE 1 END',
      'SET standard_conforming_strings = off'
    ),
    /unreadable-body \(declaration\)/u,
  ],
  [
    'DELETE FROM public.users AS generate_series WHERE EXISTS (SELECT 1 FROM generate_series(1, 1) WHERE generate_series.generate_series = 1);',
    /delete-all/u,
  ],
  [
    'DELETE FROM public.users WHERE EXISTS (SELECT 1 FROM pg_temp.users() WHERE users.x = 1);',
    /delete-all/u,
  ],
  [
    `DELETE FROM public.users AS xmltable WHERE EXISTS (SELECT 1 FROM XMLTABLE('/a' PASSING ('<a/>'::xml) COLUMNS x text PATH '.') WHERE xmltable.x = 'a');`,
    /delete-all/u,
  ],
  [
    'CREATE FUNCTION pg_temp.users(x int) RETURNS void LANGUAGE sql AS $$ DELETE FROM public.users WHERE users.x = 1; $$;',
    /delete-all/u,
  ],
  [
    'DO $$\n#variable_conflict use_variable\n<<users>>\nDECLARE\n  x int := 1;\nBEGIN\n  DELETE FROM public.users WHERE users.x = 1;\nEND $$;',
    /delete-all/u,
  ],
  [
    'ALTER TABLE public.users DROP CONSTRAINT users_pkey CASCADE;',
    /drop-cascade/u,
  ],
  ['DROP INDEX public.users_idx CASCADE;', /drop-cascade/u],
  ["SELECT pg_background_submit('DROP TABLE public.users');", /runs SQL text/u],
  [
    "SELECT _temptable('SELECT 1; DROP TABLE public.users', 't');",
    /runs SQL text/u,
  ],
  ['CREATE POLICY p ON cron.job USING (true);', /cron\.job outside a read/u],
]) {
  test(`refuses: ${sql.slice(0, 90)}`, () => {
    const found = refusal(sql);
    assert.ok(
      found.some((kind) => expected.test(kind)),
      found.join(' | ')
    );
  });
}

for (const sql of [
  "DO $$ BEGIN EXECUTE 'SELECT 1'::pg_catalog.text; END $$;",
  "DO $$\nDECLARE\n  c CURSOR FOR SELECT 1 AS a;\nBEGIN\n  FOR r IN c LOOP RAISE NOTICE '%', r.a; END LOOP;\nEND $$;",
  'DO $$\nBEGIN\n  <<inner>>\n  DECLARE r record := ROW(1);\n  BEGIN\n  END;\nEND $$;',
  'CREATE FUNCTION public.prune(p int) RETURNS void LANGUAGE sql AS $$ DELETE FROM public.t WHERE t.id = p; $$;',
  'DO $$\r\nDECLARE\r\n  r record := ROW(1);\r\nBEGIN\r\nEND $$;',
  'DROP INDEX public.i; ALTER TABLE public.t DROP CONSTRAINT c;',
]) {
  test(`admits: ${sql.slice(0, 90)}`, () => {
    assert.deepEqual(classifyMigrationSql(sql), []);
  });
}

// Pads a string past 63 bytes, where a cast to `name` truncates it.
const pad = ' '.repeat(52);

for (const [sql, expected] of [
  [
    `CREATE DOMAIN pg_temp."TEXT" AS pg_catalog.name;\nSELECT set_config('search_path', 'public,${pad}cron_x'::"TEXT", false);`,
    /search_path/u,
  ],
  [
    `CREATE SCHEMA s;\nCREATE DOMAIN s.text AS pg_catalog.name;\nSET search_path = s, pg_catalog;\nSELECT set_config('search_path', 'public,${pad}cron_x'::text, false);`,
    /search_path/u,
  ],
  [
    `DO $$ BEGIN EXECUTE 'DELETE FROM public.users${pad}WHERE id = 1'::"TEXT"; END $$;`,
    /computed string/u,
  ],
  [
    'DELETE FROM public.users USING (SELECT 1 AS x) AS "Users" WHERE "Users".x = 1;',
    /delete-all/u,
  ],
  [
    'DO $$\n<<"Users">>\nDECLARE\n  x int := 1;\nBEGIN\n  DELETE FROM public.users WHERE "Users".x = 1;\nEND $$;',
    /delete-all/u,
  ],
  [
    'DO $$\nDECLARE\n  r record := ROW(1);\nBEGIN\n  DELETE FROM public.users AS r WHERE r.f1 = 1;\nEND $$;',
    /delete-all/u,
  ],
  [
    'CREATE FUNCTION pg_temp.wipe(box pg_temp.box) RETURNS void LANGUAGE sql AS $$ DELETE FROM public.users AS box WHERE box.k = 1; $$;',
    /delete-all/u,
  ],
  [
    'CREATE FUNCTION pg_temp.wipe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.users AS new WHERE new.k = 1; RETURN NEW; END $$;',
    /delete-all/u,
  ],
  [
    "SELECT _relcomp('SELECT 1; DROP TABLE public.users', 'SELECT 1', '', 'd');",
    /runs SQL text/u,
  ],
  [
    'ALTER TABLE public.users ADD COLUMN k int DEFAULT 1 REFERENCES public.p(k) ON DELETE CASCADE;\nDELETE FROM public.p WHERE k = 1;',
    /delete-cascade/u,
  ],
  [
    'ALTER TABLE public.users ADD CONSTRAINT f FOREIGN KEY (k) REFERENCES public.p(k) ON DELETE SET NULL;\nDO $$ BEGIN DELETE FROM public.p WHERE k = 1; END $$;',
    /delete-cascade/u,
  ],
]) {
  test(`refuses: ${sql.slice(0, 90)}`, () => {
    const found = refusal(sql);
    assert.ok(
      found.some((kind) => expected.test(kind)),
      found.join(' | ')
    );
  });
}

for (const sql of [
  "SELECT set_config('app.x', 'y'::pg_catalog.text, false);",
  'ALTER TABLE public.users ADD CONSTRAINT f FOREIGN KEY (k) REFERENCES public.p(k) ON DELETE CASCADE;',
  'ALTER TABLE public.users ADD CONSTRAINT f FOREIGN KEY (k) REFERENCES public.p(k);\nDELETE FROM public.p WHERE k = 1;',
  'CREATE FUNCTION public.prune(p_id int) RETURNS void LANGUAGE sql AS $$ DELETE FROM public.t WHERE id = p_id; $$;',
  'CREATE FUNCTION public.tr() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.t WHERE t.parent_id = old.id; RETURN old; END $$;',
]) {
  test(`admits: ${sql.slice(0, 90)}`, () => {
    assert.deepEqual(classifyMigrationSql(sql), []);
  });
}

const padded = ' '.repeat(39);

for (const [sql, expected] of [
  [
    `CREATE DOMAIN pg_temp."pg_catalog.text" AS pg_catalog.name;\nDO $$ BEGIN EXECUTE 'DELETE FROM public.users${padded}WHERE id = 1'::"pg_catalog.text"; END $$;`,
    /computed string/u,
  ],
  [
    "SELECT set_config('search_path', 'cron'::pg_catalog.text.x, false);",
    /set_config needs|runner schema/u,
  ],
  [
    'CREATE TABLE public.holder (LIKE public.users, FOREIGN KEY (k) REFERENCES public.p(k) ON DELETE CASCADE) PARTITION BY LIST (k);\nALTER TABLE public.holder ATTACH PARTITION public.users DEFAULT;\nDELETE FROM public.p WHERE k = 1;',
    /delete-cascade/u,
  ],
  [
    'DELETE FROM public.users WHERE EXISTS (SELECT 1 FROM (VALUES (1)) a(id) JOIN (VALUES (1)) b(id) USING (id) AS users WHERE users.id = 1);',
    /delete-all/u,
  ],
  [
    'DO $$\n#variable_conflict use_variable\nDECLARE\n  r record := ROW(1);\n  users ALIAS FOR r;\nBEGIN\n  DELETE FROM public.users WHERE users.f1 = 1;\nEND $$;',
    /delete-all/u,
  ],
  [
    'CREATE FUNCTION pg_temp.f(id int) RETURNS void LANGUAGE plpgsql AS $$\n#variable_conflict use_variable\nBEGIN\n  DELETE FROM public.users WHERE users.id = 1;\nEND $$;\nALTER FUNCTION pg_temp.f(int) RENAME TO users;',
    /routine renamed/u,
  ],
  [
    "SELECT cmp_ok(1, '= 1 AND lives_ok(''DROP TABLE public.users'') IS NOT NULL AND 1 =', 1, '');",
    /runs SQL text/u,
  ],
  ["SELECT _def_is('(SELECT 1)', 'int', 1, '');", /runs SQL text/u],
  ['DELETE FROM public.users WHERE id = 1 OR (true OR id = 2);', /delete-all/u],
  ['DELETE FROM public.users WHERE (true OR id = 1) AND true;', /delete-all/u],
  ['SET search_path = "$user", public;', /runner schema/u],
]) {
  test(`refuses: ${sql.slice(0, 90)}`, () => {
    const found = refusal(sql);
    assert.ok(
      found.some((kind) => expected.test(kind)),
      found.join(' | ')
    );
  });
}

for (const sql of [
  'DELETE FROM public.users WHERE (id = 1 OR id = 2) AND created_at < now();',
  'DELETE FROM public.users WHERE (id = 1 AND true) OR (k = 2 AND false);',
  'CREATE FUNCTION public.f(int) RETURNS void LANGUAGE plpgsql AS $$\nDECLARE\n  p_id ALIAS FOR $1;\nBEGIN\n  DELETE FROM public.users WHERE id = p_id;\nEND $$;',
  'ALTER FUNCTION public.f(int) RENAME TO g;\nDELETE FROM public.users WHERE users.id = 1;',
  'ALTER TABLE public.holder ATTACH PARTITION public.users DEFAULT;',
  'SET search_path = public, extensions;',
]) {
  test(`admits: ${sql.slice(0, 90)}`, () => {
    assert.deepEqual(classifyMigrationSql(sql), []);
  });
}

// PostgreSQL folds only ASCII letters of unquoted names and keeps 63 bytes
// of every name.
const aliasDelete = (name, ref = name) =>
  `DO $$\nDECLARE\n  r record := ROW(1);\n  ${name} ALIAS FOR r;\nBEGIN\n  DELETE FROM public.users AS ${ref} WHERE ${ref}.f1 = 1;\nEND $$;`;
const long = `${'a'.repeat(63)}1`;

for (const [sql, expected] of [
  [
    'DELETE FROM public.users WHERE JSON_ARRAY(SELECT x FROM (VALUES (1)) t(x)) IS NOT NULL;',
    /delete-all/u,
  ],
  [
    'DELETE FROM public.users USING (SELECT 1 AS y) u WHERE JSON_ARRAY(SELECT users.x FROM (VALUES (1)) users(x)) IS NOT NULL;',
    /delete-all/u,
  ],
  [aliasDelete(long), /delete-all/u],
  [aliasDelete(`"${long}"`), /delete-all/u],
  [aliasDelete('é'.repeat(32)), /delete-all|non-ASCII name/u],
  [aliasDelete('É'), /delete-all|non-ASCII name/u],
  [aliasDelete('Users', 'users'), /delete-all/u],
  ['SET search_path = DEFAULT;', /runner schema/u],
  ['RESET search_path;', /runner schema/u],
  ['ALTER FUNCTION public.f() RESET search_path;', /runner schema/u],
  ['RESET ALL;', /RESET ALL/u],
  ['ALTER ROLE ALL RESET ALL;', /RESET ALL/u],
  ['DELETE FROM public.users WHERE (true OR id = 1)::bool;', /delete-all/u],
  ['DELETE FROM public.users WHERE (true OR id = 1) IS TRUE;', /delete-all/u],
  ['DELETE FROM public.users WHERE COALESCE(true OR id = 1);', /delete-all/u],
  [
    'DELETE FROM public.users WHERE (SELECT true OR users.id = 1);',
    /delete-all/u,
  ],
  ['DELETE FROM public.users WHERE NOT (false AND id = 1);', /delete-all/u],
]) {
  test(`refuses: ${sql.slice(0, 90)}`, () => {
    const found = refusal(sql);
    assert.ok(
      found.some((kind) => expected.test(kind)),
      found.join(' | ')
    );
  });
}

for (const sql of [
  aliasDelete('x_alias', 'u'),
  'DELETE FROM public.users WHERE id IN (SELECT user_id FROM public.x WHERE x.a OR x.b);',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 FROM public.x WHERE x.u = users.id AND (x.a OR x.b));',
  'DELETE FROM public.users WHERE NOT (id = 1 OR id = 2);',
  'RESET role;',
  "CREATE FUNCTION public.f() RETURNS int LANGUAGE sql SET search_path = '' AS $$ SELECT 1 $$;",
]) {
  test(`admits: ${sql.slice(0, 90)}`, () => {
    assert.deepEqual(classifyMigrationSql(sql), []);
  });
}

const migration = (name) => `apps/database/supabase/migrations/${name}.sql`;

function pendingRefusals(files) {
  const entries = Object.keys(files).map((path) => ({
    status: 'A',
    mode: '100644',
    path,
  }));
  return classifyPending(entries, (path) => files[path]).refusals;
}

test('a cascading foreign key in one pending file refuses a DELETE in another', () => {
  assert.deepEqual(
    pendingRefusals({
      [migration('20990101000000_add_key')]:
        'ALTER TABLE public.users ADD COLUMN k int DEFAULT 1 REFERENCES public.p(k) ON DELETE CASCADE;',
      [migration('20990101000001_prune')]: 'DELETE FROM public.p WHERE k = 1;',
    }),
    [
      `${migration('20990101000001_prune')}:1: delete-cascade (DELETE where a cascading foreign key is added to a table)`,
      `${migration('20990101000001_prune')}:1: delete-all (DELETE from a relation another pending migration names)`,
    ]
  );
});

test('a routine renamed in one pending file refuses a DELETE it qualifies in another', () => {
  const refusals = pendingRefusals({
    [migration('20990101000000_wipe')]:
      'CREATE FUNCTION pg_temp.f(id int) RETURNS void LANGUAGE sql AS $$ DELETE FROM public.users WHERE users.id = 1 $$;',
    [migration('20990101000001_rename')]:
      'ALTER FUNCTION pg_temp.f(int) RENAME TO users;',
  });
  assert.deepEqual(refusals, [
    `${migration('20990101000000_wipe')}:1: delete-all (routine renamed to the table)`,
    `${migration('20990101000000_wipe')}:1: delete-all (DELETE stored to run later beside other pending migrations)`,
  ]);
});

test('a view made in one pending file refuses a DELETE through it in another', () => {
  assert.deepEqual(
    pendingRefusals({
      [migration('20990101000000_view')]:
        'CREATE VIEW public.v AS SELECT true AS ok FROM public.users;',
      [migration('20990101000001_delete')]: 'DELETE FROM public.v WHERE ok;',
    }),
    [
      `${migration('20990101000001_delete')}:1: delete-all (DELETE through a view a pending migration makes)`,
      `${migration('20990101000001_delete')}:1: delete-all (DELETE from a relation another pending migration names)`,
    ]
  );
});

test('a table SELECT INTO makes in one pending file refuses a DELETE it decides in another', () => {
  assert.deepEqual(
    pendingRefusals({
      [migration('20990101000000_into')]:
        'SELECT 1 AS u INTO public.e WHERE false;',
      [migration('20990101000001_delete')]:
        'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM public.e WHERE e.u = users.id);',
    }),
    [
      `${migration('20990101000001_delete')}:1: delete-all (DELETE filtered by a relation a pending migration makes)`,
      `${migration('20990101000001_delete')}:1: delete-all (DELETE beside other pending migrations reads more than its columns and constants)`,
    ]
  );
});

test('a routine made in one pending file refuses a DELETE that calls it as a column in another', () => {
  assert.deepEqual(
    pendingRefusals({
      [migration('20990101000000_routine')]:
        'CREATE FUNCTION public.empty_srf(pg_catalog.pg_class) RETURNS SETOF int LANGUAGE sql AS $$ SELECT 1 WHERE false $$;',
      [migration('20990101000001_delete')]:
        'DELETE FROM public.users WHERE id NOT IN (SELECT c.empty_srf FROM pg_catalog.pg_class c);',
    }),
    [
      `${migration('20990101000001_delete')}:1: delete-all (DELETE filtered by a routine a pending migration makes)`,
      `${migration('20990101000001_delete')}:1: delete-all (DELETE reads a system catalog or looks objects up)`,
      `${migration('20990101000001_delete')}:1: delete-all (DELETE beside other pending migrations reads more than its columns and constants)`,
    ]
  );
});

test('pending files without joint effects keep their own findings', () => {
  assert.deepEqual(
    pendingRefusals({
      [migration('20990101000000_key')]:
        'ALTER TABLE public.users ADD CONSTRAINT f FOREIGN KEY (k) REFERENCES public.q(k);',
      [migration('20990101000001_prune')]: 'DELETE FROM public.p WHERE k = 1;',
      [migration('20990101000002_wipe')]: 'TRUNCATE public.t;',
    }),
    [`${migration('20990101000002_wipe')}:1: truncate`]
  );
});

test('the scanner refuses output that does not match the text', () => {
  assert.equal(scanSql("select 'a' -- c").length, 3);
  assert.throws(() => scanSql(`select '${'x'.repeat(5000)}'`), SqlParseError);
});
