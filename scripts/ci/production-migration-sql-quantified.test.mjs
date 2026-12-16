// DELETE conditions that compare with ANY or ALL over an array, for the
// production migration guard.
import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMigrationSql } from './production-migration-sql-classify.mjs';
import { classifyPending } from './production-migration-sql-guard.mjs';

const kinds = (sql) => classifyMigrationSql(sql).map((finding) => finding.kind);

for (const sql of [
  'DELETE FROM public.users WHERE id <> ALL (ARRAY(SELECT 1 WHERE false));',
  'DELETE FROM public.users WHERE NOT (id = ANY (ARRAY(SELECT 1 WHERE false)));',
  "DELETE FROM public.users WHERE id <> ALL (COALESCE((SELECT array_agg(1) WHERE false), '{}'));",
  "DELETE FROM public.users WHERE NOT (id = ANY (COALESCE((SELECT array_agg(1) WHERE false), '{}')));",
  'DELETE FROM public.users WHERE (id = ANY (ARRAY(SELECT 1 WHERE false))) IS NOT TRUE;',
  "DELETE FROM public.users WHERE (id <> ALL (COALESCE((SELECT array_agg(1) WHERE false), '{}'))) = true;",
  'DELETE FROM public.users WHERE id::text <> ALL (ARRAY[JSON_ARRAY(SELECT 1 WHERE false)::text]);',
  "DO $$ BEGIN EXECUTE 'DELETE FROM public.users WHERE id <> ALL ($1)' USING ARRAY(SELECT 1 WHERE false); END $$;",
]) {
  test(`an array a query computes, which may be empty, refuses: ${sql}`, () => {
    assert.ok(kinds(sql).includes('delete-all'), kinds(sql).join(' | '));
  });
}

for (const sql of [
  'DELETE FROM public.users WHERE id = ANY (ARRAY(SELECT o.user_id FROM public.orders o WHERE o.user_id = users.id AND o.x));',
  "DELETE FROM public.users WHERE id = ANY ('{1,2}'::int[]);",
  "DELETE FROM public.users WHERE id <> ALL ('{1,2}'::int[]);",
  'DELETE FROM public.users WHERE id = ANY ((SELECT array_agg(u) FROM public.e));',
  "DELETE FROM public.users WHERE id = ANY (COALESCE((SELECT array_agg(u) FROM public.e), '{}'));",
  'DELETE FROM public.users WHERE NOT (id <> ALL (ARRAY(SELECT o.user_id FROM public.orders o WHERE o.user_id = users.id)));',
]) {
  test(`an array the tested value decides admits: ${sql}`, () => {
    assert.deepEqual(kinds(sql), []);
  });
}

