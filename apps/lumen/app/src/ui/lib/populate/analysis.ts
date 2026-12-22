/**
 * Duplicate detection and the research summary of a Smart Populate run: coverage by
 * industry and dataset, how varied the records are, and what was dropped and why.
 * Everything here runs locally on the generated records and the user's existing titles;
 * nothing is sent anywhere.
 */
import type { Field, RecordData, RecordValue } from '../../types';

export function normalizeTitle(value: string) {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const tokens = (value: string) => new Set(normalizeTitle(value).split(' ').filter((item) => item.length > 1));

export function jaccard(a: Set<string>, b: Set<string>) {
  if (!a.size && !b.size) return 1;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/** Titles this close in wording count as the same record. */
export const NEAR_DUPLICATE = 0.8;

export type DuplicateKind = 'existing' | 'run';

/**
 * Remembers the titles seen so far and tells whether a new one repeats an existing
 * record (in the dataset before the run) or one made earlier in the same run.
 */
export class DuplicateIndex {
  private readonly exact = new Map<string, DuplicateKind>();
  private readonly fuzzy: { tokens: Set<string>; kind: DuplicateKind }[] = [];

  constructor(existing: Iterable<string> = []) {
    for (const title of existing) this.add(title, 'existing');
  }

  add(title: string, kind: DuplicateKind = 'run') {
    const key = normalizeTitle(title);
    if (!key) return;
    if (!this.exact.has(key)) this.exact.set(key, kind);
    // Fuzzy matching is bounded so a large dataset does not slow every check.
    if (this.fuzzy.length < 2_000) this.fuzzy.push({ tokens: tokens(title), kind });
  }

  match(title: string): DuplicateKind | null {
    const key = normalizeTitle(title);
    if (!key) return null;
    const exact = this.exact.get(key);
    if (exact) return exact;
    const own = tokens(title);
    if (own.size < 3) return null;
    for (const entry of this.fuzzy) if (entry.tokens.size >= 3 && jaccard(own, entry.tokens) >= NEAR_DUPLICATE) return entry.kind;
    return null;
  }
}

export function recordTitle(fields: Pick<Field, 'key'>[], data: RecordData) {
  const value = fields[0] ? data[fields[0].key] : null;
  return value === null || value === undefined ? '' : String(value).trim();
}

export interface SummaryRecord {
  collectionId: string;
  industry: string;
  title: string;
  data: RecordData;
}

export interface RunCounts {
  requested: number;
  received: number;
  kept: number;
  invalid: number;
  duplicateExisting: number;
  duplicateRun: number;
  failedBatches: number;
  completedBatches: number;
  plannedBatches: number;
}

export interface ResearchSummary {
  counts: RunCounts;
  byIndustry: { industry: string; planned: number; kept: number }[];
  byCollection: { collectionId: string; kept: number }[];
  /** Share of distinct words across all titles, 0 to 1. */
  vocabulary: number;
  /** Mean word-set distance between titles, 0 (same) to 1 (nothing shared). */
  spread: number;
  /** For each field, the share of kept records with a value, 0 to 1. */
  fieldFill: { key: string; label: string; fill: number }[];
  /** Distinct values of choice fields over the options they have. */
  choiceCoverage: { key: string; label: string; used: number; options: number }[];
  costUsd: number | null;
  unpriced: boolean;
  durationMs: number;
}

const filled = (value: RecordValue | undefined) => value !== null && value !== undefined && value !== '';

/** Mean pairwise distance, sampled to the first 120 titles so it stays cheap. */
function titleSpread(titles: string[]) {
  const sets = titles.slice(0, 120).map(tokens);
  if (sets.length < 2) return sets.length ? 1 : 0;
  let total = 0;
  let pairs = 0;
  for (let i = 0; i < sets.length; i += 1) {
    for (let j = i + 1; j < sets.length; j += 1) {
      total += 1 - jaccard(sets[i]!, sets[j]!);
      pairs += 1;
    }
  }
  return total / pairs;
}

export function summarizeRun(input: {
  records: SummaryRecord[];
  counts: RunCounts;
  planned: { industry: string; count: number }[];
  fields: Record<string, Field[]>;
  costUsd: number | null;
  unpriced: boolean;
  durationMs: number;
}): ResearchSummary {
  const { records } = input;
  const industries = new Map<string, { planned: number; kept: number }>();
  for (const batch of input.planned) {
    const entry = industries.get(batch.industry) ?? { planned: 0, kept: 0 };
    entry.planned += batch.count;
    industries.set(batch.industry, entry);
  }
  const collections = new Map<string, number>();
  for (const record of records) {
    const entry = industries.get(record.industry) ?? { planned: 0, kept: 0 };
    entry.kept += 1;
    industries.set(record.industry, entry);
    collections.set(record.collectionId, (collections.get(record.collectionId) ?? 0) + 1);
  }
  const words = records.flatMap((record) => normalizeTitle(record.title).split(' ').filter(Boolean));
  const fieldFill: ResearchSummary['fieldFill'] = [];
  const choiceCoverage: ResearchSummary['choiceCoverage'] = [];
  for (const [collectionId, fields] of Object.entries(input.fields)) {
    const own = records.filter((record) => record.collectionId === collectionId);
    if (!own.length) continue;
    for (const field of fields) {
      fieldFill.push({ key: `${collectionId}.${field.key}`, label: field.label, fill: own.filter((record) => filled(record.data[field.key])).length / own.length });
      if (field.type === 'choice' && field.options?.length) {
        const used = new Set(own.map((record) => record.data[field.key]).filter(filled));
        choiceCoverage.push({ key: `${collectionId}.${field.key}`, label: field.label, used: used.size, options: field.options.length });
      }
    }
  }
  return {
    counts: input.counts,
    byIndustry: [...industries].map(([industry, value]) => ({ industry, ...value })),
    byCollection: [...collections].map(([collectionId, kept]) => ({ collectionId, kept })),
    vocabulary: words.length ? new Set(words).size / words.length : 0,
    spread: titleSpread(records.map((record) => record.title)),
    fieldFill,
    choiceCoverage,
    costUsd: input.costUsd,
    unpriced: input.unpriced,
    durationMs: input.durationMs,
  };
}
