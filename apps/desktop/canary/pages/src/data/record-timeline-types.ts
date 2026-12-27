import type { LinkedRecord } from '../db/links';
import type { Field, RecordValue } from '../domain/fields';
import type { ReadShare } from '../mind/read-share';
import type { RawKind } from './raw-types';

/** Who or what made a change. Only set when the stored data proves it. */
export type Author =
  | { who: 'user'; draft?: string | null }
  /** A program connected through MCP. */
  | { who: 'app' }
  | { who: 'model'; model: string | null }
  | { who: 'import' }
  /** Lumen itself, such as the autopilot. */
  | { who: 'lumen' };

export interface FieldChange { key: string; before: RecordValue; after: RecordValue }

export type VersionKind =
  | 'created' | 'changed' | 'restored' | 'deleted' | 'lens'
  /** Kept from when history began. What came before is not known. */
  | 'baseline'
  /** The oldest version left after older ones were removed. */
  | 'earliest';

export interface VersionEntry {
  type: 'version';
  id: number;
  ts: number;
  kind: VersionKind;
  author: Author | null;
  changes: FieldChange[];
  /** The time of the version a restore brought back, if it is still kept. */
  restoredFrom: number | null;
  /** The original this version was made from. */
  source: { id: string; title: string } | null;
  lens: { id: string; name: string } | null;
  /** For a change made in a chat: its message, or null once that chat is gone. */
  chat?: { threadId: string; turnId: string } | null;
  /** Fields that restoring this version would change. Null when it cannot be restored. */
  restores: string[] | null;
}

export interface LinkEntry {
  type: 'link';
  id: number;
  ts: number;
  added: boolean;
  /** Whether the other record points here. */
  incoming: boolean;
  other: LinkedRecord & { deleted: boolean };
  /** The relation field or text it was written in. Empty for a direct link. */
  field: string;
  label: string;
  author: Author | null;
  via: 'suggestion' | 'chat' | null;
  /** Why it was suggested, in the words that were stored. */
  reason: string | null;
  /** Already there when history began. */
  baseline: boolean;
}

export type TimelineEntry = VersionEntry | LinkEntry;

export type RecordSource =
  | { type: 'original'; id: string; title: string; kind: RawKind; origin: string; ts: number }
  /** An original that a version names but that is no longer kept. */
  | { type: 'gone'; id: string }
  | { type: 'file'; id: string; title: string; ts: number; missing: boolean };

export interface RecordTimeline {
  entries: TimelineEntry[];
  next: string | null;
  /** The newest version. A restore names it, so it cannot overwrite a change nobody saw. */
  latest: number | null;
  /** Titles of records named in relation values, deleted ones included. */
  names: Record<string, LinkedRecord & { deleted: boolean }>;
  /** Fields that were removed since but still have a value in history. */
  oldFields: Field[];
  sources: RecordSource[];
  /** Set when the record holds only the beginning of its file. */
  share?: ReadShare;
}
