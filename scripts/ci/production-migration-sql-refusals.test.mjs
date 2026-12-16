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
