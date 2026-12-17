// DELETE conditions that read routine parameters and variables, which
// count as no column of the table, or branch, for the production migration
// guard.
import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMigrationSql } from './production-migration-sql-classify.mjs';

const kinds = (sql) => classifyMigrationSql(sql).map((finding) => finding.kind);

for (const sql of [
  'DO $$ BEGIN DELETE FROM public.users WHERE NOT found; END $$;',
  'DO $$\n#variable_conflict use_variable\nDECLARE id int := 1;\nBEGIN DELETE FROM public.users WHERE id = 1; END $$;',
  'CREATE FUNCTION public.rm(v int) RETURNS void LANGUAGE sql AS $$ DELETE FROM public.users WHERE v = 1; $$;',
  "CREATE FUNCTION public.tr() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.users WHERE TG_OP = 'INSERT'; RETURN NEW; END $$;",
]) {
  test(`a condition reading only parameters and variables refuses: ${sql}`, () => {
    assert.ok(kinds(sql).includes('delete-all'), kinds(sql).join(' | '));
  });
}

for (const sql of [
  'CREATE FUNCTION public.rm(v int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.users WHERE id = v; END $$;',
  'CREATE FUNCTION public.rm(v int) RETURNS void LANGUAGE sql AS $$ DELETE FROM public.users WHERE users.id = v; $$;',
]) {
  test(`a condition comparing a column with a parameter admits: ${sql}`, () => {
    assert.deepEqual(kinds(sql), []);
  });
}

// An operand of an expression, or a value of a query, that reads a relation
// the file makes, which may be empty, decides the rows whichever operand
// reads a column; so does a routine the file makes that a field selection
// calls.
for (const sql of [
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE CASE WHEN NOT EXISTS (SELECT 1 FROM public.e) THEN true ELSE id = 1 END;',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE COALESCE(NOT EXISTS (SELECT 1 FROM public.e), id = 1);',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE GREATEST(NOT EXISTS (SELECT 1 FROM public.e), id = 1);',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE true IN (NOT EXISTS (SELECT 1 FROM public.e), id = 1);',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE (id = 1) = (id = 2 AND NOT EXISTS (SELECT 1 FROM public.e));',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE (NOT EXISTS (SELECT 1 FROM public.e)) >= (id IS NULL);',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE NULLIF(NOT EXISTS (SELECT 1 FROM public.e), id IS NULL);',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE ARRAY[id] @> ARRAY(SELECT u FROM public.e);',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE id IS DISTINCT FROM (SELECT u FROM public.e LIMIT 1);',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE ARRAY[id] @> ALL (VALUES (ARRAY(SELECT u FROM public.e)));',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE (id IS NOT NULL) = ALL (ARRAY(VALUES (NOT EXISTS (SELECT 1 FROM public.e))));',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE ARRAY[id] @> ANY (SELECT ARRAY(SELECT u FROM public.e));',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE (id IS NOT NULL) IN (SELECT NOT EXISTS (SELECT 1 FROM public.e));',
  'CREATE TABLE public.e (u int);\nCREATE FUNCTION public.from_e(public.users) RETURNS int[] LANGUAGE sql AS $$ SELECT ARRAY(SELECT u FROM public.e) $$;\nDELETE FROM public.users WHERE id <> ALL (users.from_e);',
  'CREATE TABLE public.e (u int);\nCREATE FUNCTION public.wipe(public.users) RETURNS boolean LANGUAGE sql AS $$ SELECT NOT EXISTS (SELECT 1 FROM public.e) $$;\nDELETE FROM public.users WHERE users.wipe;',
]) {
  test(`an operand reading a relation the file makes refuses: ${sql}`, () => {
    assert.ok(
      kinds(sql).some((kind) => kind.startsWith('delete-all')),
      kinds(sql).join(' | ')
    );
  });
}

test('a condition after an expression reads AND as before it', () => {
  assert.deepEqual(
    kinds(
      'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE id > 0 OR (id = 1 AND NOT EXISTS (SELECT 1 FROM public.e));'
    ),
    []
  );
});

test('a branch reading only columns and constants admits', () => {
  assert.deepEqual(
    kinds(
      "DELETE FROM public.users WHERE COALESCE(is_deleted, false) AND CASE WHEN status = 'x' THEN true ELSE id = 1 END;"
    ),
    []
  );
});
