import type { Db } from '../database.ts';
import type { Choices, Counts, FromFile, Ids } from '../import.ts';
import type { Store } from '../store.ts';

export type Given = Record<string, unknown>;
/** What each entry has besides its own fields. */
export type Row = Given & {
  id: string;
  created_at: number;
  changed_at: number;
  deleted_at: number | null;
  deletion: string | null;
  state: string;
};

/** One kind of entry, in a table of its own. */
export type AppKind = {
  kind: string;
  table: string;
  /** Its own fields. A page sends them, and an export has them. */
  columns: readonly string[];
  /** Kept as well, but `check` makes them from the others each time. */
  made?: readonly string[];
  /**
   * Those of its fields that only say where it stands, such as a position. An
   * import doesn't compare them, so what was only moved is still the same.
   */
  where?: readonly string[];
  /**
   * Fields with the ID of another entry, and that one's kind, `list` too. An
   * import puts in the ID that entry has here. A field that points to its own
   * kind may be null.
   */
  points?: Readonly<Record<string, string>>;
  /** Those with text. They count for the limit of the store. */
  texts: readonly string[];
  /** Takes what somebody sent apart. Throws `NotAllowed` with the field. */
  check(given: Given): Given;
  /**
   * What has to fit with other entries. `old` is the entry as it was before a
   * change. Runs inside the one step that saves.
   */
  allowed?(store: Store, fields: Given, old: Row | null): void;
  /** Earlier states are kept in `<table>_versions`; see `shared.ts`. */
  versions?: boolean;
  /** SQL for its name in the trash and in the search. */
  name: string;
  /** SQL for what else the search reads. */
  more?: string;
  /** Before it goes into the trash: throws `NotAllowed` if it has to stay. */
  refuse?(store: Store, row: Row): void;
  /** Entries that go into the trash along with it: `by` holds its ID. */
  takes?: readonly { kind: string; by: string }[];
  /** The column with its list, if it goes into the trash along with that. */
  withList?: string;
  /** Before it leaves the trash: fields to change, or throws `NotAllowed`. */
  back?(store: Store, row: Row): Given;
  /** SQL: while this holds, it isn't deleted for good. */
  keeps?: string;
  /**
   * The calls for all kinds refuse it, `read` too. The app has its own, and an
   * own `bring`, because a file could add to it as well. An export has it.
   */
  closed?: boolean;
  /** Just before a change is saved, for example to keep the present state. */
  changing?(store: Store, old: Row, fields: Given, at: number): void;
  /**
   * After an import has added these: puts right what points nowhere. Never
   * throws. Returns how many had to go into the trash.
   */
  settle?(store: Store, added: readonly string[], at: number): number;
  /**
   * What belongs to an entry but lies in another table, as one value for its
   * line in an export, and back again. `unpack` checks it like `check` does. A
   * line has at most 25 million characters, so `pack` must stay well below.
   */
  pack?(db: Db, id: string): unknown;
  unpack?(store: Store, id: string, given: unknown): void;
  /**
   * The IDs of the shared files that an entry needs, with those of its earlier
   * versions. `row` is the entry as it is kept now.
   */
  files?(store: Store, row: Row): string[];
  /** Left out of the answer to `add` and `change`, because they are large. */
  large?: readonly string[];
};

/** A call of its own from the page. Only these fields, or it is refused. */
export type AppCall = {
  fields: readonly string[];
  /** What it answers before the first entry of this app. */
  empty: unknown;
  /** Asks the Mac something first. What it answers is added to `given`. */
  ask?(given: Given): Promise<Given>;
  /** Reads only. */
  read?(store: Store, given: Given): unknown;
  /**
   * Changes something, as one step together with everything it calls. One that
   * makes a new table runs twice, and only the second time stays. So it writes
   * only into the store, and leaves `given` as it is.
   */
  write?(store: Store, given: Given, at: number): unknown;
  /**
   * The table in which `write` adds an entry with the `id` that the page chose.
   * No other table may have it. Only for entries that need others of this app,
   * so it is refused while there are none. The same `id` again is for `write`.
   */
  adds?: string;
};

/** An entry from a file, already checked. `with` is what `pack` gave. */
export type FromApp = FromFile<Given> & { with?: unknown };

export type SetUses = (
  store: Store,
  kind: string,
  entry: string,
  files: readonly string[]
) => void;

/** An app that keeps something in the store. */
export type App = {
  /** Its number, for its file format and in an export. */
  format: number;
  /**
   * All its tables. Each table of a kind has the columns in `columns.ts` at its
   * end. The store adds the triggers that count.
   */
  sql: string;
  /** Those of its tables that belong to no kind but have to be there. */
  tables?: readonly string[];
  /** In this order they go into an export: what others point to comes first. */
  kinds: readonly AppKind[];
  calls: Record<string, AppCall>;
  /**
   * Told which shared files an entry needs, in the step that saves it, and that
   * it needs none once it is deleted for good. One app only has this. The step
   * may still be taken back, so nothing outside the store may follow from it.
   */
  uses?: SetUses;
  /** SQL about a row of `lists`: while it holds, the list isn't deleted for good. */
  keepsLists?: string;
  /**
   * Its own way to import, if adding what is missing isn't enough. It may use
   * `bringEntries`, writes into `ids` where each entry went, and never throws
   * because of one entry.
   */
  bring?(
    store: Store,
    files: ReadonlyMap<string, FromApp[]>,
    at: number,
    choices: Choices,
    counts: Counts,
    ids: Ids
  ): void;
};
