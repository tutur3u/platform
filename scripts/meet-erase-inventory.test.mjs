import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ERASE_INVENTORY,
  GENERATED_TYPES as GENERATED_TYPE_FILES,
} from './meet-inventory-scopes.js';
import {
  BUILD_OUTPUT_IGNORES,
  scratchRepository,
} from './tracked-source-files.fixture.mjs';
import { trackedFiles } from './tracked-source-files.mjs';
import { measureMeetUsage } from '../packages/ai/src/meetings/usage.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const baseline = JSON.parse(
  readFileSync(
    new URL('./fixtures/meet-erase-inventory.json', import.meta.url),
    'utf8'
  )
);
const digest = (source) => createHash('sha256').update(source).digest('hex');
const read = (file, base = root) => readFileSync(path.join(base, file), 'utf8');

const auditReference = (source) =>
  /\b(?:record_version|audit_logs|get_ws_id)\b/i.test(source);

const GENERATED_TYPES = new Set(GENERATED_TYPE_FILES);
const inventoried = ERASE_INVENTORY.includes;

// Tracked files only: ignored build output and untracked work in a shared
// checkout must not change the reviewed surface.
const inventory = (directories, base = root) =>
  trackedFiles(base, directories, ERASE_INVENTORY.skipDirectories).flatMap(
    (file) => {
      if (!inventoried(file)) return [];
      const source = read(file, base);
      return auditReference(source) ? [[file, digest(source)]] : [];
    }
  );

function assertAuditInventory(entries) {
  assert.deepEqual(
    Object.fromEntries(entries.toSorted(([a], [b]) => a.localeCompare(b))),
    baseline.auditReferences,
    'Audit surface changed: review route/RPC/view reachability for workspace_documents history and its S-DH fence before updating this inventory. Do not blindly regenerate.'
  );
}

test('AT-9(h) excludes exactly the generated database types file', () => {
  assert.deepEqual([...GENERATED_TYPES], ['packages/types/src/supabase.ts']);
  assert.ok(auditReference(read('packages/types/src/supabase.ts')));
  assert.equal(inventoried('packages/types/src/supabase.ts'), false);
  for (const file of [
    'packages/types/src/supabase-extra.ts',
    'packages/types/src/index.ts',
    'packages/utils/src/supabase.ts',
    'apps/web/src/lib/audit/history.ts',
    'apps/database/supabase/migrations/20990101000000_audit_reader.sql',
  ])
    assert.equal(inventoried(file), true, file);
});

test('AT-9(h): audit references in web, packages and every migration stay reviewed', () => {
  assertAuditInventory(inventory(ERASE_INVENTORY.roots));
});

for (const [name, source] of Object.entries({
  route:
    "sb.schema('audit').from('record_version').select('record').eq('table_name', 'workspace_documents')",
  rpc: `create function public.document_history() returns setof jsonb as $$ select record from audit.record_version where table_oid = 'public.workspace_documents'::regclass $$ language sql;`,
  view: 'create view public.document_history as select old_record from "audit"."record_version";',
  indirect: 'select record from public.audit_logs;',
  resolver:
    'create or replace function audit.get_ws_id() returns uuid as $$ select null::uuid $$ language sql;',
})) {
  test(`inventory rejects a new ${name} document-history reader`, () => {
    assert.ok(auditReference(source));
    const entries = Object.entries(baseline.auditReferences);
    assert.throws(
      () =>
        assertAuditInventory([
          ...entries,
          [`fixture/${name}.sql`, digest(source)],
        ]),
      /Audit surface changed/
    );
  });
}

test('inventory rejects a document reader added to an already reviewed migration', () => {
  const entries = Object.entries(baseline.auditReferences);
  assert.ok(entries.length > 0);
  entries[0][1] = digest(
    `${read(entries[0][0])}\nselect record from audit.record_version;`
  );
  assert.throws(() => assertAuditInventory(entries), /Audit surface changed/);
});

