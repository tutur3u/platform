import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { TRANSCRIPT_READERS } from './meet-inventory-scopes.js';
import {
  BUILD_OUTPUT_IGNORES,
  scratchRepository,
} from './tracked-source-files.fixture.mjs';
import { trackedFiles } from './tracked-source-files.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const baseline = JSON.parse(
  readFileSync(
    new URL('./fixtures/meet-transcript-readers.json', import.meta.url),
    'utf8'
  )
);
const digest = (source) => createHash('sha256').update(source).digest('hex');
// Pin table access AND its downstream projection consumers, including SQL RPCs/views.
const references = (source) =>
  /\bmeet_ai_chunks\b|meetings\/transcript|\bMeetAiChunk\b|\bMeetingTranscript\b|\breadTranscriptChunk\b|\bformatTranscriptChunk\b/.test(
    source
  );
// Tracked files only: ignored build output and untracked work in a shared
// checkout must not change the reviewed surface.
const inventory = (directories, base = root) =>
  trackedFiles(base, directories, TRANSCRIPT_READERS.skipDirectories).flatMap(
    (file) => {
      if (!TRANSCRIPT_READERS.includes(file)) return [];
      const source = readFileSync(path.join(base, file), 'utf8');
      return references(source) ? [[file, digest(source)]] : [];
    }
  );
const check = (entries) =>
  assert.deepEqual(
    Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b))),
    baseline,
    'Transcript reader surface changed: review every reader and marker projection before updating this allowlist.'
  );
test('all transcript table readers and projection consumers stay reviewed', () =>
  check(inventory(TRANSCRIPT_READERS.roots)));
for (const [name, source] of Object.entries({
  export: "db.from('meet_ai_chunks').select('transcript,usage')",
  search: 'select c.transcript from public.meet_ai_chunks c',
  context: "db.from('meet_ai_chunks').select('*')",
  view: 'create view transcript_export as select usage from public.meet_ai_chunks',
  consumer: "import type { MeetAiChunk } from '@tuturuuu/internal-api';",
}))
  test(`tripwire rejects a new ${name} reader`, () => {
    assert.ok(references(source));
    assert.throws(
      () =>
        check([
          ...Object.entries(baseline),
          [`fixture/${name}.ts`, digest(source)],
        ]),
      /Transcript reader surface changed/
    );
  });
test('tripwire rejects a direct reader added inside an already reviewed file', () => {
  const entries = Object.entries(baseline);
  assert.ok(entries.length);
  entries[0][1] = digest('new direct transcript reader');
  assert.throws(() => check(entries), /Transcript reader surface changed/);
});
test('inventory reads tracked sources only, never ignored build output or untracked work', (t) => {
  const { root: scratch, git, write } = scratchRepository(t);
  const reader = "db.from('meet_ai_chunks').select('transcript')\n";
  write('.gitignore', BUILD_OUTPUT_IGNORES);
  write('apps/meet/src/reader.ts', reader);
  write('apps/meet/src/reader.test.ts', reader);
  write('scripts/export.mjs', reader);
  git('add', '.');
  write('apps/web/.open-next/server/reader.js', reader);
  write('apps/meet/.cloudflare/reader.js', reader);
  write('apps/meet/build/reader.js', reader);
  write('apps/meet/out/reader.js', reader);
  write('packages/ui/src/untracked.ts', reader);

  assert.deepEqual(inventory(TRANSCRIPT_READERS.roots, scratch), [
    ['apps/meet/src/reader.ts', digest(reader)],
    ['scripts/export.mjs', digest(reader)],
  ]);
});
