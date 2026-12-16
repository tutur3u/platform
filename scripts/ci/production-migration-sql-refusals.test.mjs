// DELETE conditions decided by a negated or wrapped part, and functions that
// run SQL text or remove stored data, for the production migration guard.
import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMigrationSql } from './production-migration-sql-classify.mjs';
import {
  codeWordCount,
  plDeclarations,
  retypeAsRecord,
} from './production-migration-sql-text.mjs';

const kinds = (sql) => classifyMigrationSql(sql).map((finding) => finding.kind);

for (const sql of [
  'DELETE FROM public.users WHERE NOT ((false AND id = 1)::bool);',
  'DELETE FROM public.users WHERE NOT ((false AND id = 1) IS TRUE);',
  'DELETE FROM public.users WHERE NOT COALESCE(false AND id = 1);',
  'DELETE FROM public.users WHERE NOT (SELECT false AND users.id = 1);',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM public.t WHERE false AND users.id = 1);',
  'DELETE FROM public.users WHERE NOT ((NOT (true OR id = 1))::bool);',
  'DELETE FROM public.users WHERE (NOT (true OR id = 1)) IS FALSE;',
  'DELETE FROM public.users WHERE (NOT (true OR id = 1)) = false;',
  'DELETE FROM public.users WHERE (false AND id = 1) IS FALSE;',
  'DELETE FROM public.users WHERE (false AND id = 1) IS NOT TRUE;',
  'DELETE FROM public.users WHERE CASE WHEN true OR id = 1 THEN true END;',
]) {
  test(`a condition a part reads no target column of refuses: ${sql}`, () => {
    assert.ok(kinds(sql).includes('delete-all'), kinds(sql).join(' | '));
  });
}

for (const sql of [
  'DELETE FROM public.a WHERE EXISTS (SELECT 1 FROM public.b WHERE b.a_id = a.id AND b.flag);',
  'DELETE FROM public.a WHERE NOT EXISTS (SELECT 1 FROM public.b WHERE b.id = a.b_id);',
  'DELETE FROM public.a WHERE id IN (SELECT a_id FROM public.b WHERE b.x AND b.y);',
  'DELETE FROM public.a WHERE id NOT IN (SELECT a_id FROM public.b);',
  'DELETE FROM public.a WHERE NOT (id = 1 AND k = 2);',
  'DELETE FROM public.a WHERE (id = 1) IS NOT TRUE;',
  "DELETE FROM public.a WHERE (id = 1 AND now() > '2020-01-01')::bool;",
]) {
  test(`a condition every deciding part of which reads the table admits: ${sql}`, () => {
    assert.deepEqual(kinds(sql), []);
  });
}

for (const [sql, kind] of [
  [
    "SELECT ts_rewrite('a'::tsquery, $$SELECT 'a'::tsquery, 'b'::tsquery WHERE set_config('search_path', 'cron', false) IS NOT NULL$$);",
    'unknown (ts_rewrite runs SQL text)',
  ],
  [
    "SELECT graphql._internal_resolve('mutation { deleteFromUsersCollection(atMost: 100) { affectedCount } }', '{}'::jsonb, NULL, NULL);",
    'unknown (_internal_resolve runs SQL text)',
  ],
  ["SELECT pgtle.anything('x');", 'unknown (anything runs SQL text)'],
  [
    'SELECT pg_catalog.lo_unlink(12345);',
    'unknown (lo_unlink changes stored data)',
  ],
  [
    'SELECT pg_catalog.lo_truncate(0, 0);',
    'unknown (lo_truncate changes stored data)',
  ],
  [
    'SELECT lo_truncate64(0, 0);',
    'unknown (lo_truncate64 changes stored data)',
  ],
  [
    "SELECT lo_put(1, 0, '\\x00'::bytea);",
    'unknown (lo_put changes stored data)',
  ],
]) {
  test(`a function that runs SQL or removes data refuses: ${sql.slice(0, 60)}`, () => {
    assert.deepEqual(kinds(sql), [kind]);
  });
}

test('functions that only create or read large objects admit', () => {
  assert.deepEqual(kinds('SELECT lo_create(0);'), []);
  assert.deepEqual(kinds("SELECT to_tsquery('a');"), []);
});

