// DELETE conditions that read routine parameters and variables, which
// count as no column of the table, for the production migration guard.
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
