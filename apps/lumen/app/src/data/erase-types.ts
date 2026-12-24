export interface EraseChat {
  id: string;
  title: string;
  updatedAt: number;
  messages: number;
  /** Recordings on this Mac whose words were sent in it. They go with it. */
  recordings?: number;
}

/** Everything Lumen knows about a record: what erasing removes, and what it cannot reach. */
export interface ErasePlan {
  id: string;
  title: string;
  /** Changes whenever anything below does, so nobody confirms a list they did not see. */
  token: string;
  versions: number;
  /** Deleted records that a move, or an undone one, left of it. They hold the same text, so they go too. */
  moved: { title: string; dataset: string; versions: number }[];
  links: number;
  learned: number;
  suggestions: number;
  /** Facts of the record, current and earlier. */
  facts: number;
  /** Other records whose saved suggestions may repeat it. */
  advice: number;
  search: boolean;
  /** Autopilot's written summary may repeat the record. It is removed and written again later. */
  summary: boolean;
  /** Answers saved after the record was made, in any chat, whose thinking, its summary or research plan may quote it. */
  thoughts: number;
  /** Imported originals. One that something else still uses stays. */
  originals: { id: string; title: string; bytes: number; shared: boolean }[];
  /** Chats that used or name the record. They go only when the person says so. */
  chats: EraseChat[];
  stays: {
    /** The record that took the place of this one when it was moved or taken back. */
    moved: { title: string; dataset: string }[];
    snapshots: { id: string; ts: number; name: string }[];
    backups: { name: string; createdAt: number }[];
    /** Backups are replaced by newer ones. This many are kept. */
    backupsKept: number;
    /** Files in connected folders and zips. `uploaded` is a zip Lumen holds a copy of. */
    files: { path: string; source: string; uploaded: boolean }[];
    /** The same original, imported into another dataset as well. */
    originals: { title: string; dataset: string }[];
    /** Other records whose own text names this one. */
    mentions: number;
  };
}

/**
 * What was deleted for good since Lumen started, by id only. `stamp` is new after each time and outlives a restart; it is
 * empty while nothing ever was.
 */
export interface Erased { stamp: string; records: string[]; chats: string[] }

export interface EraseResult {
  ok: true;
  erased: Erased;
  /** False when a file or old pages could not be cleared yet. Lumen tries again at the next start. */
  finished: boolean;
  /** The name of the backup that was asked for, or null when it failed. */
  backup?: string | null;
}

export interface DeletedRecord {
  id: string;
  title: string;
  collection: string;
  collectionId: string;
  deletedAt: number;
  /** What Undo needs. Null when the dataset is gone or no earlier version is left. */
  version: number | null;
}