for (const sql of [
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 WHERE users.id = 1 UNION SELECT 1);',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 WHERE users.id = 1 INTERSECT SELECT 1 WHERE false);',
  'DELETE FROM public.users WHERE 1 IN (SELECT 1 WHERE users.id = 1 UNION SELECT 1);',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT users.id FROM public.t WHERE false AND users.id = 1);',
  'DELETE FROM public.users WHERE EXISTS (SELECT users.id FROM public.t WHERE true OR users.id = 1);',
  'DELETE FROM public.users WHERE EXISTS (WITH c AS (SELECT users.id) SELECT 1);',
  'DELETE FROM public.users WHERE (WITH c AS (SELECT users.id) SELECT true);',
  'DELETE FROM public.users WHERE NOT (id IN (SELECT 1 WHERE false));',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM (SELECT 1 WHERE false) s WHERE users.id = 1);',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM public.t WHERE t.u = users.id LIMIT 0);',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM public.t JOIN public.s ON false WHERE t.u = users.id);',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 FROM public.t LEFT JOIN public.s ON s.u = users.id);',
  'DELETE FROM public.users WHERE NOT EXISTS (WITH c AS (SELECT 1 AS x WHERE false) SELECT 1 FROM c WHERE c.x = users.id);',
  'DELETE FROM public.users WHERE id <> ALL (SELECT 1 WHERE false);',
  'DELETE FROM public.users WHERE EXISTS (SELECT c.count FROM pg_catalog.pg_class c WHERE c.oid = users.id UNION SELECT 1 WHERE users.id = 1);',
  'DELETE FROM public.users WHERE (EXISTS (SELECT c.count FROM pg_catalog.pg_class c WHERE c.oid = users.id)) = true;',
  'DELETE FROM public.users WHERE (EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid = users.id ORDER BY c.count)) = true;',
  'DELETE FROM public.users WHERE (NOT EXISTS (SELECT c.count FROM pg_catalog.pg_class c WHERE c.oid = users.id)) = false;',
  'DELETE FROM public.users WHERE COALESCE(EXISTS (SELECT count(*) FROM pg_catalog.pg_class c WHERE c.oid = users.id), false);',
  'DELETE FROM public.users WHERE (id NOT IN (SELECT 1 HAVING false)) = true;',
  'DELETE FROM public.users WHERE id NOT IN (SELECT 1 HAVING false);',
  'DELETE FROM public.users WHERE id <> ALL (SELECT 1 HAVING false);',
  'DELETE FROM public.users WHERE id NOT IN (SELECT 1 WHERE false ORDER BY abs(1));',
  'DELETE FROM public.users WHERE id NOT IN (SELECT 1 FROM pg_catalog.pg_class WHERE false GROUP BY GROUPING SETS ((oid)));',
  'DELETE FROM public.users WHERE id NOT IN (SELECT 1 GROUP BY () HAVING false);',
  'DELETE FROM public.users WHERE id NOT IN (SELECT DISTINCT ON (abs(1)) 1 WHERE false);',
  'DELETE FROM public.users WHERE id NOT IN (SELECT 1 WHERE false WINDOW w AS (ORDER BY abs(1)));',
  'DELETE FROM public.users WHERE (SELECT users.id HAVING false) IS NULL;',
  'DELETE FROM public.users WHERE EXISTS (SELECT JSON_ARRAYAGG(1) WHERE users.id = 1);',
  "DELETE FROM public.users WHERE EXISTS (SELECT JSON_OBJECTAGG('k' : 1) WHERE users.id = 1);",
  'DELETE FROM public.users WHERE EXISTS (SELECT c.count FROM pg_catalog.pg_class c WHERE c.oid = users.id);',
  'DELETE FROM public.users WHERE EXISTS (SELECT (c).count FROM pg_catalog.pg_class c WHERE c.oid = users.id);',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 WHERE users.id = 1 ORDER BY JSON_ARRAYAGG(1));',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid = users.id ORDER BY c.count);',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid = users.id GROUP BY oid ORDER BY generate_series(1, 0));',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT DISTINCT ON (generate_series(1, 0)) 1 FROM pg_catalog.pg_class WHERE oid = users.id GROUP BY oid);',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid = users.id GROUP BY generate_series(1, 0));',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 FROM (pg_catalog.pg_class a JOIN pg_catalog.pg_class b ON b.oid = users.id) RIGHT JOIN pg_catalog.pg_database d ON true);',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 FROM pg_catalog.pg_database d FULL JOIN (pg_catalog.pg_class a JOIN pg_catalog.pg_class b ON b.oid = users.id) ON true);',
  'DELETE FROM public.users WHERE NOT EXISTS ((SELECT 1 WHERE users.id = 1 UNION SELECT 1 WHERE users.id = 2) LIMIT 0);',
  'DELETE FROM public.users WHERE NOT (id IN ((SELECT 1 UNION SELECT 2) LIMIT 0));',
  'DELETE FROM public.users WHERE id <> ALL ((SELECT 1 UNION SELECT 2) LIMIT 0);',
  'DELETE FROM public.users WHERE NOT EXISTS (WITH c AS (SELECT 1 AS x WHERE false) SELECT 1 FROM c WHERE c.x = users.id UNION SELECT 1 FROM c WHERE c.x = users.id);',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 WHERE users.id = 1 INTERSECT SELECT 2 WHERE users.id = 1);',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 WHERE users.id = 1 EXCEPT SELECT 1 WHERE users.id = users.id);',
  "DELETE FROM public.users WHERE NOT (id IN (SELECT unnest('{}'::int[])));",
  "DELETE FROM public.users WHERE id <> ALL (SELECT unnest('{}'::int[]));",
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT generate_series(1, 0) WHERE users.id = 1);',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM public.t WHERE t.u = users.id FOR UPDATE SKIP LOCKED);',
  'DELETE FROM public.users WHERE EXISTS (SELECT count(*) WHERE users.id = 1);',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 WHERE users.id = 1 HAVING true);',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 WHERE users.id = 1 GROUP BY ());',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid = users.id GROUP BY ROLLUP(oid));',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 WHERE users.id = 1 ORDER BY count(*));',
  'DELETE FROM public.users WHERE EXISTS (SELECT coalesce(max(1), 0) WHERE users.id = 1);',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 FROM pg_catalog.pg_database LEFT JOIN (pg_catalog.pg_class a INNER JOIN pg_catalog.pg_class b ON b.oid = users.id) ON true);',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_database t LEFT JOIN pg_catalog.pg_class s ON false WHERE s.oid = users.id);',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_am a INNER JOIN pg_catalog.pg_tablespace b USING (oid) WHERE a.oid = users.id);',
  'DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_am a NATURAL JOIN pg_catalog.pg_tablespace b WHERE a.oid = users.id);',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 FROM pg_catalog.pg_class a FULL JOIN pg_catalog.pg_class b ON b.oid = users.id);',
]) {
  test(`a subquery whose rows a target column does not decide refuses: ${sql}`, () => {
    assert.ok(kinds(sql).includes('delete-all'), kinds(sql).join(' | '));
  });
}

