// DELETE conditions that compare with ANY or ALL over an array, for the
// production migration guard.
import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMigrationSql } from './production-migration-sql-classify.mjs';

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
  'CREATE FUNCTION public.rm(p int[]) RETURNS void LANGUAGE sql AS $$ DELETE FROM public.users WHERE id <> ALL (p) $$;',
  'CREATE FUNCTION public.rm(p int[]) RETURNS void LANGUAGE sql AS $$ DELETE FROM public.users WHERE id <> ALL (rm.p) $$;',
  'CREATE FUNCTION public.rm(p int[]) RETURNS void LANGUAGE sql AS $$ DELETE FROM public.users WHERE NOT (id = ANY (p)) $$;',
  'DO $$ DECLARE v int[] := public.get_e(); BEGIN DELETE FROM public.users WHERE id <> ALL (v); END $$;',
  "CREATE FUNCTION public.tr() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.users WHERE id::text <> ALL (COALESCE(TG_ARGV, '{}')); RETURN OLD; END $$;",
  "CREATE FUNCTION public.tr() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.users WHERE NOT (id::text = ANY (COALESCE(TG_ARGV, '{}'))); RETURN OLD; END $$;",
  "CREATE FUNCTION public.f(p int[]) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.users WHERE id <> ALL (g.p); END $$;\nALTER FUNCTION public.f(int[]) RENAME TO g;\nSELECT public.g('{}'::int[]);",
  'CREATE FUNCTION public.f(p int[]) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.users WHERE NOT (id = ANY (g.p)); END $$;',
  'DELETE FROM public.users u WHERE u.id <> ALL (users.ids);',
  'DELETE FROM public.users WHERE EXISTS (SELECT 1 FROM (SELECT ARRAY(SELECT u FROM public.e) AS arr) s WHERE users.id <> ALL (arr));',
  'DELETE FROM public.users USING public.holder WHERE NOT (users.id = ANY (arr));',
  'DELETE FROM public.users WHERE id <> ALL (public.from_e());',
  'DELETE FROM public.users WHERE id <> ALL ((holder).arr);',
]) {
  test(`an array a query computes, which may be empty, refuses: ${sql}`, () => {
    assert.ok(kinds(sql).includes('delete-all'), kinds(sql).join(' | '));
  });
}

for (const sql of [
  'DELETE FROM public.users WHERE id = ANY (ARRAY(SELECT o.user_id FROM public.orders o WHERE o.user_id = users.id AND o.x));',
  "DELETE FROM public.users WHERE id = ANY ('{1,2}'::int[]);",
  "DELETE FROM public.users WHERE id <> ALL ('{1,2}'::int[]);",
  'CREATE FUNCTION public.rm(p int[]) RETURNS void LANGUAGE sql AS $$ DELETE FROM public.users WHERE id = ANY (p) $$;',
  'DELETE FROM public.users WHERE id = ANY ((SELECT array_agg(u) FROM public.e));',
  "DELETE FROM public.users WHERE id = ANY (COALESCE((SELECT array_agg(u) FROM public.e), '{}'));",
  'DELETE FROM public.users WHERE NOT (id <> ALL (ARRAY(SELECT o.user_id FROM public.orders o WHERE o.user_id = users.id)));',
  'DELETE FROM public.users u WHERE u.id <> ALL (u.ids);',
  'DELETE FROM public.users WHERE id <> ALL (ARRAY[1, 2]::int[]);',
  'CREATE FUNCTION public.f(p int[]) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.users WHERE id = ANY (g.p); END $$;',
]) {
  test(`an array the tested value decides admits: ${sql}`, () => {
    assert.deepEqual(kinds(sql), []);
  });
}
