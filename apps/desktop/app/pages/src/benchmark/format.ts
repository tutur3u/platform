/**
 * The record of the tests Tuturuuu ran on models, as shipped with Lumen. One file holds every run ever
 * published: a run is never edited or removed, and a mistake gets a dated correction beside it.
 * `null` always means "not measured" unless the field says otherwise. Nothing is ever guessed.
 */
export const FORMAT = 1;

export const COMPUTERS = ['MacBook Air', 'MacBook Pro', 'Mac mini', 'Mac Studio', 'Mac Pro', 'iMac', 'Windows PC', 'Linux PC'] as const;
export type BenchmarkLanguage = 'en' | 'vi';

/** What kind of computer it was. Its name is never kept. */
export interface BenchmarkComputer {
  kind: (typeof COMPUTERS)[number];
  chip: string;
  memoryGb: number;
}

export interface BenchmarkResult {
  id: string;
  /** The day the run ended, as YYYY-MM-DD in Vietnam. */
  date: string;
  model: {
    name: string;
    /** The exact name it was asked for by. */
    id: string;
    version: string | null;
    maker: string | null;
    open: boolean;
    /** Such as "Q4_K_M" or "MLX 4-bit". Closed models do not say. */
    compression: string | null;
  };
  /** The program that ran an open model, or the service that answered for a closed one. */
  engine: { name: string; version: string | null };
  settings: {
    contextTokens: number | null;
    maxOutputTokens: number | null;
    /** `null` here and in `temperature`: left to the model. */
    reasoning: string | null;
    temperature: number | null;
  };
  /** `null` for a closed model: it ran on its maker's computers. */
  computer: BenchmarkComputer | null;
  lumenVersion: string | null;
  promptVersion: string;
  /** `null` when it ran without a skill. */
  skill: { name: string; version: string } | null;
  language: BenchmarkLanguage;
  /** One of `testSets`. */
  testSet: string;
  cases: number;
  /** How often every case was asked. */
  runs: number;
  /** Over all runs. Together they are `cases` times `runs`. */
  right: number;
  wrong: number;
  /** No usable answer: nothing came back, or it took too long. */
  failed: number;
  /**
   * One digit a question, how often it was answered right, in the order of the questions' ids. That order is the
   * same for every model, so two models can be compared question by question. No question can be read from it.
   */
  marks?: string;
  /** The middle value over all answers. */
  firstWordSeconds: number | null;
  /** The middle value over a few longer writing tasks, as the answers are too short to time. */
  tokensPerSecond: number | null;
  memory: { loadBytes: number | null; peakBytes: number | null };
  /**
   * What all answers of this run cost together at list price. `null` for a model on our own computer, and for
   * a closed one when its maker did not count every answer.
   */
  cost: { usd: number; priceDate: string } | null;
  notes: string | null;
  /** A digest of the file with every question's answer. The file stays with whoever ran the test: it holds private questions. */
  record: string;
}

export interface BenchmarkTestSet {
  version: string;
  date: string;
  cases: Record<BenchmarkLanguage, number>;
  /** How many of them are kept out of the public repository, so no model can be tuned to them. */
  privateCases: Record<BenchmarkLanguage, number>;
}

export interface BenchmarkCorrection {
  /** The id of the run it is about. */
  result: string;
  date: string;
  text: string;
  /** The run should no longer be used. It stays visible with this correction. */
  withdrawn: boolean;
}

export interface BenchmarkFile {
  format: typeof FORMAT;
  testSets: BenchmarkTestSet[];
  results: BenchmarkResult[];
  corrections: BenchmarkCorrection[];
}
