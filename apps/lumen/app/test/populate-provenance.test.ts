import { describe, expect, test } from 'bun:test';
import { summarizeRun } from '../src/ui/lib/populate/analysis';
import { DEFAULT_SETTINGS } from '../src/ui/lib/populate/plan';
import {
  forgetRuns,
  markSaved,
  populateModels,
  populateStore,
  PROVENANCE_KEY,
  PROVENANCE_LIMITS,
  provenanceFor,
  readRuns,
  readSettings,
  rememberPopulateModel,
  saveRun,
  SETTINGS_KEY,
  syntheticTitles,
  writeSettings,
  type PopulateRunRecord,
  type PreferenceStore,
} from '../src/ui/lib/populate/provenance';

function memory(): PreferenceStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return { values, read: (key) => values.get(key) ?? null, write: (key, value) => void values.set(key, value) };
}

const summary = summarizeRun({
  records: [],
  counts: { requested: 2, received: 2, kept: 2, invalid: 0, duplicateExisting: 0, duplicateRun: 0, failedBatches: 0, completedBatches: 1, plannedBatches: 1 },
  planned: [{ industry: 'finance', count: 2 }],
  fields: {},
  costUsd: 0.01,
  unpriced: false,
  durationMs: 1_000,
});

const runRecord = (id: string, collectionId = 'a'): PopulateRunRecord => ({
  id,
  startedAt: 1,
  finishedAt: 2,
  provider: 'OpenAI',
  model: 'gpt-test',
  scope: 'dataset',
  collectionIds: [collectionId],
  reason: 'complete',
  settings: { ...DEFAULT_SETTINGS, focus: 'secret direction' } as PopulateRunRecord['settings'],
  summary,
  records: [
    { collectionId, industry: 'finance', batch: 0, title: `${id} first` },
    { id: `${id}-saved`, collectionId, industry: 'finance', batch: 0, title: `${id} second` },
  ],
});

