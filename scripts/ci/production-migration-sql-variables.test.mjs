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

// A branch of CASE, COALESCE, GREATEST or LEAST that reads a relation the
// file makes, which may be empty, decides the rows whichever branch reads
// a column.
for (const sql of [
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE CASE WHEN NOT EXISTS (SELECT 1 FROM public.e) THEN true ELSE id = 1 END;',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE COALESCE(NOT EXISTS (SELECT 1 FROM public.e), id = 1);',
  'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE GREATEST(NOT EXISTS (SELECT 1 FROM public.e), id = 1);',
]) {
  test(`a branch reading a relation the file makes refuses: ${sql}`, () => {
    assert.ok(
      kinds(sql).some((kind) => kind.startsWith('delete-all')),
      kinds(sql).join(' | ')
    );
  });
}

test('a part after a branch reads as before it', () => {
  assert.deepEqual(
    kinds(
      'CREATE TABLE public.e (u int);\nDELETE FROM public.users WHERE COALESCE(true, false) AND id = (SELECT u FROM public.e WHERE u = 1);'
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