test('U3: public document page cache posture stays pinned for the S-X adapter', () => {
  const source = read(baseline.publicDocumentPage.path);
  assert.equal(
    digest(source),
    baseline.publicDocumentPage.sha256,
    'Public document page changed: review caching/invalidation and stale-generation suppression with the S-X adapter. This source pin is not a runtime cache receipt.'
  );
  assert.match(source, /\.from\('workspace_documents'\)/);
  assert.match(source, /\.eq\('is_public', true\)/);
  assert.doesNotMatch(
    source,
    /['"]use cache|\b(?:connection|unstable_cache|revalidatePath|revalidateTag)\s*\(|export\s+const\s+(?:dynamic|revalidate)\b/
  );
});

const billingKeys = [
  'audioTokens',
  'available',
  'currency',
  'inputTokens',
  'model',
  'outputTokens',
  'pricing',
  'pricingDate',
];
const assertUsageKeys = (usage, model) => {
  assert.equal(typeof usage.available, 'boolean');
  assert.deepEqual(
    Object.keys(usage).sort(),
    usage.available
      ? billingKeys.filter((key) => !model || key !== 'pricingDate')
      : ['available', 'model'],
    'Classify every new usage key as billing or content in a reviewed erase change.'
  );
  assert.equal(usage.model, model?.name ?? 'gemini-3.5-flash-lite');
  if (usage.available) {
    assert.equal(usage.currency, 'USD');
    assert.equal(usage.pricingDate, model ? undefined : '2026-11-29');
    assert.deepEqual(
      usage.pricing,
      model
        ? {
            audio: model.pricing.audio,
            output: model.pricing.output,
            text: model.pricing.text,
          }
        : { audio: 0.3, output: 2.5, text: 0.3 }
    );
    assert.ok(Number.isFinite(usage.inputTokens));
    assert.ok(Number.isFinite(usage.outputTokens));
    assert.ok(usage.audioTokens === null || Number.isFinite(usage.audioTokens));
  }
};

test('billing usage return shapes have only the explicitly classified billing keys', () => {
  const notesModel = {
    name: 'fixture-notes-model',
    pricing: { audio: 1, output: 3, text: 2 },
  };
  const catalogModel = {
    name: 'catalog-model',
    pricing: { audio: 1, output: 2, text: 3 },
  };
  const selectedModel = {
    name: 'configured-gemini',
    pricing: { audio: 0.5, output: 4, text: 0.5, transcript: 'fixture canary' },
  };
  for (const metadata of [
    null,
    {},
    { promptTokenCount: -1, candidatesTokenCount: 1 },
    { promptTokenCount: 0, candidatesTokenCount: 0 },
    { promptTokenCount: 10, candidatesTokenCount: 2, thoughtsTokenCount: 3 },
    {
      promptTokenCount: 10,
      candidatesTokenCount: 2,
      promptTokensDetails: [
        { modality: 'AUDIO', tokenCount: 7 },
        { modality: 'TEXT', tokenCount: 3 },
      ],
    },
    {
      promptTokenCount: 10,
      candidatesTokenCount: 2,
      promptTokensDetails: [null],
    },
    {
      promptTokenCount: 10,
      candidatesTokenCount: 2,
      promptTokensDetails: [
        { modality: 'TEXT', tokenCount: 10, transcript: 'fixture canary' },
      ],
      notes: 'fixture canary',
    },
  ]) {
    for (const kind of ['audio', 'text']) {
      for (const model of [
        undefined,
        notesModel,
        catalogModel,
        selectedModel,
      ]) {
        const measured = measureMeetUsage(metadata, kind, model);
        assert.deepEqual(Object.keys(measured).sort(), ['costUsd', 'usage']);
        assert.ok(
          measured.costUsd === null || Number.isFinite(measured.costUsd)
        );
        assertUsageKeys(measured.usage, model);
      }
    }
  }
  // Pin the producer too: a new unexercised return branch must receive classification.
  assert.equal(
    digest(read('packages/ai/src/meetings/usage.ts')),
    baseline.usageProducerSha256,
    'Usage producer changed: review all branches and update the billing/content classification tests.'
  );
});

test('usage allowlist refuses unknown top-level and nested keys', () => {
  const { usage } = measureMeetUsage(
    { promptTokenCount: 1, candidatesTokenCount: 1 },
    'text'
  );
  assert.throws(
    () => assertUsageKeys({ ...usage, transcript: 'fixture canary' }),
    /Classify every new usage key/
  );
  assert.throws(() =>
    assertUsageKeys({
      ...usage,
      pricing: { ...usage.pricing, speaker: 'fixture' },
    })
  );
  assert.throws(() =>
    assertUsageKeys({ ...usage, inputTokens: 'fixture canary' })
  );
  assert.throws(
    () => assertUsageKeys({ model: 'fixture', available: false, extra: true }),
    /Classify every new usage key/
  );
});

test('inventory reads tracked sources only, never ignored build output or untracked work', (t) => {
  const { root: scratch, git, write } = scratchRepository(t);
  const reader = 'select get_ws_id(), * from audit_logs;\n';
  write('.gitignore', BUILD_OUTPUT_IGNORES);
  write('apps/web/src/history.ts', reader);
  write('apps/web/src/history.test.ts', reader);
  write('apps/database/supabase/migrations/20990101000000_reader.sql', reader);
  git('add', '.');
  write('apps/web/.open-next/server/history.js', reader);
  write('apps/web/.vinext/history.js', reader);
  write('apps/web/.next/server/history.js', reader);
  write('packages/ui/dist/history.js', reader);
  write('packages/ui/src/untracked.ts', reader);

  assert.deepEqual(inventory(ERASE_INVENTORY.roots, scratch), [
    [
      'apps/database/supabase/migrations/20990101000000_reader.sql',
      digest(reader),
    ],
    ['apps/web/src/history.ts', digest(reader)],
  ]);
});
