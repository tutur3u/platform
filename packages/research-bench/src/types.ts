import type {
  DatasetSplit,
  ModelHost,
  SourcePage,
} from '@tuturuuu/research-core';
import type { MentionChannel } from '@tuturuuu/research-generator';

/** Bench scores the dev split for tuning and the held-out split for final evaluation only. */
export type BenchSplit = Extract<DatasetSplit, 'dev' | 'held-out'>;

/** One allowlisted extraction model pinned to the host that serves it. */
export interface BenchModel {
  modelId: string;
  hostId: string;
}

export interface BenchConfig {
  /** Stable id for this model/pipeline configuration (shown in reports). */
  id: string;
  extract: BenchModel;
  promptVersion: string;
}

/** A document of the split as the reader prepared it. `pages` is null when it could not be read. */
export interface BenchDocument {
  path: string;
  pages: readonly SourcePage[] | null;
  /** Why the reader produced no pages (for example `needs-model` or `unreadable`). */
  status?: string;
}

export interface BenchLimits {
  /** Run budget: documents scored per configuration. */
  maxDocuments: number;
  /** Run budget: extraction calls across the whole run, retries included. */
  maxModelCalls: number;
  /** Attempts per document and configuration (first try plus retries). */
  attemptsPerDocument: number;
  /** Per-document caps, checked before any model call. */
  maxPagesPerDocument: number;
  maxTextUnitsPerDocument: number;
}

export interface OperationCounts {
  modelExtractCalls: number;
  /** UTF-16 units sent to the model (a token proxy for cost). */
  inputUnits: number;
  /** UTF-16 units of the returned claims and quotes. */
  outputUnits: number;
  artifactReads: number;
  artifactWrites: number;
  resultWrites: number;
}

export type DocumentOutcome =
  | 'scored'
  | 'unreadable'
  | 'over-limit'
  | 'invalid-output'
  | 'failed'
  | 'not-run';

export type FactOutcome = 'right' | 'wrong' | 'missed' | 'unsupported';

/** One scored item: a truth mention (right, wrong or missed) or a prediction with no truth behind it. */
export interface FactResult {
  documentPath: string;
  outcome: FactOutcome;
  factId?: string;
  factKind?: string;
  /** The value that was wrong (`amount`, `date`, `entity:person`, …) or `missing` / `unsupported`. */
  field: string;
  format: string;
  language: 'en' | 'vi' | 'unknown';
  channel: MentionChannel | 'unknown';
  noise: readonly string[];
}

export interface Tally {
  truePositive: number;
  falsePositive: number;
  falseNegative: number;
}

export interface DocumentResult {
  path: string;
  outcome: DocumentOutcome;
  attempts: number;
  candidates: number;
  grounded: number;
  supported: number;
  predictedFacts: number;
  /** Predicted facts that are right (at most one per truth fact). */
  predictedRight: number;
  facts: FactResult[];
  entities: Tally;
  links: Tally;
}

export interface QualityMetrics {
  /** Predicted facts that match a truth fact with the right values, over all predicted facts. */
  factAccuracy: number;
  /** Truth facts recovered correctly, over all truth facts mentioned in scored documents. */
  factRecall: number;
  /** Candidate claims whose cited span exists and contains the claim's anchors, over all candidates. */
  groundedness: number;
  entityF1: number;
  linkF1: number;
  /** Documents per hour of wall-clock bench time. */
  throughputPerHour: number;
  /** The "How good is Lumen" composite, 0–100. See `qualityScore`. */
  score: number;
}

export interface CostEstimate {
  usd: number | null;
  /** Models without a price-table entry; their share is excluded from `usd`. */
  unpriced: string[];
  priceTableVersion: string;
}

export type BenchStopReason = 'fence-closed' | 'run-budget';

export interface ConfigResult {
  config: BenchConfig;
  host: ModelHost;
  status: 'completed' | 'stopped';
  stopReason?: BenchStopReason;
  documents: DocumentResult[];
  metrics: QualityMetrics;
  operations: OperationCounts;
  cost: CostEstimate;
  elapsedMs: number;
}

export interface BenchReport {
  version: string;
  projectId: string;
  split: BenchSplit;
  dataset: { scenario: string; seed: string; generatorVersion: string };
  startedAt: number;
  finishedAt: number;
  results: ConfigResult[];
}
