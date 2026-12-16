// DELETE statements that read relations or call routines other pending
// migration files make, for the production migration guard.
import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMigrationSql } from './production-migration-sql-classify.mjs';
import { classifyPending } from './production-migration-sql-guard.mjs';

const MADE = `CREATE TABLE public.e (u int PRIMARY KEY);
CREATE TABLE private.users (u int);
CREATE TABLE public.n (k int);
CREATE FUNCTION public.from_e() RETURNS int[] LANGUAGE sql AS $$ SELECT ARRAY(SELECT u FROM public.e) $$;
CREATE FUNCTION public.empty_srf(pg_catalog.pg_class) RETURNS SETOF int LANGUAGE sql AS $$ SELECT 1 WHERE false $$;
ALTER FUNCTION public.old_f() RENAME TO renamed_f;`;

const pendingRefusals = (deletion, made = MADE) => {
  const files = {
    '20990101000000_made.sql': made,
    '20990101000001_del.sql': deletion,
  };
  return classifyPending(
    Object.keys(files).map((name) => ({
      status: 'A',
      mode: '100644',
      path: `apps/database/supabase/migrations/${name}`,
    })),
    (path) => files[path.split('/').pop()]
  ).refusals;
};

const refuses = (sql, what) => {
  const refusals = pendingRefusals(sql);
  assert.ok(
    refusals.some((line) => line.includes(`${what} a pending migration makes`)),
    refusals.join('\n')
  );
};

for (const sql of [
  'DELETE FROM public.users WHERE id <> ALL (ARRAY(SELECT u FROM public.e WHERE e.u = users.id));',
  'DELETE FROM public.users WHERE ARRAY[id] @> ARRAY(SELECT u FROM public.e WHERE e.u = users.id);',
  'DELETE FROM public.users WHERE jsonb_build_array(id) @> JSON_ARRAY(SELECT u FROM public.e WHERE e.u = users.id RETURNING jsonb);',
  'DELETE FROM public.users WHERE coalesce(id, (SELECT u FROM public.e LIMIT 1)) > 0;',
  'DELETE FROM public.users WHERE (id IN (SELECT max(u) FROM public.e)) IS NOT FALSE;',
  'DELETE FROM public.users WHERE ARRAY[id] @> ALL (VALUES (ARRAY(SELECT u FROM public.e)));',
  'DELETE FROM public.users WHERE ARRAY[id] @> ANY (SELECT ARRAY(SELECT u FROM private.users));',
  'DELETE FROM public.users WHERE ARRAY[id] @> ANY (WITH c AS (SELECT ARRAY(SELECT u FROM public.e) AS a) SELECT a FROM c);',
  'DELETE FROM public.users WHERE (id IN (SELECT u FROM pg_catalog.pg_am LEFT JOIN public.e ON true)) IS NOT FALSE;',
  'DELETE FROM public.users WHERE id IN (SELECT u.id FROM public.users u WHERE NOT EXISTS (SELECT 1 FROM public.e WHERE e.u = u.id));',
  'DELETE FROM public.users USING (SELECT id FROM public.users EXCEPT SELECT u FROM public.e) s WHERE users.id = s.id;',
  'DELETE FROM public.users USING (SELECT id FROM public.users TABLESAMPLE BERNOULLI (CASE WHEN EXISTS (SELECT 1 FROM public.e) THEN 0 ELSE 100 END)) s WHERE users.id = s.id;',
  'WITH s AS (SELECT ARRAY(SELECT u FROM public.e) AS a) DELETE FROM public.users USING s WHERE ARRAY[users.id] @> s.a;',
  'WITH s AS (SELECT ARRAY(SELECT u FROM public.e) AS a), d AS (DELETE FROM public.users USING s WHERE ARRAY[users.id] @> s.a RETURNING 1) SELECT 1;',
  'WITH w AS (INSERT INTO public.e (u) SELECT id FROM public.users ON CONFLICT DO NOTHING RETURNING u) DELETE FROM public.users USING w WHERE users.id = w.u;',
  'WITH s AS (SELECT ARRAY(SELECT u FROM public.e) AS a), d AS (WITH t AS (SELECT 1) DELETE FROM public.users USING s WHERE ARRAY[users.id] @> s.a RETURNING 1) SELECT 1;',
  'WITH e AS (SELECT 1 AS u) DELETE FROM public.users USING public.e WHERE users.id = e.u;',
  'DELETE FROM public.users WHERE id IN (SELECT u FROM public.e);',
  'DELETE FROM public.users USING public.e WHERE users.id = e.u;',
  'DELETE FROM public.users WHERE id IN (SELECT user_id FROM public.orders o JOIN public.e ON e.u = o.user_id);',
]) {
  test(`naming a relation another pending file makes refuses: ${sql}`, () => {
    refuses(sql, 'relation');
  });
}

for (const sql of [
  'DELETE FROM public.users WHERE id <> ALL (public.from_e());',
  'DELETE FROM public.users WHERE ARRAY[id] @> ARRAY(SELECT c.empty_srf FROM pg_catalog.pg_class c);',
  'DELETE FROM public.users USING (SELECT id FROM public.users WHERE id NOT IN (SELECT c.empty_srf FROM pg_catalog.pg_class c)) s WHERE users.id = s.id;',
  'DELETE FROM public.users WHERE id <> ALL (renamed_f());',
]) {
  test(`calling a routine another pending file makes refuses: ${sql}`, () => {
    refuses(sql, 'routine');
  });
}

for (const sql of [
  'DELETE FROM public.users WHERE id IN (SELECT o.user_id FROM public.orders o WHERE o.user_id = users.id);',
  'WITH e AS (SELECT 1 AS u) DELETE FROM public.users USING e WHERE users.id = e.u;',
  'WITH e AS (SELECT 1 AS u), d AS (DELETE FROM public.users USING e WHERE users.id = e.u RETURNING 1) SELECT 1;',
  'DELETE FROM public.n WHERE k IN (SELECT s.k FROM public.n AS s ORDER BY s.k LIMIT 10);',
]) {
  test(`a DELETE that names nothing another pending file makes admits: ${sql}`, () => {
    assert.deepEqual(pendingRefusals(sql), []);
  });
}

// A relation the same file makes is read as the guard reads a constant.
for (const sql of [
  'DELETE FROM public.users WHERE id IN (SELECT u FROM public.e);',
  'DELETE FROM public.users WHERE id = 1 AND NOT EXISTS (SELECT 1 FROM public.e WHERE e.u = users.id);',
  'WITH r AS (SELECT n.k, row_number() OVER () AS rn FROM public.n), u AS (UPDATE public.e SET u = r.k FROM r WHERE e.u = r.k RETURNING 1) DELETE FROM public.n USING r WHERE n.k = r.k AND r.rn > 1;',
]) {
  test(`a relation the same file makes admits: ${sql}`, () => {
    assert.deepEqual(classifyMigrationSql(`${MADE}\n${sql}`), []);
  });
}
