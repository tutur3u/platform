import type { LocalChoices } from './choices/calls.ts';
import type { Note } from './home-note.ts';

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
  /** Only on this Mac, and only if there is one. */
  priority?: string | null;
  /** The task that it belongs to. */
  partOf?: string;
  subtasks?: { done: number; all: number };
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
  /** The account has more open tasks than came, so the search can't see them all. */
  isPart?: boolean;
  /** Why the others aren't there yet. Only while a widget needs them. */
  others?: 'loading' | 'failed';
  /** Only for the widgets of an account, once one of them is on Home. */
  finished?: HomePart<{ at: string }>;
  week?: HomePart<HomeEvent>;
  /** When the open tasks are due that have a date. Nothing else of them. */
  dues?: string[];
  /** Null when the split between the apps isn't known. */
  unread: HomeUnread[] | null;
  /** This is Home of this Mac. Without it, that of an account. */
  here?: HomeHere;
};

/** As many tasks as Home shows at once. The rest is one click away. */
export const MOST_TASKS = 7;

export type HomeList = { id: string; name: string; status: string };
/** What only this Mac knows. None of it goes anywhere. */
export type HomeHere = {
  signedIn: boolean;
  hasChat: boolean;
  choices: LocalChoices;
  /** Where a new task can go. Empty before the first entry. */
  lists: HomeList[];
  note: Note | null;
};

/** An entry that the search on Home found, on this Mac or in an account. */
export type HomeFound = {
  kind: 'list' | 'task' | 'event';
  id: string;
  name: string;
  /** What tells it apart: where it matches, or where it belongs. */
  line: string;
  /** The name of the task that this one is part of. */
  partOf?: string;
  list: string | null;
  completed: number | null;
  /** A moment, or a date without a time. */
  at: number | string | null;
};

/**
 * What some widgets of an account need beyond that, asked for only for them.
 * `open`: the open tasks that the short list leaves out.
 */
export const HOME_MORE = ['finished', 'week', 'open'] as const;
export type HomeMore = (typeof HOME_MORE)[number];

/** What became of a tick. `no-list`: the board has no list for done tasks. */
export type Ticked = 'done' | 'no-list' | 'failed' | 'unknown';
