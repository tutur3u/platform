/** Apps that keep their records on this Mac in the store beside the planner. */
export const RECORD_APPS = ['inventory', 'finance', 'drive'] as const;
export type RecordApp = (typeof RECORD_APPS)[number];
export const isRecordApp = (app: unknown): app is RecordApp =>
  (RECORD_APPS as readonly unknown[]).includes(app);

export type Value = string | number | null;
export type Fields = Record<string, Value>;

/** The ID that an earlier `add` of the same save gets: its place in the list. */
export type Added = { added: number };
export type Sent = Record<string, Value | Added>;

/** `seen` is the revision that the page showed when the person changed it. */
export type Change =
  | { do: 'add'; kind: string; fields: Sent }
  /** All fields of the kind, also those that stay as they are. */
  | { do: 'change'; kind: string; id: string; fields: Sent; seen: number }
  | { do: 'remove'; kind: string; id: string; seen: number }
  | { do: 'bringBack'; kind: string; id: string };

/** An entry as the page gets it: its own fields and these. */
export type Kept = Fields & {
  id: string;
  created_at: number;
  changed_at: number;
  deleted_at: number | null;
  revision: number;
};

/** Whether the records of one app can be used now. */
export type RecordState =
  /** Nothing was ever saved. The first save makes the store. */
  | { is: 'first' }
  /** `noCopy`: today's copy failed, so nothing leaves the trash by itself. */
  | { is: 'ready'; noCopy?: true }
  /** A newer Tuturuuu changed them. An update opens them, nothing is lost. */
  | { is: 'too-new' }
  /** The file is broken. An earlier copy may be there. */
  | { is: 'damaged' }
  /** The Keychain refused, or the file can't be opened now. */
  | { is: 'closed' };
