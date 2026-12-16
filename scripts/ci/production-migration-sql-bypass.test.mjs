// Reproducers for ways to run destructive or unclassified SQL past the
// production migration guard, and safe forms it must keep admitting.
import assert from 'node:assert/strict';
import test from 'node:test';
import { scanSql, SqlParseError } from './pg-parser.mjs';
import {
  classifyMigrationSql,
  SqlScanError,
} from './production-migration-sql-classify.mjs';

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

test('the scanner refuses output that does not match the text', () => {
  assert.equal(scanSql("select 'a' -- c").length, 3);
  assert.throws(() => scanSql(`select '${'x'.repeat(5000)}'`), SqlParseError);
});