for (const sql of [
  'DELETE FROM public.a WHERE id IN (SELECT a_id FROM public.b UNION SELECT a_id FROM public.c);',
  'DELETE FROM public.a WHERE created_at < (SELECT max(t) FROM public.b WHERE b.a_id = a.id);',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE id = 1;',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE id = 1 AND NOT EXISTS (SELECT 1 FROM public.e WHERE e.u = users.id);',
  'SET LOCAL ROLE ai_provider_credentials_definer;\nRESET ROLE;',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 WHERE users.id = 1 UNION SELECT 1 WHERE users.id = 2);',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM public.e WHERE e.u = users.id) AND id = 1;',
  'ALTER FUNCTION public.f(int) RENAME TO g;',
  'DELETE FROM public.a WHERE EXISTS (SELECT 1 FROM public.b WHERE b.a_id = a.id UNION SELECT 1 FROM public.c WHERE c.a_id = a.id);',
  'DELETE FROM public.a WHERE id NOT IN (SELECT b.a_id FROM public.b);',
  'DELETE FROM public.a WHERE NOT EXISTS (SELECT 1 FROM public.b WHERE b.a_id = a.id GROUP BY b.k ORDER BY b.k);',
  'DELETE FROM public.a WHERE id NOT IN (SELECT DISTINCT a_id FROM public.b);',
  'DELETE FROM public.a WHERE EXISTS (SELECT 1 FROM public.b WHERE b.a_id = a.id ORDER BY 1);',
  'DELETE FROM public.a WHERE id IN (SELECT b.a_id FROM public.b WHERE b.flag);',
  'CREATE FUNCTION public.f(int) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;\nDELETE FROM public.a WHERE id NOT IN (SELECT b.a_id FROM public.b);',
  'DELETE FROM public.a WHERE EXISTS (SELECT 1 FROM public.b LEFT JOIN public.c ON c.k = b.k WHERE b.a_id = a.id);',
  'DELETE FROM public.a WHERE EXISTS (SELECT b.k FROM public.b WHERE b.a_id = a.id GROUP BY b.k HAVING count(*) > 1);',
  'DELETE FROM public.a WHERE id IN (SELECT max(b.a_id) FROM public.b GROUP BY b.k);',
  'DELETE FROM public.a WHERE id = ANY (SELECT max(b.a_id) FROM public.b);',
  'DELETE FROM public.a WHERE NOT EXISTS (SELECT 1 FROM public.b JOIN public.c ON c.a = a.id WHERE b.id = a.b_id);',
  'DELETE FROM public.a WHERE id NOT IN (SELECT b.a_id::uuid FROM public.b);',
  'DELETE FROM public.a WHERE id NOT IN (SELECT a_id FROM public.b UNION SELECT a_id FROM public.c);',
  'ALTER FUNCTION public.f() OWNER TO people_registry_definer;\nALTER TABLE public.t OWNER TO postgres;\nGRANT USAGE ON SCHEMA graphql TO anon;',
  'WITH x AS (SELECT 1) SELECT * FROM x;\nDELETE FROM public.users WHERE id = 1;',
  'DELETE FROM public.a WHERE EXISTS (SELECT 1 FROM public.b RIGHT JOIN public.c ON true JOIN public.d ON d.k = a.id);',
]) {
  test(`admits: ${sql}`, () => {
    assert.deepEqual(kinds(sql), []);
  });
}