describe('populate provenance ledger', () => {
  test('a saved record can be traced to its run, provider, model and industry', () => {
    const store = memory();
    saveRun(runRecord('r1'), store);
    expect(provenanceFor('r1-saved', store)).toMatchObject({ synthetic: true, runId: 'r1', provider: 'OpenAI', model: 'gpt-test', industry: 'finance', batch: 0 });
    expect(provenanceFor('unknown', store)).toBeNull();
  });

  test('records saved after review get their ids', () => {
    const store = memory();
    saveRun(runRecord('r1'), store);
    markSaved('r1', [{ index: 0, id: 'late-id' }], store);
    expect(provenanceFor('late-id', store)?.runId).toBe('r1');
  });

  test('the free-text direction is not stored with a run or in saved settings', () => {
    const store = memory();
    saveRun(runRecord('r1'), store);
    expect(store.values.get(PROVENANCE_KEY)).not.toContain('secret direction');
    writeSettings({ ...DEFAULT_SETTINGS, focus: 'private plan', diversity: 'wide' }, store);
    expect(store.values.get(SETTINGS_KEY)).not.toContain('private plan');
    expect(readSettings(store)).toMatchObject({ diversity: 'wide', focus: '' });
  });

  test('auto-save only applies to the submitted run, including when the form stays open', () => {
    const store = memory();
    const submitted = { ...DEFAULT_SETTINGS, saveMode: 'auto' as const, focus: 'In this dialog', batches: 4 };
    const nextForm = writeSettings(submitted, store);
    expect(submitted.saveMode).toBe('auto');
    expect(nextForm).toMatchObject({ saveMode: 'review', focus: 'In this dialog', batches: 4 });
    expect(JSON.parse(store.read(SETTINGS_KEY)!)).not.toHaveProperty('saveMode');
    expect(readSettings(store)).toMatchObject({ saveMode: 'review', focus: '', batches: 4 });
    store.write(SETTINGS_KEY, JSON.stringify(submitted));
    expect(readSettings(store)).toMatchObject({ saveMode: 'review', focus: '', batches: 4 });
    saveRun({ ...runRecord('auto'), settings: submitted }, store);
    expect(readRuns(store)[0]!.settings.saveMode).toBe('auto');
  });

  test('folder switches isolate runs, title checks, settings and model choices from legacy browser values', async () => {
    const origin = memory();
    origin.write(SETTINGS_KEY, JSON.stringify({ batches: 9, saveMode: 'auto', custom: ['Legacy'] }));
    origin.write(PROVENANCE_KEY, JSON.stringify([runRecord('legacy')]));
    origin.write('lumen.provider', 'legacy');
    origin.write('lumen.models.fixture', JSON.stringify(['legacy-model']));
    const legacy = new Map(origin.values);
    const first = await populateStore('/fixtures/private-one', origin);
    expect(readRuns(first)).toEqual([]);
    expect(readSettings(first)).toEqual(DEFAULT_SETTINGS);
    expect(populateModels('fixture', first)).toEqual([]);
    expect(first.read('lumen.populate.provider')).toBeNull();
    writeSettings({ ...DEFAULT_SETTINGS, custom: ['Only one'] }, first);
    rememberPopulateModel('fixture', 'first-model', first);
    saveRun(runRecord('first'), first);

    const second = await populateStore('/fixtures/private-two', origin);
    expect(readRuns(second)).toEqual([]);
    expect(readSettings(second)).toEqual(DEFAULT_SETTINGS);
    expect(syntheticTitles(['a'], second)).toEqual([]);
    expect(provenanceFor('first-saved', second)).toBeNull();
    expect(populateModels('fixture', second)).toEqual([]);
    expect(second.read('lumen.populate.provider')).toBeNull();
    saveRun(runRecord('second'), second);
    markSaved('first', [{ index: 0, id: 'wrong-folder' }], second);
    forgetRuns(second);

    const reopened = await populateStore('/fixtures/private-one', origin);
    expect(readRuns(reopened).map((run) => run.id)).toEqual(['first']);
    expect(provenanceFor('wrong-folder', reopened)).toBeNull();
    expect(readSettings(reopened).custom).toEqual(['Only one']);
    expect(syntheticTitles(['a'], reopened)).toEqual(['first first', 'first second']);
    expect(populateModels('fixture', reopened)).toEqual(['first-model']);
    expect(reopened.read('lumen.populate.provider')).toBe('fixture');
    for (const [key, value] of legacy) expect(origin.read(key)).toBe(value);
    for (const key of origin.values.keys()) {
      if (!legacy.has(key)) expect(key).toMatch(/^lumen[.]populate[.][a-z.]+[.][0-9a-f]{64}$/);
    }
    const freshSession = await populateStore('/fixtures/private-one', { read: origin.read, write: origin.write });
    expect(readRuns(freshSession)[0]!.id).toBe('first');
    expect(syntheticTitles(['a'], freshSession)).toEqual([]);
  });

  test('without a folder identity no browser settings or history are read or written', async () => {
    const origin = memory();
    const first = await populateStore(undefined, origin);
    saveRun(runRecord('temporary'), first);
    writeSettings({ ...DEFAULT_SETTINGS, batches: 8 }, first);
    expect(readRuns(first)).toHaveLength(1);
    const second = await populateStore('', origin);
    expect(readRuns(second)).toEqual([]);
    expect(readSettings(second)).toEqual(DEFAULT_SETTINGS);
    expect(origin.values.size).toBe(0);
  });

  test('the ledger is bounded, newest first, and replaces a run with the same id', () => {
    const store = memory();
    for (let index = 0; index < PROVENANCE_LIMITS.runs + 5; index += 1) saveRun(runRecord(`r${index}`), store);
    saveRun(runRecord('r24'), store);
    const runs = readRuns(store);
    expect(runs).toHaveLength(PROVENANCE_LIMITS.runs);
    expect(runs[0]!.id).toBe('r24');
    expect(runs.filter((run) => run.id === 'r24')).toHaveLength(1);
  });

  test('synthetic titles are limited to the chosen datasets, oldest first', () => {
    const store = memory();
    saveRun(runRecord('old', 'a'), store);
    saveRun(runRecord('other', 'b'), store);
    saveRun(runRecord('new', 'a'), store);
    expect(syntheticTitles(['a'], store)).toEqual(['old first', 'old second', 'new first', 'new second']);
  });

  test('damaged storage reads as empty, and settings fall back to defaults', () => {
    const store = memory();
    store.write(PROVENANCE_KEY, '{not json');
    store.write(SETTINGS_KEY, '[1,2]');
    expect(readRuns(store)).toEqual([]);
    expect(readSettings(store).batchSize).toBe(DEFAULT_SETTINGS.batchSize);
  });
});
