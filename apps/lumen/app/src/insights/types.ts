import type { UsageGroup, UsageOverview } from '../usage/types';
import type { Budget } from './budget';

export interface StorageUsage {
  raw: number;
  processed: number;
  versions: number;
  embeddings: number;
  media: number;
  reclaimable: number;
}

export interface DatasetUsage extends StorageUsage {
  id: string;
  name: string;
}

export interface InsightDay {
  day: string;
  raw: number;
  processed: number;
  versions: number;
  embeddings: number;
  media: number;
  links: number;
  records: number;
  review: number;
  requests: number;
  costUsd: number | null;
}

export interface RelevanceChange {
  recordId: string;
  collectionId: string;
  title: string;
  field: string | null;
  earlier: number;
  current: number;
  when: number;
  lens: string;
  reason: string;
}

export interface Insights {
  usage: UsageOverview;
  dailyUsage: UsageGroup[];
  /** Hours of the person's own clock, only for a single day. */
  hours?: Pick<UsageGroup, 'name' | 'requests' | 'unpriced' | 'totalTokens' | 'costUsd'>[];
  storage: StorageUsage;
  datasets: DatasetUsage[];
  largest: { id: string; name: string; size: number; dataset: string }[];
  health: { raw: number; pending: number; review: number; stale: number; records: number; links: number };
  trends: InsightDay[];
  /** Records at the end of each day Lumen ran, from its own daily history. */
  growth: { day: string; records: number }[];
  relevance: RelevanceChange[];
  diagnostics: { p50: number | null; p95: number | null; errors: number; warnings: number; retries: number; cacheHits: number; sampled: number };
  budget: Budget;
  localRequests: number;
  cloudRequests: number;
  /** The providers each model ran at in these days. */
  modelProviders: Record<string, string[]>;
  /** Names by id, for what usage only knows by its id. */
  names: { lenses: Record<string, string> };
}
