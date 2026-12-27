export type Item = { id: string; title: string; collectionId: string; revision: number; synthetic: boolean };
/** connect: a new link. duplicate: one thing written twice. verify: a saved link its records may no longer support. */
export const KINDS = ['connect', 'duplicate', 'verify'] as const;
export type Kind = (typeof KINDS)[number];
export type Confidence = 'clear' | 'possible';

/** What a model suggested about two records. Lumen checked it, and nothing is saved until it is accepted. */
export type Suggestion = {
  /** Names this suggestion and the exact text of both records it was made from. */
  key: string;
  kind: Kind;
  left: Item;
  right: Item;
  /** Read from the left record to the right one. For `verify` it is the saved link's label, which can be empty. */
  label: string;
  /** What in the records supports it, in one plain sentence. */
  reason: string;
  confidence: Confidence;
  /** The same as `confidence === 'clear'`. */
  strong: boolean;
  /** The saved link in question, for `verify`. */
  link?: { id: string; revision: number; label: string };
};

export type Report = {
  items: Suggestion[];
  /** Records a model has read as they are now. */
  scanned: number;
  /** New and changed records no model has read yet. */
  unread: number;
  /** Records without any link. A plain count, not a suggestion. */
  unlinked: number;
  truncated: boolean;
};

export type Comparison = {
  key: string;
  fields: { key: string; name: string; left: string; right: string; canCopy: boolean }[];
};
export type Decision = 'apply'|'dismiss'|'undo'|'restore'|'consolidate';
/** `labels` holds one label per key, in the same order. Without it each link gets its suggested label. */
export type Change = { action: Decision; keys: string[]; labels?: string[]; copy?: string[]; keep?: 'left'|'right' };
export type Receipt = { changed: number; undo?: Change };

/** Where a model runs: on this computer, on another one in the local network, or at a cloud provider. */
export type Place = 'device' | 'network' | 'cloud';
export type FinderModel = { provider: string; label: string; model: string; place: Place; /** Of a server on another computer, where a page says who reads. */ address?: string };
export type FinderProgress = {
  done: number; total: number; found: number;
  /** Which request this is, about how many there will be, and how many new records it holds. All 0 before the first. */
  request: number; requests: number; reading: number;
  startedAt: number;
  /** When that request began. */
  requestAt: number;
  /** What the requests so far cost, failed ones too, and how many of them have no known price. */
  costUsd: number; unpriced: number;
};
export type FinderResult = FinderProgress & {
  /** The model that ran, which may not be the one chosen now. */
  model: FinderModel;
  at: number;
  outcome: 'done' | 'cancelled' | 'failed';
  /** Records this run could not read. The next run reads them. */
  left: number;
  /** An error code when some or all of it failed. */
  error: string | null;
};
/** About how many requests a run takes, and how many characters they send. A cloud reads more at once. */
export type FinderSize = { requests: number; chars: number };
export type FinderStatus = FinderSize & {
  state: 'idle' | 'running';
  /** The model kept for connections, else the one for questions, or null when there is none. */
  model: FinderModel | null;
  /** New and changed records the next run reads. */
  records: number;
  /** The same work when another model is picked: for a cloud when `model` is not in one, and the other way around. */
  otherwise: FinderSize;
  /** Every record that can be read, whether or not it was. */
  all: number;
  progress: FinderProgress | null;
  last: FinderResult | null;
};
