export type { Collection, StoredRecord } from '../db/store';
export type { Field, FieldType, RecordData, RecordValue } from '../domain/fields';
export type { Graph, LinkedRecord, RecordLinks } from '../db/links';

export interface ProviderInfo {
  id: string;
  label: string;
  defaultModel: string;
  ready: boolean;
  /** A model server on this computer or the local network. */
  local: boolean;
  /** Whether it can answer questions about records. */
  canAnswer: boolean;
  /** Readiness took too long to answer (a keychain prompt, a key being removed) and is still being checked. */
  checking: boolean;
}

export interface Meta {
  version: string;
  dataDir: string;
  features: string[];
  providers: ProviderInfo[];
}

export interface LocalModelInfo {
  id: string;
  detail?: string;
  sizeBytes?: number;
  kind?: 'chat' | 'embedding';
  loaded?: boolean;
}

export interface LocalProviderStatus {
  id: 'ollama' | 'lmstudio';
  label: string;
  defaultBaseURL: string;
  baseURL: string;
  state: 'running' | 'offline' | 'error';
  models: LocalModelInfo[];
}
