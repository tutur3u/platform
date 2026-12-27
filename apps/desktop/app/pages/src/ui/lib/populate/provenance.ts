/**
 * The local record of Smart Populate runs: which provider and model made each synthetic
 * record, from which industry and batch, and what the run found. SQLite owns the
 * synthetic flag. Clearing this browser's history only removes the run details.
 */
import { readPreference, writePreference } from '../../preferences';
import { holdsWords } from '../word-memory';
import type { ResearchSummary } from './analysis';
import { normalizeSettings, type PopulateSettings } from './plan';
import type { StopReason } from './runner';

export const PROVENANCE_KEY = 'lumen.populate.runs';
export const PROVENANCE_LIMITS = { runs: 20, records: 200, titles: 400 } as const;

export interface ProvenanceRecord {
  id?: string;
  collectionId: string;
  industry: string;
  batch: number;
  /** Generated sample text used for local duplicate checks during this session only. */
  title?: string;
}

export interface PopulateRunRecord {
  id: string;
  startedAt: number;
  finishedAt: number;
  provider: string;
  model: string;
  scope: 'dataset' | 'all';
  collectionIds: string[];
  reason: StopReason;
  settings: Omit<PopulateSettings, 'focus'>;
  summary: ResearchSummary;
  records: ProvenanceRecord[];
}

export interface PreferenceStore {
  read: (key: string) => string | null;
  write: (key: string, value: string) => void;
}

const browserStore: PreferenceStore = { read: readPreference, write: writePreference };
const folders = new WeakMap<PreferenceStore, Map<string, PreferenceStore>>();

/** The browser origin can serve different data folders. Never adopt unscoped preferences. */
export async function populateStore(dataDir: string | undefined, base = browserStore): Promise<PreferenceStore> {
  let digest: ArrayBuffer | undefined;
  if (dataDir) {
    try {
      digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(dataDir));
    } catch {
      // An unavailable digest must not cause a fallback to origin-wide storage.
    }
  }
  if (!digest) {
    const values = new Map<string, string>();
    return { read: (key) => values.get(key) ?? null, write: (key, value) => { values.set(key, value); } };
  }

  const scope = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  // Reopening the dialog in this session should keep duplicate checks for this folder.
  const stores = folders.get(base) ?? new Map<string, PreferenceStore>();
  folders.set(base, stores);
  let store = stores.get(scope);
  if (!store) {
    store = {
      read: (key) => base.read(`${key}.${scope}`),
      write: (key, value) => base.write(`${key}.${scope}`, value),
    };
    stores.set(scope, store);
  }
  return store;
}