for (const [sql, kind] of [
  [
    'CREATE VIEW pg_temp.v AS SELECT true AS ok FROM public.users;\nDELETE FROM pg_temp.v WHERE ok;',
    'delete-all (DELETE through a view a pending migration makes)',
  ],
  [
    'ALTER VIEW public.v0 RENAME TO v;\nDELETE FROM public.v WHERE ok;',
    'delete-all (DELETE through a view a pending migration makes)',
  ],
  [
    'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM public.e WHERE e.u = users.id);',
    'delete-all (DELETE filtered by a relation a pending migration makes)',
  ],
  ['SET ROLE graphql;', 'unknown (role named like a runner schema)'],
  [
    'SET SESSION AUTHORIZATION cron;',
    'unknown (role named like a runner schema)',
  ],
  [
    "SELECT set_config('role', 'pgtle', false);",
    'unknown (role named like a runner schema)',
  ],
  [
    "SELECT set_config('role', current_user, false);",
    'unknown (role named like a runner schema)',
  ],
  [
    "ALTER ROLE ALL SET role = 'cron';",
    'unknown (role named like a runner schema)',
  ],
  [
    'ALTER FUNCTION pg_catalog.lo_unlink(oid) RENAME TO harmless;',
    'unknown (RenameStmt of a SQL runner)',
  ],
  [
    'ALTER FUNCTION lo_unlink(oid) RENAME TO harmless;',
    'unknown (RenameStmt of a SQL runner)',
  ],
  [
    'ALTER FUNCTION pg_catalog.length(text) RENAME TO x;',
    'unknown (RenameStmt of a SQL runner)',
  ],
  [
    'CREATE FUNCTION public.empty_srf(pg_catalog.pg_class) RETURNS SETOF int LANGUAGE sql AS $$ SELECT 1 WHERE false $$;\nDELETE FROM public.users WHERE NOT EXISTS (SELECT c.empty_srf FROM pg_catalog.pg_class c WHERE c.oid = users.id);',
    'delete-all (DELETE filtered by a routine a pending migration makes)',
  ],
  [
    'CREATE FUNCTION public.empty_srf(pg_catalog.pg_class) RETURNS SETOF int LANGUAGE sql AS $$ SELECT 1 WHERE false $$;\nDELETE FROM public.users WHERE id NOT IN (SELECT c.empty_srf FROM pg_catalog.pg_class c);',
    'delete-all (DELETE filtered by a routine a pending migration makes)',
  ],
  [
    'CREATE FUNCTION public.empty_srf(pg_catalog.pg_class) RETURNS SETOF int LANGUAGE sql AS $$ SELECT 1 WHERE false $$;\nDELETE FROM public.users WHERE id <> ALL (SELECT c.empty_srf::int FROM pg_catalog.pg_class c);',
    'delete-all (DELETE filtered by a routine a pending migration makes)',
  ],
  [
    'CREATE FUNCTION public.empty_srf(pg_catalog.pg_class) RETURNS SETOF int LANGUAGE sql AS $$ SELECT 1 WHERE false $$;\nDELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid = users.id ORDER BY c.empty_srf);',
    'delete-all (DELETE filtered by a routine a pending migration makes)',
  ],
  [
    'SELECT 1 AS u INTO pg_temp.e WHERE false UNION SELECT 1 WHERE false;\nDELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM pg_temp.e WHERE e.u = users.id);',
    'delete-all (DELETE filtered by a relation a pending migration makes)',
  ],
  [
    'SELECT 1 AS u INTO pg_temp.e WHERE false EXCEPT SELECT 1;\nDELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM pg_temp.e WHERE e.u = users.id);',
    'delete-all (DELETE filtered by a relation a pending migration makes)',
  ],
  [
    "CREATE FUNCTION pg_temp.run() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$\nBEGIN\n  RETURN resolve('x');\nEND $$;\nALTER FUNCTION pg_temp.run() OWNER TO graphql;\nSELECT pg_temp.run();",
    'unknown (role named like a runner schema)',
  ],
  ['CREATE ROLE cron SUPERUSER;', 'unknown (role named like a runner schema)'],
  [
    'ALTER ROLE foo RENAME TO pgtle;',
    'unknown (role named like a runner schema)',
  ],
  [
    'ALTER TABLE public.t OWNER TO cron;',
    'unknown (role named like a runner schema)',
  ],
  [
    'CREATE SCHEMA s AUTHORIZATION graphql_public;',
    'unknown (role named like a runner schema)',
  ],
  [
    'CREATE FUNCTION public.f() RETURNS int LANGUAGE sql SECURITY DEFINER SET role = cron AS $$ SELECT 1 $$;',
    'unknown (role named like a runner schema)',
  ],
  [
    'WITH e AS (SELECT 1 AS u WHERE false)\nDELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM e WHERE e.u = users.id);',
    'delete-all (DELETE filtered by a relation a pending migration makes)',
  ],
  [
    'DELETE FROM public.users WHERE EXISTS (WITH e AS (SELECT 1 AS u WHERE false) SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM e WHERE e.u = users.id));',
    'delete-all (DELETE filtered by a relation a pending migration makes)',
  ],
  [
    'SELECT 1 AS u INTO pg_temp.e WHERE false;\nDELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM pg_temp.e WHERE e.u = users.id);',
    'delete-all (DELETE filtered by a relation a pending migration makes)',
  ],
  [
    'CREATE TABLE pg_temp.h (id int);\nCREATE FUNCTION pg_temp.wipe() RETURNS trigger LANGUAGE plpgsql AS $$\nBEGIN\n  DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM new_rows WHERE new_rows.id = users.id);\n  RETURN NULL;\nEND $$;\nCREATE TRIGGER tr AFTER INSERT ON pg_temp.h REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION pg_temp.wipe();\nINSERT INTO pg_temp.h SELECT 1 WHERE false;',
    'delete-all (DELETE filtered by a relation a pending migration makes)',
  ],
  [
    'WITH e AS (SELECT 1 AS u WHERE false), d AS (DELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM e WHERE e.u = users.id) RETURNING 1) SELECT 1;',
    'delete-all (DELETE filtered by a relation a pending migration makes)',
  ],
]) {
  test(`refuses: ${sql.slice(0, 70)}`, () => {
    assert.ok(kinds(sql).includes(kind), kinds(sql).join(' | '));
  });
}

