import type { Field, RecordData } from '../domain/fields';

export interface FieldEvidence {
  start?: number;
  end?: number;
  confidence: number | null;
  relevance: number | null;
  reason: string;
}

export interface Lens {
  id: string;
  version: number;
  name: string;
  goal: string;
  important: string[];
  labels?: Record<string, string>;
  vocabulary: string[];
  halfLifeDays: number | null;
}

export interface VersionContext {
  actor: 'user' | 'model' | 'import' | 'system';
  kind: string;
  rawId?: string | null;
  lens?: Lens | null;
  model?: string | null;
  fields?: Record<string, FieldEvidence> | null;
  score?: number | null;
  baseVersion?: number | null;
}

export interface RecordVersion extends VersionContext {
  id: number;
  recordId: string;
  collectionId: string;
  ts: number;
  data: RecordData;
  deleted: boolean;
  synthetic?: boolean;
}

export interface DatasetSnapshot {
  at: number;
  collection: { id: string; name: string; fields: Field[]; kind: string };
  records: RecordVersion[];
  truncated: boolean;
}
