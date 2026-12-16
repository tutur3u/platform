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
    '20990101000000_e.sql': 'CREATE TABLE public.e (u int);',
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

test('a relation no pending migration makes admits', () => {
  assert.deepEqual(
    pendingRefusals(
      'DELETE FROM public.users WHERE ARRAY[id] @> ARRAY(SELECT o.user_id FROM public.orders o WHERE o.user_id = users.id);'
    ),
    []
  );
});