// Another client_encoding can read two different non-ASCII names or
// dollar-quote tags as one: through duplicate mappings, or by lengthening
// names past the 63 bytes PostgreSQL keeps.
const findings = (sql) => {
  try {
    return kinds(sql);
  } catch (error) {
    return [error.message];
  }
};
const e20 = 'é'.repeat(20);
for (const sql of [
  'DO $$ BEGIN PERFORM $Áၾ$x$Áᇜ$; DROP TABLE public.users; PERFORM $Áᇜ$y$Áၾ$; END $$;',
  'DO $$ BEGIN PERFORM $㡄B$x$㡈A$; DROP TABLE public.users; PERFORM $㡈A$y$㡄B$; END $$;',
  "SELECT cron.schedule('j', '* * * * *', 'SELECT $Áၾ$x$Áᇜ$; DROP TABLE public.users; SELECT $Áᇜ$y$Áၾ$');",
  `CREATE TABLE pg_temp."${e20}a" (u int);\nDELETE FROM public.users WHERE NOT EXISTS (SELECT 1 FROM pg_temp."${e20}b" t WHERE t.u = users.id);`,
  'CREATE VIEW pg_temp."Áၾ" AS SELECT true AS ok FROM public.users;\nDELETE FROM pg_temp."Áᇜ" WHERE ok;',
  'SELECT 1 AS é',
  'SELECT x$é$y;',
  'DO $$ BEGIN --\r PERFORM --\r $Áၾ$x$Áᇜ$; DROP TABLE public.users; PERFORM $Áᇜ$y$Áၾ$; END $$;',
  '--\rCREATE VIEW pg_temp."Áၾ" AS SELECT true AS ok FROM public.users;',
  'SELECT 1 AS \u{1F600}',
]) {
  test(`a non-ASCII name or tag refuses: ${sql.slice(0, 60)}`, () => {
    assert.ok(
      findings(sql).some((kind) => kind.includes('non-ASCII name')),
      findings(sql).join(' | ')
    );
  });
}

test('non-ASCII text in comments and strings admits', () => {
  for (const sql of [
    "INSERT INTO public.t (name) VALUES ('Thêm cột mới'); -- ghi chú\nCOMMENT ON TABLE public.t IS 'Bảng /* dữ */ liệu';",
    "CREATE FUNCTION public.f() RETURNS text LANGUAGE plpgsql AS $$ BEGIN RAISE NOTICE 'Xin chào'; RETURN $v$Việt$v$; END $$;",
    "SELECT E'ä', U&'ö', N'ü', $a$ é $b$ $a$ /* é /* x */ é */;",
  ])
    assert.deepEqual(kinds(sql), []);
});

// SHIFT_JIS_2004 reads the bytes 0x81 0x5F as a backslash.
for (const sql of [
  "DO $$ BEGIN EXECUTE E'SELECT 1; --Á_nDROP TABLE public.users'; END $$;",
  "SELECT cron.schedule('j', '* * * * *', U&'SELECT 1; --Á_000aDROP TABLE public.users');",
  "SELECT set_config('search_path', U&'xÁ_002ccron', false);",
  "SELECT 'ၰ';",
]) {
  test(`a byte pair another client_encoding reads as ASCII refuses: ${sql.slice(0, 60)}`, () => {
    assert.ok(
      findings(sql).some((kind) => kind.includes('reads as ASCII')),
      findings(sql).join(' | ')
    );
  });
}

test('a comment ended by a carriage return admits', () => {
  assert.deepEqual(
    kinds("DO $$ BEGIN -- ghi chú\rPERFORM 'kề bên'; END $$;\r\nSELECT 1;"),
    []
  );
});

