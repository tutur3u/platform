import type { RecordData } from '../domain/fields';
import type { UsageCharge } from '../usage/types';
import type { FieldEvidence, Lens } from './history-types';

export const RAW_KINDS = ['text', 'file', 'media', 'url', 'synthetic', 'chat'] as const;
export type RawKind = (typeof RAW_KINDS)[number];

export type InputStatus = 'raw' | 'review' | 'processed' | 'discarded' | 'needs-extract';

export interface RawInput {
  id: string;
  collectionId: string;
  hash: string;
  kind: RawKind;
  mime: string;
  title: string;
  origin: string;
  ts: number;
  bytes: number;
  lens: Lens;
  synthetic: boolean;
  status: InputStatus;
  error?: string | null;
  /** Whether the text is longer than a record holds. Said once, when it is added. */
  cut?: boolean;
}

export interface Review {
  id: string;
  rawId: string;
  recordId: string | null;
  state: 'review' | 'accepted' | 'discarded';
  data: RecordData;
  fields: Record<string, FieldEvidence>;
  lens: Lens;
  score: number;
  model: string | null;
  usage?: UsageCharge;
  baseVersion: number | null;
  ts: number;
}

export interface RawDetail {
  input: RawInput;
  text: string | null;
  reviews: Review[];
}

export const RAW_MAX_BYTES = 20 * 1024 * 1024;
export const RAW_MAX_TEXT = 400_000;
export const RAW_MAX_ITEMS = 20_000;
