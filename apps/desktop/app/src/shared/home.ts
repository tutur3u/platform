/** The colours that Calendar knows. */
export const EVENT_COLOURS = [
  ...['red', 'blue', 'green', 'yellow', 'orange'],
  ...['purple', 'pink', 'indigo', 'cyan', 'gray'],
] as const;

/**
 * Everything that Home gets to know. A new field needs a security review: no
 * address, no id of the account, no email and no text beyond a title.
 *
 * `key` stands for one row until the app locks or the person or the workspace
 * changes. Without one, the row can't be opened or ticked off yet.
 */
export type HomeEvent = {
  key: string | null;
  title: string;
  /** Times as ISO 8601. */
  start: string;
  end: string;
  colour: string;
};
export type HomeTask = {
  key: string | null;
  name: string;
  due: string | null;
  board: string;
  workspace: string;
  canTick: boolean;
};
export type HomeChat = { key: string | null; title: string; at: string };
export type HomeUnread = { key: string | null; app: string; count: number };

export type HomePart<Row> =
  /** `elsewhere`: only the website can show it. */
  | { status: 'loading' | 'failed' | 'denied' | 'elsewhere' }
  | {
      status: 'known';
      rows: Row[];
      /** Of all there are, not only of these rows. */
      total: number;
      /** The last question failed, so this is from before. */
      isOld: boolean;
    };

export type HomeState = {
  /** Random per visit. Invalid after lock, workspace change or account change. */
  layoutSession: string;
  /** Empty when it isn't known. */
  person: string;
  workspace: string;
  agenda: HomePart<HomeEvent>;
  tasks: HomePart<HomeTask>;
  recent: HomePart<HomeChat>;
  /** Null when the split between the apps isn't known. */
  unread: HomeUnread[] | null;
};

/** What became of a tick. `no-list`: the board has no list for done tasks. */
export type Ticked = 'done' | 'no-list' | 'failed' | 'unknown';
