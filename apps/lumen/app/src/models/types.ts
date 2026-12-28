import type { FinderModel } from '../review/types';

/** What a person can choose an own model for. `suggest` and `connect` use the one for questions until they do. */
export const MODEL_JOBS = ['suggest', 'connect', 'ask', 'generate'] as const;
export type ModelJob = (typeof MODEL_JOBS)[number];
/** Those of them that use the model for questions until one is kept for them alone. */
export const KEPT_JOBS = ['suggest', 'connect'] as const satisfies readonly ModelJob[];
export type KeptJob = (typeof KEPT_JOBS)[number];

/** A model that can write and answers now. */
export interface ReadyModel extends FinderModel {
  /** Its name to read, when the source or the model list gives one. */
  name?: string;
  /** Chosen for something, or the usual one of its source. These are shown first and offered after a failure. */
  first?: boolean;
  /** Chosen for questions, suggestions or connections, so it gets records already. */
  reads?: boolean;
  loaded?: boolean;
  sizeBytes?: number;
}

/** A source without a model that is ready, and what it needs. */
export interface UnreadySource { provider: string; label: string; need: 'key' | 'setup' | 'wait' }

export interface ModelList {
  /** Desktop only. Time of capture in Unix milliseconds, or zero when no list is available. */
  catalogUpdatedAt?: number;
  catalogSource?: 'packed' | 'loaded' | 'none';
  models: ReadyModel[];
  more: UnreadySource[];
  /** The saved model of each job, ready or not. */
  usual: Record<ModelJob, FinderModel | null>;
}
