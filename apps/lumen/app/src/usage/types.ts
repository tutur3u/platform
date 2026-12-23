export type UsageOperation = 'generate' | 'ask' | 'embed' | 'process' | 'ingest';

export interface UsageCharge {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  costUsd: number | null;
  /** How many of these requests may have cost more than Lumen can count, because the provider doesn't say what it kept. Left out for none. */
  atLeast?: number | null;
}

export interface UsageGroup extends UsageCharge {
  name: string;
  requests: number;
  unpriced: number;
  /** Written tokens per second over whole calls. Only on breakdowns. */
  speed?: number | null;
}

export interface UsageOverview {
  total: UsageGroup;
  days: UsageGroup[];
  providers: UsageGroup[];
  models: UsageGroup[];
  operations: UsageGroup[];
  datasets: UsageGroup[];
  lenses: UsageGroup[];
}

export interface UsageEvent extends UsageCharge {
  id: number;
  ts: number;
  provider: string;
  model: string;
  operation: UsageOperation;
  threadId: string | null;
  datasetId: string | null;
  lensId: string | null;
  durationMs: number | null;
  errorCode: string | null;
}

export const USAGE_DIMENSIONS = {
  models: 'model', providers: 'provider', operations: 'operation', datasets: 'dataset_id', lenses: 'lens_id',
} as const;
export type UsageDimension = keyof typeof USAGE_DIMENSIONS;