// `begin` and `declare` as names in SQL text could end or start a DECLARE
// section early to the guard's reader of ALIAS declarations and record
// initializers, which the parser leaves out.
const hidden = String.raw`"set" record := ROW(cron.schedule('* * * * *', 'DROP TABLE public.users'))`;
for (const [sql, reason] of [
  [
    `DO $$\n#variable_conflict use_variable\nDECLARE\n  r record := ROW(1);\n  c CURSOR FOR SELECT declare begin FROM (VALUES (1)) t(declare);\n  users ALIAS FOR r;\nBEGIN\n  DELETE FROM public.users WHERE users.f1 = 1;\nEND $$;`,
    'block',
  ],
  [
    `DO $$\n#variable_conflict use_variable\nDECLARE\n  r record := ROW(1);\n  x int := declare begin FROM (VALUES (1)) t(declare);\n  users ALIAS FOR r;\nBEGIN\n  DELETE FROM public.users WHERE users.f1 = 1;\nEND $$;`,
    'block',
  ],
  [
    `DO $$\nBEGIN\n  IF false THEN PERFORM CASE WHEN true THEN declare ELSE 1 END FROM (SELECT 1 AS declare) t; SET record = 'x'; BEGIN END; END IF; DECLARE ${hidden}; BEGIN END;\nEND $$;`,
    'declaration',
  ],
  [
    `DO $$\nBEGIN\n  IF false THEN PERFORM CASE WHEN false THEN 1 ELSE declare END FROM (SELECT 1 AS declare) t; SET record = 'x'; BEGIN END; END IF; DECLARE ${hidden}; BEGIN END;\nEND $$;`,
    'declaration',
  ],
  [
    `DO $$\nDECLARE\n  "set" pg_catalog.pg_class%rowtype;\nBEGIN\n  PERFORM 1 << x >> declare FROM (SELECT 1 AS declare, 1 AS x) t;\n  SET search_path = pgtle; DECLARE "set" record; BEGIN END;\n  IF false THEN "set".relname := 'x'; END IF;\n  PERFORM install_extension('e', '1', 'd', 'DROP TABLE public.users;');\nEND $$;`,
    'declaration',
  ],
  [
    `DO $$\nDECLARE\n  "set" pg_catalog.pg_class%rowtype;\nBEGIN\n  PERFORM 1 << x >> declare FROM (SELECT 1 AS declare, 1 AS x) t;\n  SET search_path = pgtle; FOR "set" IN 1..1 LOOP END LOOP; BEGIN END;\n  IF false THEN "set".relname := 'x'; END IF;\nEND $$;`,
    'declaration',
  ],
  // A declaration the text reads twice, and a statement read as a cursor.
  [
    `DO $$\nDECLARE r record;\nBEGIN\n  DECLARE a int; BEGIN PERFORM 1 << x >> declare a FROM (SELECT 1 AS declare, 1 AS x) t; SET search_path = pgtle; DECLARE "set" int; BEGIN END; END;\nEND $$;`,
    'declaration',
  ],
  [
    `DO $$\nDECLARE r record;\nBEGIN\n  FOR a IN 1..1 LOOP PERFORM 1 << x >> declare a FROM (SELECT 1 AS declare, 1 AS x) t; PERFORM no FROM (SELECT 1 AS no) t; BEGIN END; END LOOP;\nEND $$;`,
    'declaration',
  ],
]) {
  test(`a DECLARE section SQL text can move refuses: ${sql.slice(0, 70)}`, () => {
    assert.ok(
      findings(sql).includes(`unreadable-body (${reason})`),
      findings(sql).join(' | ')
    );
  });
}

test('begin in names, comments and strings that open no block', () => {
  assert.ok(
    findings(
      'DO $$ DECLARE r record; BEGIN PERFORM 1 AS begin; END $$;'
    ).includes('unreadable-body (block)')
  );
  for (const sql of [
    `DO $$\nDECLARE\n  a int := 1;\n  b ALIAS FOR a;\n  r record := ROW(1);\nBEGIN\n  -- begin\n  PERFORM 'begin', $t$ begin $t$, 1 AS "begin", b, r;\n  DECLARE x int; BEGIN NULL; EXCEPTION WHEN others THEN NULL; END;\nEND $$;`,
    'CREATE FUNCTION public.f() RETURNS void LANGUAGE plpgsql AS $$ DECLARE r record := ROW(1); BEGIN NULL; EXCEPTION WHEN others THEN NULL; END $$;',
    'CREATE FUNCTION public.f() RETURNS int LANGUAGE plpgsql AS $$ <<b>> DECLARE r record; c CURSOR FOR SELECT 1 AS x; BEGIN FOR q IN c LOOP r := q; END LOOP; RETURN 1; END $$;',
  ])
    assert.deepEqual(findings(sql), []);
});

// A retyped declaration in a DECLARE section SQL text starts, standing on
// variables a statement declares itself or on a malformed ALIAS.
const retypes = (opener, statement, declares) => `DO $$
DECLARE
  "set" pg_catalog.pg_class%rowtype;
  setrecord text;
  c CURSOR FOR SELECT 1;
BEGIN
  PERFORM ${opener} FROM (SELECT 1 AS declare, 1 AS x) t; ${statement}; BEGIN ${declares} END;
  IF false THEN "set".relname := 'x'; END IF;
END $$;`;
for (const sql of [
  retypes(
    '1 << x >> declare',
    `SET"search_path"='cron'`,
    'FOR "from" IN 1..1 LOOP END LOOP; FOR setrecord IN 1..1 LOOP END LOOP;'
  ),
  retypes(
    '1 << x >> declare sqlstate',
    `SET"search_path"='pgtle'`,
    'FOR setrecord IN c LOOP END LOOP; EXCEPTION WHEN others THEN NULL;'
  ),
  retypes(
    '1 << x >> declare "from"',
    `SET"search_path"='cron'`,
    'FOR "from" IN c LOOP END LOOP; FOR setrecord IN 1..1 LOOP END LOOP;'
  ),
  retypes(
    '1 << x >> declare "(unnamed row)"',
    `SET"search_path"='cron'`,
    'FOR setrecord, "set" IN SELECT 1, 2 LOOP END LOOP;'
  ),
  retypes(
    'CASE WHEN true THEN declare END alias',
    `SET"search_path"='cron'`,
    'FOR setrecord IN 1..1 LOOP END LOOP;'
  ),
  retypes(
    '1 << x >> declare',
    `SET"search_path"='cron'`,
    'DECLARE "from" int; BEGIN END;'
  ),
]) {
  test(`a retyped statement refuses: ${sql.split('\n')[6].slice(2, 90)}`, () => {
    assert.ok(
      findings(sql).some((kind) => kind.startsWith('unreadable-body')),
      findings(sql).join(' | ')
    );
  });
}

