import type { EmbeddingProvider } from './config';

/** How far the index for finding records by meaning is. */
export interface IndexStatus {
  provider: EmbeddingProvider;
  model: string;
  /**
   * `ready`: every record can be found by meaning. `indexing`: Lumen is working through the rest. `waiting`: it goes on by itself
   * after `reason`, or once a person starts it. `unavailable`: the model gave no answer, or a person has to choose or download one.
   */
  state: 'off' | 'ready' | 'indexing' | 'waiting' | 'unavailable';
  /** Records that can be found by meaning as they are now. */
  ready: number;
  total: number;
  /** One of Lumen's error codes. */
  reason?: string;
  /** When Lumen tries again by itself. */
  retryAt?: number;
  /** The index being built for another model. The one above stays in use until it is complete. */
  next?: Omit<IndexStatus, 'next'>;
}

/** What a model on the internet would get and cost, before anything is sent. */
export interface CloudOffer {
  provider: string;
  label: string;
  company: string;
  host: string;
  terms: string;
  /** Whether its key is saved. */
  key: boolean;
  models: {
    id: string;
    name: string;
    /** US dollars for a million tokens. */
    price: number;
    /** Records that still have to be sent, and a rough count of their tokens and cost. */
    records: number;
    tokens: number;
    costUsd: number;
  }[];
}

/** How the records for one question were found. */
export interface QuestionSearch {
  /** `words`: the records' meaning was not compared with the question, only their words. */
  used: 'meaning' | 'words';
  /** Records in the question's scope that could be found by meaning, and all of them. */
  ready: number;
  total: number;
  /** Why only words were used, as one of Lumen's error codes. */
  reason?: string;
}
