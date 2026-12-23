import { expect, test } from 'bun:test';
import { summarizeRun } from '../src/ui/lib/populate/analysis';
import { DEFAULT_SETTINGS, planBatches } from '../src/ui/lib/populate/plan';
import {
  forgetRuns, markSaved, PROVENANCE_KEY, readRuns, saveRun, syntheticTitles,
  type PopulateRunRecord, type PreferenceStore,
} from '../src/ui/lib/populate/provenance';
import { emptyWords } from '../src/ui/lib/word-memory';
import { startPopulateRun } from '../src/ui/lib/populate/runner';

function memory(): PreferenceStore {
  const values = new Map<string, string>();
  return { read: (key) => values.get(key) ?? null, write: (key, value) => void values.set(key, value) };
}

function run(): PopulateRunRecord {
  const record = {
    collectionId: 'a', industry: 'finance', batch: 0, title: 'Generated elsewhere',
    data: { confidential_field: 'Sensitive value' },
  };
  const summary = summarizeRun({
    records: [record],
    counts: {
      requested: 1, received: 1, kept: 1, invalid: 0, duplicateExisting: 0, duplicateRun: 0,
      failedBatches: 0, completedBatches: 1, plannedBatches: 1,
    },
    planned: [{ industry: 'finance', count: 1 }],
    fields: { a: [{ key: 'confidential_field', label: 'Private label', type: 'choice', options: ['Sensitive value'] }] },
    costUsd: null, unpriced: true, durationMs: 100,
  });
  const settings = { ...DEFAULT_SETTINGS, focus: 'Private instructions' };
  return {
    id: 'first', startedAt: 1, finishedAt: 101, provider: 'Provider A', model: 'Fixture',
    scope: 'dataset', collectionIds: ['a'], reason: 'complete', settings, summary, records: [record],
  };
}

test('history retains aggregate results and saved ids without record content, schema or direction', () => {
  const store = memory();
  const original = run();
  saveRun(original, store);
  markSaved(original.id, [{ index: 0, id: 'saved' }], store);
  const persisted = store.read(PROVENANCE_KEY)!;
  for (const text of ['Generated elsewhere', 'confidential_field', 'Sensitive value', 'Private label', 'Private instructions']) {
    expect(persisted).not.toContain(text);
  }
  expect(readRuns(store)[0]).toMatchObject({
    provider: 'Provider A', model: 'Fixture', summary: { counts: { kept: 1 }, fieldFill: [], choiceCoverage: [] },
    records: [{ id: 'saved', collectionId: 'a', batch: 0, industry: 'finance' }],
  });
  expect(original.summary.fieldFill[0]!.label).toBe('Private label');
  expect(syntheticTitles(['a'], store)).toEqual(['Generated elsewhere']);
  forgetRuns(store);
  expect(syntheticTitles(['a'], store)).toEqual([]);
  expect(readRuns(store)).toEqual([]);
});

test('titles of generated samples go when a record is deleted for good, and the history stays', () => {
  const store = memory();
  saveRun(run(), store);
  emptyWords();
  expect(syntheticTitles(['a'], store)).toEqual([]);
  expect(readRuns(store)).toHaveLength(1);
});

test('legacy history never seeds a new session and is sanitized on the next write', () => {
  const store = memory();
  store.write(PROVENANCE_KEY, JSON.stringify([run()]));
  expect(syntheticTitles(['a'], store)).toEqual([]);
  expect(readRuns(store)[0]!.records[0]).not.toHaveProperty('title');
  markSaved('first', [{ index: 0, id: 'saved' }], store);
  expect(store.read(PROVENANCE_KEY)).not.toContain('Generated elsewhere');
  expect(store.read(PROVENANCE_KEY)).not.toContain('Private label');
});

test('switching providers checks earlier samples locally and reuses only current batch titles in prompts', async () => {
  const store = memory();
  saveRun(run(), store);
  const settings = { ...DEFAULT_SETTINGS, batches: 2, batchSize: 3 };
  const prompts: string[] = [];
  const result = await startPopulateRun({
    settings, batches: planBatches(settings, ['a'], 'en', 1),
    deps: {
      fields: () => [{ key: 'title', label: 'Title', type: 'text' }],
      existingTitles: async (id) => ['Local record', ...syntheticTitles([id], store)],
      generate: async ({ instruction }) => {
        prompts.push(instruction);
        const titles = prompts.length === 1 ? ['Generated elsewhere', 'Local record', 'Provider B sample'] : ['Another example'];
        return { items: titles.map((title) => ({ title })), skipped: 0 };
      },
      now: () => 1, wait: async () => {}, onUpdate: () => {},
    },
  }).done;
  expect(result.counts.duplicateExisting).toBe(2);
  expect(prompts).toHaveLength(2);
  expect(prompts.join('\n')).not.toContain('Generated elsewhere');
  expect(prompts.join('\n')).not.toContain('Local record');
  expect(prompts[1]).toContain('Provider B sample');
});