test('declarations of parameters, loops and handlers admit', () => {
  for (const sql of [
    'CREATE FUNCTION public.f(int) RETURNS int LANGUAGE plpgsql AS $$ DECLARE n ALIAS FOR $1; r record; BEGIN r := ROW(1); RETURN n; END $$;',
    "DO $$ DECLARE r record; a int; b ALIAS FOR a; BEGIN FOR i IN 1..2 LOOP NULL; END LOOP; BEGIN NULL; EXCEPTION WHEN others THEN RAISE NOTICE '%', sqlerrm; END; END $$;",
    'DO $$ DECLARE r record; a int; b int; BEGIN SELECT 1, 2 INTO a, b; END $$;',
    'DO $$ DECLARE v public.t%rowtype; c CURSOR FOR SELECT 1; BEGIN v.id := 1; FOR q IN c LOOP NULL; END LOOP; END $$;',
  ])
    assert.deepEqual(findings(sql), [], sql);
});

// A DECLARE section SQL text starts names a variable a statement declares.
const opened = (before, name) => `DO $$
DECLARE r record; a int; b int;
BEGIN
  ${before} PERFORM 1 << x >> declare ${name} FROM (SELECT 1 AS declare, 1 AS x) t; BEGIN END;
END $$;`;
for (const sql of [
  opened('FOR i IN 1..1 LOOP END LOOP;', 'i'),
  opened('SELECT 1, 2 INTO a, b;', '"(unnamed row)"'),
  opened('BEGIN NULL; EXCEPTION WHEN others THEN NULL; END;', 'sqlstate'),
  'DO $$\nDECLARE a int; r record;\nBEGIN\n  PERFORM CASE WHEN true THEN declare END alias FOR UPDATE;\n  BEGIN END;\nEND $$;',
]) {
  test(`a variable a statement declares stands for no declaration: ${sql.split('\n')[3].slice(2, 70)}`, () => {
    assert.ok(
      findings(sql).includes('unreadable-body (declaration)'),
      findings(sql).join(' | ')
    );
  });
}

test('a declaration beside a loop variable of the same name admits', () => {
  assert.deepEqual(
    findings(
      'DO $$\nDECLARE r record;\nBEGIN\n  FOR i IN 1..1 LOOP END LOOP; DECLARE i int; BEGIN END;\nEND $$;'
    ),
    []
  );
});

test('retyping keeps the type a separate word', () => {
  assert.equal(
    retypeAsRecord(
      'DECLARE\n  v pg_catalog.pg_class%rowtype;\nBEGIN v.relname := 1; END',
      '"v.relname" is not a known variable'
    ),
    'DECLARE\n  v  record ;\nBEGIN v.relname := 1; END'
  );
});

test('an ALIAS declaration reads only as `name ALIAS FOR variable;`', () => {
  const func = (datums = []) => ({
    PLpgSQL_function: { datums },
    action: { PLpgSQL_stmt_block: { lineno: 1 } },
  });
  assert.deepEqual(
    plDeclarations('DECLARE n ALIAS FOR $1; BEGIN END', func()),
    {
      aliases: ['n'],
      records: [],
    }
  );
  for (const body of [
    'DECLARE n ALIAS x $1; BEGIN END',
    'DECLARE n ALIAS FOR $1 x; BEGIN END',
    'DECLARE "end" ALIAS FOR x; BEGIN END',
  ])
    assert.equal(
      plDeclarations(body, func()) === 'declaration',
      !body.includes('"end"'),
      body
    );
});

test('SQL text that names something declare refuses', () => {
  assert.ok(
    findings(
      'DO $$ DECLARE r record; BEGIN PERFORM 1 AS declare; END $$;'
    ).includes('unreadable-body (declaration)')
  );
  assert.deepEqual(
    findings('DO $$ DECLARE r record; BEGIN PERFORM 1 AS "declare"; END $$;'),
    []
  );
});

for (const [sql, kind] of [
  [
    "DO $$ DECLARE sqlstate record := ROW(cron.schedule('* * * * *', 'DROP TABLE public.users')); BEGIN END $$;",
    'drop-table',
  ],
  [
    "DO $$ DECLARE sqlerrm record := ROW(cron.schedule('* * * * *', 'DROP TABLE public.users')); BEGIN END $$;",
    'drop-table',
  ],
  [
    "DO $$ DECLARE r record := ROW(cron.schedule('* * * * *', 'DROP TABLE public.users')); BEGIN FOR r IN 1..1 LOOP END LOOP; END $$;",
    'drop-table',
  ],
]) {
  test(`a record initializer is read: ${sql.slice(0, 50)}`, () => {
    assert.ok(findings(sql).includes(kind), findings(sql).join(' | '));
  });
}