export function populateModels(provider: string, store: PreferenceStore): string[] {
  try {
    const models = JSON.parse(store.read(`lumen.populate.models.${provider}`) ?? '[]');
    return Array.isArray(models) ? models.filter((model): model is string => typeof model === 'string').slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function rememberPopulateModel(provider: string, model: string, store: PreferenceStore) {
  const models = [model, ...populateModels(provider, store).filter((item) => item !== model)].slice(0, 8);
  store.write('lumen.populate.provider', provider);
  store.write(`lumen.populate.models.${provider}`, JSON.stringify(models));
}

let sessionTitles = new WeakMap<PreferenceStore, { runId: string; collectionId: string; title: string }[]>();
// Titles of saved records are read again for the next run; only samples that were never saved are no longer avoided.
holdsWords({ clear() { sessionTitles = new WeakMap(); } });

const isRun = (value: unknown): value is PopulateRunRecord => {
  const run = value as PopulateRunRecord;
  return Boolean(run) && typeof run.id === 'string' && typeof run.provider === 'string' && typeof run.model === 'string' &&
    Array.isArray(run.records) && Array.isArray(run.collectionIds) && typeof run.summary === 'object' && run.summary !== null;
};

/** Keep per-field diagnostics in the live summary only, including when resaving older runs. */
function historyEntry(run: PopulateRunRecord): PopulateRunRecord {
  const { focus: _focus, ...settings } = normalizeSettings(run.settings);
  const { id, startedAt, finishedAt, provider, model, scope, collectionIds, reason, summary } = run;
  return {
    id, startedAt, finishedAt, provider, model, scope, collectionIds, reason, settings,
    summary: {
      counts: summary.counts, byIndustry: summary.byIndustry, byCollection: summary.byCollection,
      vocabulary: summary.vocabulary, spread: summary.spread, costUsd: summary.costUsd,
      unpriced: summary.unpriced, durationMs: summary.durationMs, fieldFill: [], choiceCoverage: [],
    },
    records: run.records.slice(0, PROVENANCE_LIMITS.records).map(({ id, collectionId, industry, batch }) =>
      ({ id, collectionId, industry, batch })),
  };
}

export function readRuns(store: PreferenceStore): PopulateRunRecord[] {
  try {
    const parsed = JSON.parse(store.read(PROVENANCE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isRun).slice(0, PROVENANCE_LIMITS.runs).map(historyEntry) : [];
  } catch {
    return [];
  }
}

function writeRuns(runs: PopulateRunRecord[], store: PreferenceStore) {
  store.write(PROVENANCE_KEY, JSON.stringify(runs.slice(0, PROVENANCE_LIMITS.runs)));
}

/** Adds or replaces a run, newest first. The free-text direction is not stored. */
export function saveRun(run: PopulateRunRecord, store: PreferenceStore) {
  const entry = historyEntry(run);
  const runs = [entry, ...readRuns(store).filter((item) => item.id !== run.id)].slice(0, PROVENANCE_LIMITS.runs);
  writeRuns(runs, store);
  const retained = new Set(runs.slice(1).map((item) => item.id));
  const titles = (sessionTitles.get(store) ?? []).filter((item) => retained.has(item.runId));
  for (const { collectionId, title } of run.records.slice(0, PROVENANCE_LIMITS.records)) {
    if (title) titles.push({ runId: run.id, collectionId, title });
  }
  sessionTitles.set(store, titles.slice(-PROVENANCE_LIMITS.titles));
  return entry;
}

/** Records the ids of records saved after review, matched by their place in the run. */
export function markSaved(runId: string, saved: { index: number; id: string }[], store: PreferenceStore) {
  const runs = readRuns(store);
  const run = runs.find((item) => item.id === runId);
  if (!run) return;
  for (const { index, id } of saved) if (run.records[index]) run.records[index] = { ...run.records[index]!, id };
  writeRuns(runs, store);
}

/** Where a saved record came from, if a populate run made it. */
export function provenanceFor(recordId: string, store: PreferenceStore) {
  for (const run of readRuns(store)) {
    const record = run.records.find((item) => item.id === recordId);
    if (record) {
      return {
        synthetic: true as const,
        runId: run.id,
        provider: run.provider,
        model: run.model,
        industry: record.industry,
        batch: record.batch,
        createdAt: run.finishedAt,
      };
    }
  }
  return null;
}

/** Local duplicate detection only. Stored history never supplies text for a prompt. */
export function syntheticTitles(collectionIds: string[], store: PreferenceStore) {
  const wanted = new Set(collectionIds);
  return (sessionTitles.get(store) ?? []).filter((item) => wanted.has(item.collectionId)).map((item) => item.title);
}

export function forgetRuns(store: PreferenceStore) {
  sessionTitles.delete(store);
  store.write(PROVENANCE_KEY, '[]');
}

/** Settings a user chose last time; the free-text direction is per run and not kept. */
export const SETTINGS_KEY = 'lumen.populate.settings';

export function readSettings(store: PreferenceStore): PopulateSettings {
  try {
    const settings = normalizeSettings(JSON.parse(store.read(SETTINGS_KEY) ?? 'null'));
    return { ...settings, saveMode: 'review', focus: '' };
  } catch {
    return normalizeSettings(null);
  }
}

/**
 * Consume auto-save consent for this run only. The returned settings drive the next
 * form even if the dialog never unmounts. Free text stays in the open dialog only.
 */
export function writeSettings(settings: PopulateSettings, store: PreferenceStore): PopulateSettings {
  const { focus, saveMode: _saveMode, ...safe } = normalizeSettings(settings);
  store.write(SETTINGS_KEY, JSON.stringify(safe));
  return { ...safe, focus, saveMode: 'review' };
}
