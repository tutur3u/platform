// DELETE conditions decided by a negated or wrapped part, and functions that
// run SQL text or remove stored data, for the production migration guard.
import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMigrationSql } from './production-migration-sql-classify.mjs';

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
]) {
  test(`refuses: ${sql.slice(0, 70)}`, () => {
    assert.ok(kinds(sql).includes(kind), kinds(sql).join(' | '));
  });
}