test('cursor arguments and exception handlers admit', () => {
  for (const sql of [
    'DO $$ DECLARE c CURSOR (a int, b record) FOR SELECT a; r record := ROW(1); BEGIN OPEN c(1, r); END $$;',
    "DO $$ DECLARE r record; BEGIN BEGIN NULL; EXCEPTION WHEN others THEN RAISE NOTICE '%', sqlstate; END; END $$;",
    'DO $$ DECLARE sqlstate int; r record; BEGIN END $$;',
  ])
    assert.deepEqual(findings(sql), [], sql);
});

// Datums a statement declares itself stand for no declaration the text
// reader finds, matched by datum number and kind.
test('declared-by-statement datums match no declaration', () => {
  const block = (body) => ({ PLpgSQL_stmt_block: { lineno: 1, body } });
  const loopVar = { PLpgSQL_var: { refname: 'i', lineno: 1 } };
  const handler = {
    PLpgSQL_var: { refname: 'sqlstate', lineno: 1, isconst: true },
  };
  const func = (datums, body = []) => ({
    PLpgSQL_function: { datums, action: block(body) },
  });
  const loop = [{ PLpgSQL_stmt_fori: { lineno: 1, var: loopVar } }];
  assert.equal(
    plDeclarations(
      'DECLARE i int; a ALIAS FOR i; BEGIN END',
      func([loopVar], loop)
    ),
    'declaration'
  );
  assert.deepEqual(
    plDeclarations(
      'DECLARE i int; a ALIAS FOR i; BEGIN END',
      func([loopVar, loopVar], loop)
    ),
    { aliases: ['i', 'a'], records: [] }
  );
  assert.equal(
    plDeclarations(
      'DECLARE sqlstate int; a ALIAS FOR x; BEGIN END',
      func([handler])
    ),
    'declaration'
  );
  assert.equal(
    plDeclarations(
      'DECLARE i int; a ALIAS FOR i; BEGIN END',
      func([loopVar, loopVar], [...loop, ...loop])
    ),
    'declaration'
  );
  assert.equal(
    plDeclarations(
      'DECLARE i int; a ALIAS FOR i; BEGIN DECLARE i int; BEGIN END; END',
      func([{ PLpgSQL_var: { refname: 'i', lineno: 1 } }], [block([])])
    ),
    'declaration'
  );
  assert.equal(
    plDeclarations(
      'DECLARE "(unnamed row)" int; a ALIAS FOR x; BEGIN END',
      func([{ PLpgSQL_row: { refname: '(unnamed row)', lineno: 1 } }])
    ),
    'declaration'
  );
  assert.deepEqual(
    plDeclarations(
      'DECLARE sqlstate record; BEGIN END',
      func([{ PLpgSQL_rec: { refname: 'sqlstate', lineno: 1, isconst: true } }])
    ),
    { aliases: [], records: [{ name: 'sqlstate', line: 1, initializer: null }] }
  );
  assert.equal(
    plDeclarations(
      'DECLARE c CURSOR (i int) FOR SELECT 1; i int; a ALIAS FOR x; BEGIN END',
      func([
        { PLpgSQL_var: { refname: 'i', lineno: 1 } },
        {
          PLpgSQL_row: {
            refname: '(unnamed row)',
            lineno: 1,
            fields: [{ name: 'i', varno: 0 }],
          },
        },
        { PLpgSQL_var: { refname: 'c', lineno: 1, cursor_explicit_argrow: 1 } },
      ])
    ),
    'declaration'
  );
});

test('an ALIAS name is not a keyword SQL reserves anywhere', () => {
  const func = {
    PLpgSQL_function: {
      datums: [],
      action: { PLpgSQL_stmt_block: { lineno: 1 } },
    },
  };
  assert.equal(
    plDeclarations('DECLARE notnull ALIAS FOR x; BEGIN END', func),
    'declaration'
  );
  assert.deepEqual(
    plDeclarations('DECLARE escape ALIAS FOR x; BEGIN END', func),
    {
      aliases: ['escape'],
      records: [],
    }
  );
});

test('a type name with a column alias does not retype', () => {
  const message = '"v.f" is not a known variable';
  assert.equal(
    retypeAsRecord('DECLARE v x y; BEGIN v.f := 1; END', message),
    null
  );
  assert.equal(
    retypeAsRecord('DECLARE v x; BEGIN v.f := 1; END', message),
    'DECLARE v  record ; BEGIN v.f := 1; END'
  );
});

test('a number or parameter before a dollar quote leaves the quote whole', () => {
  assert.equal(codeWordCount('1$a$ x $a$; BEGIN; $a$ y $a$', 'begin'), 1);
  assert.equal(codeWordCount('$1$$ x $$ begin $$ y $$', 'begin'), 1);
  assert.equal(codeWordCount('x$a$ begin', 'begin'), 1);
});
