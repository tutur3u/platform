import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgtap } from '@electric-sql/pglite-pgtap';

const migration = new URL(
  '../supabase/migrations/20261130050101_provision_meet_transcription_model.sql',
  import.meta.url
);

test('Meet provisions a fresh catalog and preserves the production repair on replay', async () => {
  const sql = await readFile(migration, 'utf8');
  const db = new PGlite({ extensions: { pgtap } });
  try {
    const results = await db.exec(`
      create extension pgtap;
      create schema private;
      create table private.ai_gateway_models (
        id text primary key, name text not null, provider text not null,
        description text, type text, context_window integer, max_tokens integer,
        tags text[], input_price_per_token numeric, output_price_per_token numeric,
        is_enabled boolean not null, synced_at timestamptz
      );
      create table private.ai_studio_global_settings (
        singleton boolean primary key check (singleton),
        default_models text[] not null, updated_at timestamptz not null
      );
      insert into private.ai_studio_global_settings
      values (true, array['google/gemini-2.5-flash'], '2026-11-24T00:00:00Z');
      select plan(6);

      ${sql}

      select ok((select is_enabled from private.ai_gateway_models
        where id = 'google/gemini-3.1-flash-lite'),
        'fresh database gets an enabled transcription model');
      select is((select default_models from private.ai_studio_global_settings),
        array['google/gemini-2.5-flash', 'google/gemini-3.1-flash-lite'],
        'the configured defaults retain other models and gain Flash-Lite');

      update private.ai_gateway_models
      set name = 'Operator catalog entry', description = 'Approved metadata',
          input_price_per_token = 0.00000031, output_price_per_token = 0.0000018,
          synced_at = '2026-11-29T12:00:00Z'
      where id = 'google/gemini-3.1-flash-lite';
      update private.ai_studio_global_settings
      set updated_at = '2026-11-29T12:00:00Z' where singleton;
      create temp table repaired_catalog as
        select to_jsonb(model) as snapshot from private.ai_gateway_models model;
      create temp table repaired_policy as
        select to_jsonb(policy) as snapshot from private.ai_studio_global_settings policy;

      ${sql}

      select is((select to_jsonb(model) from private.ai_gateway_models model),
        (select snapshot from repaired_catalog),
        'replay preserves an enabled catalog row including operator prices');
      select is((select to_jsonb(policy) from private.ai_studio_global_settings policy),
        (select snapshot from repaired_policy),
        'replay preserves the repaired policy timestamp and exact list');

      update private.ai_gateway_models set is_enabled = false
      where id = 'google/gemini-3.1-flash-lite';
      update private.ai_studio_global_settings set default_models = '{}' where singleton;

      ${sql}

      select is((select to_jsonb(model) from private.ai_gateway_models model),
        (select snapshot from repaired_catalog),
        're-enabling a disabled row changes only its enablement');
      select is((select default_models from private.ai_studio_global_settings),
        array[]::text[], 'an unrestricted global policy stays unrestricted');
      select * from finish();
    `);
    const lines = results.flatMap((result) =>
      result.rows.flatMap((row) => Object.values(row))
    );
    const assertions = lines.filter(
      (line) => typeof line === 'string' && /^(not )?ok \d+/u.test(line)
    );
    assert.equal(assertions.length, 6, lines.join('\n'));
    assert.ok(
      assertions.every((line) => line.startsWith('ok ')),
      lines.join('\n')
    );
  } finally {
    await db.close();
  }
});