const pendingRefusals = (deletion) => {
  const files = {
    '20990101000000_e.sql':
      'CREATE TABLE public.e (u int);\nCREATE TABLE private.users (u int);',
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

for (const sql of [
  'DELETE FROM public.users WHERE id <> ALL (ARRAY(SELECT u FROM public.e WHERE e.u = users.id));',
  'DELETE FROM public.users WHERE ARRAY[id] @> ARRAY(SELECT u FROM public.e WHERE e.u = users.id);',
  'DELETE FROM public.users WHERE jsonb_build_array(id) @> JSON_ARRAY(SELECT u FROM public.e WHERE e.u = users.id RETURNING jsonb);',
  'DELETE FROM public.users WHERE coalesce(id, (SELECT u FROM public.e LIMIT 1)) > 0;',
  'DELETE FROM public.users WHERE ARRAY[id] @> ANY (SELECT ARRAY(SELECT u FROM public.e));',
  'DELETE FROM public.users WHERE jsonb_build_array(id) @> ANY (ARRAY(SELECT JSON_ARRAY(SELECT u FROM public.e RETURNING jsonb)));',
  'DELETE FROM public.users WHERE (id IN (SELECT max(u) FROM public.e)) IS NOT FALSE;',
  'DELETE FROM public.users WHERE ARRAY[id] @> ALL (VALUES (ARRAY(SELECT u FROM public.e)));',
  'DELETE FROM public.users WHERE ARRAY[id] @> ANY (SELECT ARRAY(SELECT u FROM private.users));',
  'DELETE FROM public.users WHERE ARRAY[id] @> ANY (SELECT a FROM (SELECT ARRAY(SELECT u FROM public.e) AS a) s);',
  'DELETE FROM public.users WHERE ARRAY[id] @> ANY (WITH c AS (SELECT ARRAY(SELECT u FROM public.e) AS a) SELECT a FROM c);',
  'DELETE FROM public.users WHERE (id IN (SELECT m FROM (SELECT max(u) AS m FROM public.e) s)) IS NOT FALSE;',
  'DELETE FROM public.users WHERE (id IN (SELECT 1 UNION SELECT m FROM (SELECT max(u) AS m FROM public.e) s)) IS NOT FALSE;',
  'DELETE FROM public.users WHERE (id IN (SELECT u FROM pg_catalog.pg_am LEFT JOIN public.e ON true)) IS NOT FALSE;',
  'DELETE FROM public.users WHERE jsonb_build_array(id) @> ANY (SELECT a FROM unnest(ARRAY[JSON_ARRAY(SELECT u FROM public.e RETURNING jsonb)]) AS t(a));',
  'DELETE FROM public.users USING (SELECT ARRAY(SELECT u FROM public.e) AS a) s WHERE ARRAY[users.id] @> s.a;',
  'DELETE FROM public.users USING (SELECT max(u) AS m FROM public.e) s WHERE (users.id = s.m) IS NOT FALSE;',
  'WITH s AS (SELECT ARRAY(SELECT u FROM public.e) AS a) DELETE FROM public.users USING s WHERE ARRAY[users.id] @> s.a;',
  'DELETE FROM public.users USING (SELECT 1 AS m UNION SELECT max(u) FROM public.e) s WHERE (users.id = s.m) IS NOT FALSE;',
  'DELETE FROM public.users USING (SELECT max(u) AS m FROM public.e UNION SELECT 1) s WHERE (users.id = s.m) IS NOT FALSE;',
  'DELETE FROM public.users WHERE (id IS NOT NULL) = (NOT EXISTS (SELECT 1 FROM public.e));',
  'DELETE FROM public.users WHERE (id IS NOT NULL) = ANY (SELECT NOT EXISTS (SELECT 1 FROM public.e));',
]) {
  test(`an operand over a relation a pending migration makes refuses: ${sql}`, () => {
    const refusals = pendingRefusals(sql);
    assert.ok(
      refusals.some((line) =>
        line.includes('relation a pending migration makes')
      ),
      refusals.join('\n')
    );
  });
}

// Where the condition holds only when the query returns rows, rows of
// relations it filters can only narrow the DELETE.
for (const sql of [
  'DELETE FROM public.users WHERE ARRAY[id] @> ARRAY(SELECT o.user_id FROM public.orders o WHERE o.user_id = users.id);',
  'DELETE FROM public.users WHERE id IN (SELECT u FROM public.e);',
  'DELETE FROM public.users USING public.e WHERE users.id = e.u;',
  'DELETE FROM public.users WHERE id IN (SELECT user_id FROM public.orders o JOIN public.e ON e.u = o.user_id);',
]) {
  test(`a relation that cannot widen the DELETE admits: ${sql}`, () => {
    assert.deepEqual(pendingRefusals(sql), []);
  });
}

test('a query over the table a DELETE deletes from, named alike, admits', () => {
  assert.deepEqual(
    kinds(
      'CREATE TABLE public.n (k int);\nDELETE FROM public.n WHERE k IN (SELECT s.k FROM public.n AS s ORDER BY s.k LIMIT 10);'
    ),
    []
  );
});

test('a CTE named as the table a DELETE deletes from refuses', () => {
  const sql =
    'WITH users AS (SELECT 1 AS u WHERE false) DELETE FROM users WHERE ARRAY[id] @> ANY (SELECT ARRAY(SELECT u FROM users));';
  assert.ok(
    kinds(sql).some((kind) => kind.includes('relation a pending migration')),
    kinds(sql).join(' | ')
  );
});

test('a CTE an UPDATE in the same statement reads admits', () => {
  assert.deepEqual(
    kinds(
      'WITH r AS (SELECT n.id, row_number() OVER () AS rn FROM public.n), u AS (UPDATE public.m SET k = r.id FROM r WHERE m.k = r.id RETURNING 1) DELETE FROM public.n USING r WHERE n.id = r.id AND r.rn > 1;'
    ),
    []
  );
});
