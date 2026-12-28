import type { RecordData } from '../domain/fields';
import type { UsageCharge } from '../usage/types';

export const MAX_ATTEMPTS = 3;

export interface PlanDraft {
  records: { ref: string; collectionId: string; data: RecordData }[];
  links: { from: string; to: string; label: string }[];
}

export interface PlanResult {
  records: { ref: string; id: string; updatedAt: number }[];
  links: { id: string; updatedAt: number }[];
  keptRecords?: number;
  keptLinks?: number;
}

export interface Plan {
  id: string;
  turnId: string;
  attempt: number;
  revision: number;
  provider: string;
  model: string;
  source: 'question' | 'answer';
  status: 'planning' | 'review' | 'ready' | 'clarify' | 'failed' | 'cancelled' | 'applied' | 'undone';
  usage?: UsageCharge;
  error?: string;
  question?: string;
  draft?: PlanDraft;
  existing?: { ref: string; title: string; collectionId: string }[];
  result?: PlanResult;
}
