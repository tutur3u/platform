import type { TestedModel } from '../local-ai/tested-model';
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
  /** The server's own readable name. */
  name?: string;
  vision?: boolean;
  maxContext?: number;
  /** The context length in use, or the one chosen for the next load. */
  context?: number;
  /** Memory one token of context takes, when the server gives enough to work it out. */
  contextBytes?: number;
  /** Set for a model that Lumen tested, in this build or another one. */
  tested?: TestedModel;
}

export interface LocalProviderStatus {
  id: 'ollama' | 'lmstudio';
  label: string;
  defaultBaseURL: string;
  baseURL: string;
  state: 'running' | 'offline' | 'error';
  /** LM Studio is linked with another computer, which can do the work. */
  linked?: true;
  models: LocalModelInfo[];
}
