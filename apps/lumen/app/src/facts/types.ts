export const FACT_LIMITS = { label: 120, value: 2_000, quote: 1_000, /** Current facts. Earlier ones are not counted, so a long history never stops an update. */ perRecord: 500 } as const;
/** Days after which a fact is worth checking again. 0 never asks. */
export const CHECK_DAYS = [0, 30, 90, 180, 365] as const;
export const CHECK_DEFAULT = 90;

/** `refused` is a value a person decided against, so nothing says it was ever true. `declined` is a suggestion they turned down. */
export type FactState = 'suggested' | 'current' | 'past' | 'refused' | 'declined';
export type FactSourceKind = 'person' | 'import' | 'file' | 'chat' | 'record' | 'model';

export interface FactSource {
  kind: FactSourceKind;
  ref: string | null;
  /** The name of what `ref` points to, as it is now. */
  title: string | null;
  quote: string | null;
  stance: 'supports' | 'contradicts';
  addedAt: number;
}

export interface Fact {
  id: string;
  recordId: string;
  /** The field this fact follows. The record's value and the fact change together. */
  field: string | null;
  label: string;
  value: string;
  /** A year, a month or a day. Null when nobody said. */
  trueFrom: string | null;
  trueUntil: string | null;
  learnedAt: number;
  checkedAt: number | null;
  state: FactState;
  /** The fact this one took the place of. */
  replaces: string | null;
  actor: 'user' | 'model' | 'import' | 'system';
  model: string | null;
  updatedAt: number;
  sources: FactSource[];
  /** By its own dates: not true yet, true today, or over. */
  standing: 'ahead' | 'now' | 'over';
  /** Old enough to ask whether it still holds. */
  due: boolean;
  /** Current facts of the same name that say something else, until someone decides. */
  disagrees: string[];
}

/** What a new text says about a current fact. It changes nothing until a person accepts it. */
export interface FactSuggestion {
  id: string;
  factId: string;
  /** Still true, another value, or no longer true. */
  says: 'same' | 'changed' | 'ended';
  value: string;
  /** Since when the new value holds, or when the fact ended. */
  date: string | null;
  source: FactSource | null;
  model: string | null;
  updatedAt: number;
}

export interface RecordFacts { facts: Fact[]; suggestions: FactSuggestion[]; checkDays: number }
